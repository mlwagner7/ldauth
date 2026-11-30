import { randomBytes, randomUUID } from 'node:crypto';

import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { EmailKind, UserRecord } from '../models/user';
import type { IdentityProvider, UserStore } from './contracts';
import { normalizeEmail } from '../utilities/email';
import { getUsernameValidationError, normalizeUsername } from '../utilities/username';

export type RegistrationSource = 'internal' | 'browser';

export type RegistrationInput = {
  username: string;
  password: string;
  email?: string;
  source: RegistrationSource;
};

export type RequestContext = {
  requestId: string;
};

/**
 * Registration and current-user profile workflow.
 * Firebase creates the credential. Redis stores the application user after an owned username reservation.
 */
export class UserService {
  /**
   * @param users Redis user store.
   * @param firebase Firebase identity adapter.
   * @param config Application configuration.
   * @param logger Structured logger.
   */
  constructor(
    private readonly users: UserStore,
    private readonly firebase: IdentityProvider,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {}

  /**
   * Registers an application user.
   * The role is always user and the status is always pending. Callers cannot choose either value.
   * A Firebase account created during a failed attempt is deleted only when this process can prove it still owns that account.
   *
   * @param input Username, password, optional real email, and the access path that submitted them.
   * @param context Correlation data for logs.
   * @returns The stored user.
   * @throws ApplicationError 409 when the username or email is already taken.
   * @throws ApplicationError 503 when the two stores cannot be completed safely.
   */
  async register(input: RegistrationInput, context: RequestContext): Promise<UserRecord> {
    this.assertUsername(input.username);
    const normalizedUsername = normalizeUsername(input.username);
    const emailIdentity = this.resolveEmail(input.email, normalizedUsername);
    const userId = randomUUID();
    const owner = randomBytes(16).toString('hex');
    const createdAt = new Date().toISOString();

    const reservation = await this.users.reserveUsername({
      normalizedUsername,
      owner,
      userId,
    });

    if (reservation !== 'ok') {
      throw new ApplicationError(
        409,
        ErrorCodes.usernameConflict,
        'That username is not available.',
      );
    }

    let firebaseUid: string | undefined;

    try {
      const created = await this.firebase.createIdentity({
        email: emailIdentity.email,
        password: input.password,
        emailVerified: emailIdentity.kind === 'synthetic',
        displayName: input.username,
      });
      firebaseUid = created.uid;

      const marked = await this.users.markReservationFirebaseCreated({
        normalizedUsername,
        owner,
        firebaseUid,
      });
      if (!marked) {
        throw new ApplicationError(
          503,
          ErrorCodes.registrationIncomplete,
          'Registration could not be completed.',
        );
      }

      const completed = await this.users.completeRegistration({
        owner,
        userId,
        firebaseUid,
        username: input.username,
        normalizedUsername,
        email: emailIdentity.email,
        emailKind: emailIdentity.kind,
        emailVerified: emailIdentity.kind === 'synthetic',
        createdAt,
        initialAdmin: false,
      });

      if (completed !== 'ok') {
        throw this.registrationPersistenceError(completed);
      }
    } catch (error) {
      try {
        await this.compensate({
          firebaseUid,
          email: emailIdentity.email,
          normalizedUsername,
          owner,
          requestId: context.requestId,
        });
      } catch (compensationError) {
        this.logger.error(
          {
            event: 'registration_compensation_failed',
            requestId: context.requestId,
            firebaseUid,
            causeName: compensationError instanceof Error ? compensationError.name : 'unknown',
          },
          'registration compensation failed',
        );
      }

      throw error instanceof ApplicationError
        ? error
        : new ApplicationError(
            503,
            ErrorCodes.dependencyUnavailable,
            'The identity provider is unavailable.',
          );
    }

    const stored = await this.users.findById(userId);
    if (!stored) {
      throw new ApplicationError(
        503,
        ErrorCodes.registrationIncomplete,
        'Registration could not be completed.',
      );
    }

    await this.assignRoleClaim(stored.firebaseUid, stored.role, context);

    if (emailIdentity.kind === 'real') {
      await this.sendVerificationBestEffort(emailIdentity.email, input.password, context);
    }

    this.logger.info(
      {
        event: 'registration_succeeded',
        requestId: context.requestId,
        userId,
        source: input.source,
        emailKind: emailIdentity.kind,
      },
      'user registered',
    );

    return stored;
  }

  /**
   * Returns the caller's profile and refreshes a stale email-verification flag.
   * A Firebase outage during the refresh does not fail the request. Approval still checks Firebase directly.
   *
   * @param user Authenticated Redis user.
   * @param context Correlation data for logs.
   * @returns The current profile.
   */
  async getOwnAccount(user: UserRecord, context: RequestContext): Promise<UserRecord> {
    if (user.emailKind !== 'real' || user.emailVerified) {
      return user;
    }

    try {
      const identity = await this.firebase.getIdentity(user.firebaseUid);
      if (!identity?.emailVerified) {
        return user;
      }

      const updatedAt = new Date().toISOString();
      await this.users.updateEmailVerified({
        userId: user.id,
        emailVerified: true,
        updatedAt,
      });
      return { ...user, emailVerified: true, updatedAt };
    } catch (error) {
      this.logger.warn(
        {
          event: 'email_verification_refresh_failed',
          requestId: context.requestId,
          userId: user.id,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'email verification refresh failed',
      );
      return user;
    }
  }

  /**
   * Validates the username again inside the service so a non-HTTP caller cannot bypass the controllers.
   * Password rules are left to Firebase.
   *
   * @param username Submitted username.
   */
  private assertUsername(username: string): void {
    const usernameError = getUsernameValidationError(username);
    if (usernameError) {
      throw new ApplicationError(400, ErrorCodes.invalidRequest, usernameError);
    }
  }

  /**
   * Chooses the Firebase email address.
   * Browser and internal callers that supply an address use it. Internal callers that do not get a reserved synthetic address.
   *
   * @param email Optional real address.
   * @param normalizedUsername Canonical username.
   * @returns The address and whether it can receive mail.
   */
  private resolveEmail(
    email: string | undefined,
    normalizedUsername: string,
  ): { email: string; kind: EmailKind } {
    if (!email) {
      return {
        email: `${normalizedUsername}@${this.config.syntheticEmailDomain}`,
        kind: 'synthetic',
      };
    }

    const normalized = normalizeEmail(email);
    if (normalized.endsWith(`@${this.config.syntheticEmailDomain}`)) {
      throw new ApplicationError(400, ErrorCodes.invalidRequest, 'That email domain is reserved.');
    }

    return { email: normalized, kind: 'real' };
  }

  /**
   * Maps a failed Redis completion to a client error.
   * The caller compensates the Firebase account after this error is thrown.
   *
   * @param result Redis script result.
   * @returns Application error.
   */
  private registrationPersistenceError(result: string): ApplicationError {
    if (result === 'username_taken') {
      return new ApplicationError(
        409,
        ErrorCodes.usernameConflict,
        'That username is not available.',
      );
    }

    if (result === 'email_taken') {
      return new ApplicationError(
        409,
        ErrorCodes.emailConflict,
        'That email address is not available.',
      );
    }

    return new ApplicationError(
      503,
      ErrorCodes.registrationIncomplete,
      'Registration could not be completed.',
    );
  }

  /**
   * Removes a Firebase account created by this attempt when Redis does not own it, then releases the reservation.
   * A failed delete leaves both the Firebase user and the reservation for manual recovery.
   *
   * @param input Identifiers needed to decide whether deletion is safe.
   */
  private async compensate(input: {
    firebaseUid: string | undefined;
    email: string;
    normalizedUsername: string;
    owner: string;
    requestId: string;
  }): Promise<void> {
    if (!input.firebaseUid) {
      await this.users.releaseReservation({
        normalizedUsername: input.normalizedUsername,
        owner: input.owner,
      });
      return;
    }

    const existing = await this.users.findByFirebaseUid(input.firebaseUid);
    const outcome = await this.firebase.deleteIdentityIfSafe({
      uid: input.firebaseUid,
      email: input.email,
      redisOwnsUid: existing !== null,
    });

    if (outcome === 'deleted') {
      await this.users.releaseReservation({
        normalizedUsername: input.normalizedUsername,
        owner: input.owner,
      });
      return;
    }

    this.logger.error(
      {
        event: 'registration_requires_recovery',
        requestId: input.requestId,
        firebaseUid: input.firebaseUid,
        normalizedUsername: input.normalizedUsername,
      },
      'registration needs manual recovery',
    );
  }

  /**
   * Copies the Redis role onto the Firebase user.
   * A failure is logged and does not roll the account back. Sign-in writes the claim again before it mints a token.
   *
   * @param uid Firebase UID.
   * @param role Role stored for the new account.
   * @param context Correlation data for logs.
   */
  private async assignRoleClaim(
    uid: string,
    role: UserRecord['role'],
    context: RequestContext,
  ): Promise<void> {
    try {
      await this.firebase.setRoleClaim(uid, role);
    } catch (error) {
      this.logger.error(
        {
          event: 'role_claim_failed',
          requestId: context.requestId,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'role claim was not written',
      );
    }
  }

  /**
   * Sends verification mail after the account is durable.
   * Failure is logged and does not roll back the account. The user can request another message.
   *
   * @param email Real recovery address.
   * @param password Password from the current request. It is not stored.
   * @param context Correlation data for logs.
   */
  private async sendVerificationBestEffort(
    email: string,
    password: string,
    context: RequestContext,
  ): Promise<void> {
    try {
      await this.firebase.sendEmailVerification(email, password);
    } catch (error) {
      this.logger.error(
        {
          event: 'verification_email_failed',
          requestId: context.requestId,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'verification email was not sent',
      );
    }
  }
}
