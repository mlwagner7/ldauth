import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { UserRecord } from '../models/user';
import type { IdentityProvider, UserStore } from './contracts';
import { normalizeUsername } from '../utilities/username';
import type { RequestContext } from './user-service';
import { AuthorizationService } from './authorization-service';

/**
 * Credential authentication and session verification.
 * A correct password is not enough. The Redis account must exist, match the Firebase UID, and be active.
 */
export class AuthenticationService {
  /**
   * @param users Redis user store.
   * @param firebase Firebase identity adapter.
   * @param authorization Account status rules.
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
   * Verifies a username and password and creates a Firebase session cookie for an active account.
   * Unknown users and bad passwords return the same error. Pending and denied accounts are rejected only after the password is correct.
   *
   * @param input Submitted credentials.
   * @param context Correlation data for logs.
   * @returns The application user and session cookie value. The controller sets the cookie.
   * @throws ApplicationError 401 when the credentials are not valid.
   * @throws ApplicationError 403 when the account is pending or denied.
   */
  async authenticate(
    input: { username: string; password: string },
    context: RequestContext,
  ): Promise<{ user: UserRecord; sessionCookie: string }> {
    const normalizedUsername = normalizeUsername(input.username);
    const user = await this.users.findByNormalizedUsername(normalizedUsername);

    if (!user) {
      this.logger.info(
        { event: 'authentication_failed', requestId: context.requestId, reason: 'unknown_user' },
        'authentication failed',
      );
      throw new ApplicationError(
        401,
        ErrorCodes.invalidCredentials,
        'The username or password is incorrect.',
      );
    }

    let proof: { uid: string; idToken: string };
    try {
      proof = await this.firebase.verifyPassword(user.email, input.password);
    } catch (error) {
      if (error instanceof ApplicationError && error.code === ErrorCodes.invalidCredentials) {
        this.logger.info(
          {
            event: 'authentication_failed',
            requestId: context.requestId,
            userId: user.id,
            reason: 'invalid_password',
          },
          'authentication failed',
        );
      }

      throw error;
    }

    if (proof.uid !== user.firebaseUid) {
      this.logger.error(
        { event: 'identity_mismatch', requestId: context.requestId, userId: user.id },
        'firebase identity did not match the application user',
      );
      throw new ApplicationError(
        401,
        ErrorCodes.invalidCredentials,
        'The username or password is incorrect.',
      );
    }

    this.authorization.assertActive(user);
    const sessionCookie = await this.firebase.createSession(
      proof.idToken,
      this.config.sessionExpirationMs,
    );
    this.logger.info(
      { event: 'authentication_succeeded', requestId: context.requestId, userId: user.id },
      'authentication succeeded',
    );

    return { user, sessionCookie };
  }

  /**
   * Resolves a session cookie to an active application user.
   * Firebase is checked first. Redis must then contain the same UID. A missing Redis record fails closed.
   *
   * @param sessionCookie Cookie value.
   * @returns The active application user.
   * @throws ApplicationError 401 when the session is missing or revoked.
   * @throws ApplicationError 403 when the account is not active.
   * @throws ApplicationError 503 when Firebase or Redis cannot be checked.
   */
  async verifySession(sessionCookie: string): Promise<UserRecord> {
    const verified = await this.firebase.verifySession(sessionCookie);
    const user = await this.users.findByFirebaseUid(verified.uid);

    if (!user || user.firebaseUid !== verified.uid) {
      throw new ApplicationError(
        401,
        ErrorCodes.authenticationRequired,
        'Authentication is required.',
      );
    }

    this.authorization.assertActive(user);
    return user;
  }

  /**
   * Revokes Firebase refresh tokens for the user.
   * The controller always clears the browser cookie. A revocation failure is returned so the client knows the server-side session may still exist.
   *
   * @param user Authenticated user.
   * @param context Correlation data for logs.
   */
  async signOut(user: UserRecord, context: RequestContext): Promise<void> {
    await this.firebase.revokeSessions(user.firebaseUid);
    this.logger.info(
      { event: 'sign_out', requestId: context.requestId, userId: user.id },
      'user signed out',
    );
  }
}
