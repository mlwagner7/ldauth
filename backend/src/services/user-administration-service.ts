import { randomBytes, randomUUID } from 'node:crypto';

import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { AccountRole, UserRecord } from '../models/user';
import type { IdentityProvider, UserStore } from './contracts';
import { isPlausibleEmail, normalizeEmail } from '../utilities/email';
import { getUsernameValidationError, normalizeUsername } from '../utilities/username';
import { AuthorizationService } from './authorization-service';
import type { RequestContext } from './user-service';

/**
 * Administrator workflows: listing users, approval, role changes, and initial administrator provisioning.
 * Every mutation is written to the structured audit log.
 */
export class UserAdministrationService {
  /**
   * @param users Redis user store.
   * @param firebase Firebase identity adapter.
   * @param authorization Role and status rules.
   * @param config Application configuration.
   * @param logger Structured logger.
   */
  constructor(
    private readonly users: UserStore,
    private readonly firebase: IdentityProvider,
    private readonly authorization: AuthorizationService,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {}

  /**
   * Lists application users for an administrator.
   *
   * @param actor Authenticated administrator.
   * @returns Users sorted by creation time, newest first.
   */
  async listUsers(actor: UserRecord): Promise<UserRecord[]> {
    this.authorization.assertRole(actor, 'admin');
    const users = await this.users.listUsers();
    return users.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  /**
   * Approves or denies an account.
   * A real recovery address must be verified in Firebase before approval. Synthetic internal accounts are exempt.
   * The last active administrator cannot be denied.
   *
   * @param actor Authenticated administrator.
   * @param userId Target application user id.
   * @param status Next status. Pending cannot be selected.
   * @param context Correlation data for the audit event.
   * @returns The updated user.
   */
  async changeStatus(
    actor: UserRecord,
    userId: string,
    status: 'active' | 'denied',
    context: RequestContext,
  ): Promise<UserRecord> {
    this.authorization.assertRole(actor, 'admin');
    const target = await this.requireUser(userId);

    if (status === 'active' && target.emailKind === 'real') {
      await this.requireVerifiedEmail(target);
    }

    const updatedAt = new Date().toISOString();
    const result = await this.users.changeStatus({ userId, status, updatedAt });
    if (result === 'last_admin') {
      throw new ApplicationError(
        409,
        ErrorCodes.lastAdministrator,
        'The last active administrator cannot be disabled.',
      );
    }

    if (result === 'not_found') {
      throw new ApplicationError(404, ErrorCodes.notFound, 'The user was not found.');
    }

    const updated = await this.requireUser(userId);
    this.audit(context, actor, updated, 'account_status_changed', target.status, updated.status);
    return updated;
  }

  /**
   * Promotes a user to admin or demotes an admin to user.
   * The last active administrator cannot be demoted. The Redis script enforces that under concurrent requests.
   * The new role is written to Redis and to the Firebase custom claim.
   * This API reads Redis on the next protected request. An ID token keeps the previous claim until it is minted again.
   *
   * @param actor Authenticated administrator.
   * @param userId Target application user id.
   * @param role Next role.
   * @param context Correlation data for the audit event.
   * @returns The updated user.
   */
  async changeRole(
    actor: UserRecord,
    userId: string,
    role: AccountRole,
    context: RequestContext,
  ): Promise<UserRecord> {
    this.authorization.assertRole(actor, 'admin');
    const target = await this.requireUser(userId);
    const updatedAt = new Date().toISOString();
    const result = await this.users.changeRole({ userId, role, updatedAt });

    if (result === 'last_admin') {
      throw new ApplicationError(
        409,
        ErrorCodes.lastAdministrator,
        'The last active administrator cannot be demoted.',
      );
    }

    if (result === 'not_found') {
      throw new ApplicationError(404, ErrorCodes.notFound, 'The user was not found.');
    }

    const updated = await this.requireUser(userId);
    await this.firebase.setRoleClaim(updated.firebaseUid, updated.role);
    this.audit(context, actor, updated, 'account_role_changed', target.role, updated.role);
    return updated;
  }

  /**
   * Creates the first active administrator.
   * There is no HTTP endpoint for this operation. A second active administrator must be created by promotion.
   * The Redis script refuses the write when an active administrator already exists, including under concurrent CLI runs.
   *
   * @param input Username, recovery email, and password collected interactively.
   * @returns The administrator record.
   */
  async provisionInitialAdministrator(input: {
    username: string;
    email: string;
    password: string;
  }): Promise<UserRecord> {
    const usernameError = getUsernameValidationError(input.username);
    if (usernameError) {
      throw new ApplicationError(400, ErrorCodes.invalidRequest, usernameError);
    }

    const email = normalizeEmail(input.email);
    if (!isPlausibleEmail(email) || email.endsWith(`@${this.config.syntheticEmailDomain}`)) {
      throw new ApplicationError(
        400,
        ErrorCodes.invalidRequest,
        'Enter a valid recovery email address.',
      );
    }

    const normalizedUsername = normalizeUsername(input.username);
    const userId = randomUUID();
    const owner = randomBytes(16).toString('hex');
    const createdAt = new Date().toISOString();

    const reservation = await this.users.reserveUsername({ normalizedUsername, owner, userId });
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
        email,
        password: input.password,
        emailVerified: true,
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
          'The administrator could not be provisioned.',
        );
      }

      const completed = await this.users.completeRegistration({
        owner,
        userId,
        firebaseUid,
        username: input.username,
        normalizedUsername,
        email,
        emailKind: 'real',
        emailVerified: true,
        createdAt,
        initialAdmin: true,
      });

      if (completed === 'admin_exists') {
        throw new ApplicationError(
          409,
          ErrorCodes.administratorExists,
          'An active administrator already exists.',
        );
      }

      if (completed !== 'ok') {
        throw new ApplicationError(
          503,
          ErrorCodes.registrationIncomplete,
          'The administrator could not be provisioned.',
        );
      }
    } catch (error) {
      try {
        const existing = firebaseUid ? await this.users.findByFirebaseUid(firebaseUid) : null;
        if (firebaseUid && !existing) {
          await this.firebase.deleteIdentityIfSafe({
            uid: firebaseUid,
            email,
            redisOwnsUid: false,
          });
        }

        if (!existing) {
          await this.users.releaseReservation({ normalizedUsername, owner });
        }
      } catch (compensationError) {
        this.logger.error(
          {
            event: 'administrator_compensation_failed',
            firebaseUid,
            causeName: compensationError instanceof Error ? compensationError.name : 'unknown',
          },
          'administrator provisioning compensation failed',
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
        'The administrator could not be provisioned.',
      );
    }

    try {
      await this.firebase.setRoleClaim(stored.firebaseUid, stored.role);
    } catch (error) {
      this.logger.error(
        {
          event: 'role_claim_failed',
          firebaseUid: stored.firebaseUid,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'role claim was not written',
      );
    }

    this.logger.info(
      {
        audit: true,
        action: 'initial_administrator_provisioned',
        actorId: stored.id,
        targetId: stored.id,
        previousValue: null,
        newValue: 'admin',
        at: stored.createdAt,
      },
      'administrative action',
    );

    return stored;
  }

  /**
   * Loads a user or returns 404.
   *
   * @param userId Application user id.
   * @returns The stored user.
   */
  private async requireUser(userId: string): Promise<UserRecord> {
    const user = await this.users.findById(userId);
    if (!user) {
      throw new ApplicationError(404, ErrorCodes.notFound, 'The user was not found.');
    }

    return user;
  }

  /**
   * Confirms Firebase still has the same verified recovery address before approval.
   *
   * @param user Account being approved.
   */
  private async requireVerifiedEmail(user: UserRecord): Promise<void> {
    const identity = await this.firebase.getIdentity(user.firebaseUid);
    if (!identity || identity.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider record could not be confirmed.',
      );
    }

    if (!identity.emailVerified) {
      throw new ApplicationError(
        409,
        ErrorCodes.emailUnverified,
        'The recovery email must be verified before this account can be approved.',
      );
    }

    if (!user.emailVerified) {
      await this.users.updateEmailVerified({
        userId: user.id,
        emailVerified: true,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  /**
   * Writes one administrative audit event.
   * The log is the audit record for this exercise. It is not an immutable audit database.
   *
   * @param context Request correlation data. CLI provisioning does not use this helper.
   * @param actor Administrator who performed the action.
   * @param target User who was changed.
   * @param action Stable action name.
   * @param previousValue Value before the change.
   * @param newValue Value after the change.
   */
  private audit(
    context: RequestContext,
    actor: UserRecord,
    target: UserRecord,
    action: string,
    previousValue: string,
    newValue: string,
  ): void {
    this.logger.info(
      {
        audit: true,
        action,
        actorId: actor.id,
        targetId: target.id,
        previousValue,
        newValue,
        requestId: context.requestId,
        at: new Date().toISOString(),
      },
      'administrative action',
    );
  }
}
