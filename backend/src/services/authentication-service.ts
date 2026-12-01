import type { Logger } from 'pino';

import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { AccountRole, UserRecord } from '../models/user';
import type { IdentityProvider, UserStore } from './contracts';
import { normalizeUsername } from '../utilities/username';
import type { RequestContext } from './user-service';
import { AuthorizationService } from './authorization-service';

export type IssuedCredentials = {
  user: UserRecord;
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
};

export type TokenValidation =
  { valid: true; role: AccountRole; roleChanged: boolean } | { valid: false };

/**
 * Credential authentication and ID-token verification.
 * A correct password is not enough. The Redis account must exist, match the Firebase UID, and be active.
 * The ID token carries a `role` claim. This service still reads Redis before granting access.
 */
export class AuthenticationService {
  /**
   * @param users Redis user store.
   * @param firebase Firebase identity adapter.
   * @param authorization Account status rules.
   * @param logger Structured logger.
   */
  constructor(
    private readonly users: UserStore,
    private readonly firebase: IdentityProvider,
    private readonly authorization: AuthorizationService,
    private readonly logger: Logger,
  ) {}

  /**
   * Verifies a username and password and mints an ID token for an active account.
   * Unknown users and bad passwords return the same error. Pending and denied accounts are rejected only after the password is correct.
   * The token's role claim is written from Redis before the token is minted.
   *
   * @param input Submitted credentials.
   * @param context Correlation data for logs.
   * @returns The application user, the ID token, and the refresh token. The controller keeps the refresh token in an HTTP-only cookie.
   * @throws ApplicationError 401 when the credentials are not valid.
   * @throws ApplicationError 403 when the account is pending or denied.
   */
  async authenticate(
    input: { username: string; password: string },
    context: RequestContext,
  ): Promise<IssuedCredentials> {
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

    let proof: { uid: string; refreshToken: string };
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
    const issued = await this.mintAccessToken(user.firebaseUid, proof.refreshToken, user.role);
    this.logger.info(
      { event: 'authentication_succeeded', requestId: context.requestId, userId: user.id },
      'authentication succeeded',
    );

    return { user, ...issued };
  }

  /**
   * Mints a new ID token from the refresh token stored in the browser cookie.
   * When the role claim is behind Redis, the claim is rewritten and the token is minted again.
   *
   * @param refreshToken Refresh token from the HTTP-only cookie.
   * @param context Correlation data for logs.
   * @returns The active user and a replacement token pair.
   * @throws ApplicationError 401 when the refresh token is missing or revoked.
   * @throws ApplicationError 403 when the account is not active.
   */
  async refresh(refreshToken: string, context: RequestContext): Promise<IssuedCredentials> {
    const exchanged = await this.firebase.exchangeRefreshToken(refreshToken);
    const user = await this.requireActiveUser(exchanged.uid);

    if (exchanged.role === user.role) {
      return {
        user,
        accessToken: exchanged.accessToken,
        refreshToken: exchanged.refreshToken,
        expiresInSeconds: exchanged.expiresInSeconds,
      };
    }

    const issued = await this.mintAccessToken(user.firebaseUid, exchanged.refreshToken, user.role);
    this.logger.info(
      { event: 'access_token_refreshed', requestId: context.requestId, userId: user.id },
      'access token refreshed with the current role',
    );
    return { user, ...issued };
  }

  /**
   * Resolves an ID token to an active application user.
   * Firebase is checked first. Redis must then contain the same UID. A missing Redis record fails closed.
   * The role used for authorization is the Redis role, so a demotion applies on the next request.
   *
   * @param accessToken Firebase ID token from the Authorization header.
   * @returns The active application user.
   * @throws ApplicationError 401 when the token is missing, expired, or revoked.
   * @throws ApplicationError 403 when the account is not active.
   * @throws ApplicationError 503 when Firebase or Redis cannot be checked.
   */
  async verifyAccessToken(accessToken: string): Promise<UserRecord> {
    const verified = await this.firebase.verifyAccessToken(accessToken);
    return this.requireActiveUser(verified.uid);
  }

  /**
   * Checks an ID token for a future third-party caller.
   * A bad, expired, revoked, or inactive token is `{ valid: false }`.
   * An active account returns the Redis role and whether the claim on this token is behind that role.
   *
   * @param accessToken Firebase ID token.
   * @returns The validation result. Availability failures are thrown instead of reported as invalid.
   */
  async validateAccessToken(accessToken: string): Promise<TokenValidation> {
    let verified: { uid: string; role: AccountRole | null };
    try {
      verified = await this.firebase.verifyAccessToken(accessToken);
    } catch (error) {
      if (error instanceof ApplicationError && error.statusCode === 401) {
        return { valid: false };
      }

      throw error;
    }

    const user = await this.users.findByFirebaseUid(verified.uid);
    if (!user || user.firebaseUid !== verified.uid || user.status !== 'active') {
      return { valid: false };
    }

    return {
      valid: true,
      role: user.role,
      roleChanged: verified.role !== user.role,
    };
  }

  /**
   * Revokes Firebase refresh tokens for the user.
   * The controller always clears the refresh cookie. A revocation failure is returned so the client knows the server-side session may still exist.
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

  /**
   * Writes the current role claim and mints an ID token that contains it.
   *
   * @param uid Firebase UID.
   * @param refreshToken Refresh token to exchange after the claim write.
   * @param role Role currently stored in Redis.
   * @returns The new token pair.
   */
  private async mintAccessToken(
    uid: string,
    refreshToken: string,
    role: AccountRole,
  ): Promise<Omit<IssuedCredentials, 'user'>> {
    await this.firebase.setRoleClaim(uid, role);
    const issued = await this.firebase.exchangeRefreshToken(refreshToken);
    if (issued.uid !== uid || issued.role !== role) {
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider returned an incomplete response.',
      );
    }

    return {
      accessToken: issued.accessToken,
      refreshToken: issued.refreshToken,
      expiresInSeconds: issued.expiresInSeconds,
    };
  }

  /**
   * Loads the Redis user for a Firebase UID and requires that account to be active.
   *
   * @param uid Firebase UID from a verified token.
   * @returns The active application user.
   */
  private async requireActiveUser(uid: string): Promise<UserRecord> {
    const user = await this.users.findByFirebaseUid(uid);
    if (!user || user.firebaseUid !== uid) {
      throw new ApplicationError(
        401,
        ErrorCodes.authenticationRequired,
        'Authentication is required.',
      );
    }

    this.authorization.assertActive(user);
    return user;
  }
}
