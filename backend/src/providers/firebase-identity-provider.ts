import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { withTimeout } from '../utilities/timeout';

export type CreatedIdentity = {
  uid: string;
};

export type FirebaseIdentity = {
  uid: string;
  email: string;
  emailVerified: boolean;
};

const invalidCredentialCodes = new Set([
  'INVALID_PASSWORD',
  'EMAIL_NOT_FOUND',
  'INVALID_LOGIN_CREDENTIALS',
  'INVALID_EMAIL',
]);

const invalidSessionCodes = new Set([
  'auth/argument-error',
  'auth/invalid-argument',
  'auth/session-cookie-expired',
  'auth/session-cookie-revoked',
  'auth/invalid-session-cookie',
]);

/**
 * Firebase Authentication adapter.
 * Password verification uses the Identity Toolkit REST API because the Admin SDK cannot check a password.
 * The ID token returned by that call is exchanged for a session cookie inside this class and is not returned.
 */
export class FirebaseIdentityProvider {
  /**
   * @param auth Admin SDK auth handle.
   * @param config Application configuration.
   * @param logger Structured logger. Tokens and passwords are never written.
   * @param fetchImpl HTTP implementation. Tests can substitute a fake.
   */
  constructor(
    private readonly auth: Auth,
    private readonly config: AppConfig,
    private readonly logger: Logger,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /**
   * Creates a Firebase password account.
   * Synthetic accounts are marked verified so Firebase does not treat them as waiting for a mailbox.
   *
   * @param input Email, password, and verification flag.
   * @returns The new Firebase UID.
   * @throws ApplicationError when the address is already in use or Firebase is unavailable.
   */
  async createIdentity(input: {
    email: string;
    password: string;
    emailVerified: boolean;
    displayName: string;
  }): Promise<CreatedIdentity> {
    try {
      const record = await this.adminCall(() =>
        this.auth.createUser({
          email: input.email,
          password: input.password,
          emailVerified: input.emailVerified,
          displayName: input.displayName,
          disabled: false,
        }),
      );
      return { uid: record.uid };
    } catch (error) {
      throw this.translateAdminError(error);
    }
  }

  /**
   * Reads a Firebase account.
   *
   * @param uid Firebase UID.
   * @returns The identity, or null when Firebase has no such user.
   */
  async getIdentity(uid: string): Promise<FirebaseIdentity | null> {
    try {
      const record = await this.adminCall(() => this.auth.getUser(uid));
      return {
        uid: record.uid,
        email: record.email ?? '',
        emailVerified: record.emailVerified,
      };
    } catch (error) {
      if (this.errorCode(error) === 'auth/user-not-found') {
        return null;
      }

      throw this.translateAdminError(error);
    }
  }

  /**
   * Deletes a Firebase account only when its email still matches the account this process created
   * and Redis has no application user for that UID.
   * Any uncertainty leaves the Firebase account in place.
   *
   * @param input UID, expected email, and whether Redis already points at the UID.
   * @returns `deleted` or `left_in_place`.
   */
  async deleteIdentityIfSafe(input: {
    uid: string;
    email: string;
    redisOwnsUid: boolean;
  }): Promise<'deleted' | 'left_in_place'> {
    if (input.redisOwnsUid) {
      this.logger.error(
        {
          event: 'firebase_compensation_skipped',
          firebaseUid: input.uid,
          reason: 'redis_owns_uid',
        },
        'skipped Firebase compensation because an application user exists',
      );
      return 'left_in_place';
    }

    const identity = await this.getIdentity(input.uid);
    if (!identity || identity.email.toLowerCase() !== input.email.toLowerCase()) {
      this.logger.error(
        {
          event: 'firebase_compensation_skipped',
          firebaseUid: input.uid,
          reason: 'identity_mismatch',
        },
        'skipped Firebase compensation because the identity did not match',
      );
      return 'left_in_place';
    }

    try {
      await this.adminCall(() => this.auth.deleteUser(input.uid));
      return 'deleted';
    } catch (error) {
      this.logger.error(
        {
          event: 'firebase_compensation_failed',
          firebaseUid: input.uid,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'firebase compensation delete failed',
      );
      return 'left_in_place';
    }
  }

  /**
   * Checks a password through Identity Toolkit.
   * The ID token is returned only so the caller can create a session after authorization succeeds.
   * Callers must not log the token or place it in a response.
   *
   * @param email Firebase account email, which may be synthetic.
   * @param password Password exactly as submitted.
   * @returns The Firebase UID and a short-lived ID token.
   * @throws ApplicationError 401 for bad credentials and 503 when Firebase cannot be reached.
   */
  async verifyPassword(email: string, password: string): Promise<{ uid: string; idToken: string }> {
    const signedIn = await this.signInWithPassword(email, password);
    return { uid: signedIn.localId, idToken: signedIn.idToken };
  }

  /**
   * Exchanges an ID token for a Firebase session cookie.
   * Call this only after the application account is allowed to sign in.
   *
   * @param idToken Short-lived token from {@link verifyPassword}.
   * @param expiresInMs Cookie lifetime accepted by Firebase.
   * @returns Session cookie value.
   */
  async createSession(idToken: string, expiresInMs: number): Promise<string> {
    return this.createSessionCookie(idToken, expiresInMs);
  }

  /**
   * Verifies a session cookie and checks Firebase revocation.
   * Invalid cookies become authentication failures. Network failures stay availability failures.
   *
   * @param sessionCookie Cookie value presented by the browser.
   * @returns The Firebase UID.
   */
  async verifySession(sessionCookie: string): Promise<{ uid: string }> {
    try {
      const decoded = await this.adminCall(() =>
        this.auth.verifySessionCookie(sessionCookie, true),
      );
      return { uid: decoded.uid };
    } catch (error) {
      if (error instanceof ApplicationError) {
        throw error;
      }

      const code = this.errorCode(error);
      if (invalidSessionCodes.has(code)) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      this.logger.error(
        {
          event: 'session_verification_failed',
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'session verification failed',
      );
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider is unavailable.',
      );
    }
  }

  /**
   * Revokes refresh tokens for a user so existing session cookies fail their next revocation check.
   * This signs the user out of every device. The application does not keep a per-device session list.
   *
   * @param uid Firebase UID.
   */
  async revokeSessions(uid: string): Promise<void> {
    try {
      await this.adminCall(() => this.auth.revokeRefreshTokens(uid));
    } catch (error) {
      throw this.translateAdminError(error);
    }
  }

  /**
   * Asks Firebase to send a password-reset email.
   * Completion of the reset happens on Firebase's hosted page. This service does not issue its own reset token.
   *
   * @param email Real recovery address.
   */
  async sendPasswordReset(email: string): Promise<void> {
    await this.postIdentityToolkit('sendOobCode', {
      requestType: 'PASSWORD_RESET',
      email,
    });
  }

  /**
   * Asks Firebase to send an address-verification email.
   * The password is used only to obtain a short-lived ID token, which is not logged or returned.
   *
   * @param email Real recovery address.
   * @param password Current password.
   * @returns `sent` or `invalid_credentials`.
   */
  async sendEmailVerification(
    email: string,
    password: string,
  ): Promise<'sent' | 'invalid_credentials'> {
    try {
      const signedIn = await this.signInWithPassword(email, password);
      await this.postIdentityToolkit('sendOobCode', {
        requestType: 'VERIFY_EMAIL',
        idToken: signedIn.idToken,
      });
      return 'sent';
    } catch (error) {
      if (error instanceof ApplicationError && error.code === ErrorCodes.invalidCredentials) {
        return 'invalid_credentials';
      }

      throw error;
    }
  }

  /**
   * Calls the supported password sign-in endpoint.
   *
   * @param email Account email.
   * @param password Submitted password.
   * @returns The UID and a short-lived ID token used only inside this class.
   */
  private async signInWithPassword(
    email: string,
    password: string,
  ): Promise<{ localId: string; idToken: string }> {
    const response = await this.postIdentityToolkit('signInWithPassword', {
      email,
      password,
      returnSecureToken: true,
    });

    const localId = response.localId;
    const idToken = response.idToken;
    if (typeof localId !== 'string' || typeof idToken !== 'string' || !localId || !idToken) {
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider returned an incomplete response.',
      );
    }

    return { localId, idToken };
  }

  /**
   * Exchanges an ID token for a Firebase session cookie.
   *
   * @param idToken Short-lived token from password sign-in.
   * @param expiresInMs Cookie lifetime accepted by Firebase.
   * @returns Session cookie value.
   */
  private async createSessionCookie(idToken: string, expiresInMs: number): Promise<string> {
    try {
      return await this.adminCall(() =>
        this.auth.createSessionCookie(idToken, { expiresIn: expiresInMs }),
      );
    } catch (error) {
      throw this.translateAdminError(error);
    }
  }

  /**
   * Posts to Identity Toolkit, using the emulator when it is configured.
   *
   * @param method Identity Toolkit method name.
   * @param body JSON body. May contain a password or ID token and must not be logged.
   * @returns Parsed JSON object.
   */
  private async postIdentityToolkit(
    method: string,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const url = this.identityToolkitUrl(method);
    let response: Response;

    try {
      response = await withTimeout(
        this.fetchImpl(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.config.dependencyTimeoutMs),
        }),
        this.config.dependencyTimeoutMs,
        'The identity provider',
      );
    } catch (error) {
      if (error instanceof ApplicationError) {
        throw error;
      }

      this.logger.error(
        {
          event: 'firebase_rest_failed',
          method,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'firebase request failed',
      );
      throw new ApplicationError(
        503,
        ErrorCodes.dependencyUnavailable,
        'The identity provider is unavailable.',
      );
    }

    const payload = await this.readJsonObject(response);
    if (response.ok) {
      return payload;
    }

    const rawMessage = this.identityToolkitMessage(payload);
    const passwordMessage = messageFromIdentityToolkitPasswordError(rawMessage);
    if (passwordMessage) {
      throw new ApplicationError(400, ErrorCodes.invalidRequest, passwordMessage);
    }

    const code = this.identityToolkitCode(payload);
    if (invalidCredentialCodes.has(code)) {
      throw new ApplicationError(
        401,
        ErrorCodes.invalidCredentials,
        'The username or password is incorrect.',
      );
    }

    if (code === 'EMAIL_EXISTS') {
      throw new ApplicationError(
        409,
        ErrorCodes.emailConflict,
        'That email address is not available.',
      );
    }

    if (code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
      throw new ApplicationError(
        429,
        ErrorCodes.rateLimited,
        'Too many requests. Try again later.',
      );
    }

    this.logger.error(
      { event: 'firebase_rest_rejected', method, firebaseCode: code },
      'firebase rejected a request',
    );
    throw new ApplicationError(
      503,
      ErrorCodes.dependencyUnavailable,
      'The identity provider is unavailable.',
    );
  }

  /**
   * Builds the Identity Toolkit URL for production or the local emulator.
   * The API key is a project identifier, not an application authorization secret.
   *
   * @param method Identity Toolkit method name.
   * @returns Absolute URL.
   */
  private identityToolkitUrl(method: string): string {
    const key = encodeURIComponent(this.config.firebase.apiKey);
    if (this.config.firebase.emulatorHost) {
      return `http://${this.config.firebase.emulatorHost}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=${key}`;
    }

    return `https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${key}`;
  }

  /**
   * Reads a JSON object from a response without logging the body.
   *
   * @param response Fetch response.
   * @returns Object payload, or an empty object when the body is not an object.
   */
  private async readJsonObject(response: Response): Promise<Record<string, unknown>> {
    try {
      const payload: unknown = await response.json();
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        return payload as Record<string, unknown>;
      }
    } catch {
      return {};
    }

    return {};
  }

  /**
   * Reads the Identity Toolkit error message without logging it.
   *
   * @param payload Error payload.
   * @returns Message string, or an empty string when it is absent.
   */
  private identityToolkitMessage(payload: Record<string, unknown>): string {
    const error = payload.error;
    if (!error || typeof error !== 'object' || Array.isArray(error)) {
      return '';
    }

    const message = (error as { message?: unknown }).message;
    return typeof message === 'string' ? message : '';
  }

  /**
   * Extracts the Identity Toolkit error code.
   *
   * @param payload Error payload.
   * @returns Code string, or an empty string when it is absent.
   */
  private identityToolkitCode(payload: Record<string, unknown>): string {
    const message = this.identityToolkitMessage(payload);
    return message.split(' ')[0] ?? '';
  }

  /**
   * Applies the dependency timeout to an Admin SDK call.
   * The SDK request itself is not cancelled when the timer wins.
   *
   * @param operation Admin SDK operation.
   * @returns The operation result.
   */
  private async adminCall<T>(operation: () => Promise<T>): Promise<T> {
    return withTimeout(operation(), this.config.dependencyTimeoutMs, 'The identity provider');
  }

  /**
   * Maps Admin SDK failures to application errors.
   * Password requirement text from Firebase is returned. Other Firebase messages are not.
   *
   * @param error Thrown Admin SDK error.
   * @returns Application error.
   */
  private translateAdminError(error: unknown): ApplicationError {
    if (error instanceof ApplicationError) {
      return error;
    }

    const passwordMessage = messageFromFirebasePasswordError(error);
    if (passwordMessage) {
      return new ApplicationError(400, ErrorCodes.invalidRequest, passwordMessage);
    }

    const code = this.errorCode(error);
    if (code === 'auth/email-already-exists') {
      return new ApplicationError(
        409,
        ErrorCodes.emailConflict,
        'That email address is not available.',
      );
    }

    if (code === 'auth/invalid-email') {
      return new ApplicationError(400, ErrorCodes.invalidRequest, 'Enter a valid email address.');
    }

    this.logger.error(
      {
        event: 'firebase_admin_failed',
        causeName: error instanceof Error ? error.name : 'unknown',
        firebaseCode: code,
      },
      'firebase admin call failed',
    );
    return new ApplicationError(
      503,
      ErrorCodes.dependencyUnavailable,
      'The identity provider is unavailable.',
    );
  }

  /**
   * Reads an error code from an Admin SDK error object.
   *
   * @param error Thrown value.
   * @returns Code string, or an empty string.
   */
  private errorCode(error: unknown): string {
    if (!error || typeof error !== 'object' || !('code' in error)) {
      return '';
    }

    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : '';
  }
}

const firebasePasswordErrorCodes = new Set([
  'auth/invalid-password',
  'auth/password-does-not-meet-requirements',
]);

const identityToolkitPasswordErrorCodes = new Set([
  'WEAK_PASSWORD',
  'PASSWORD_DOES_NOT_MEET_REQUIREMENTS',
]);

/**
 * Returns Firebase's password requirement text when the Admin SDK rejected the password.
 * Other errors return null. The submitted password is not added to the text.
 *
 * @param error Thrown Admin SDK error.
 * @returns A sentence safe to show, or null when this is not a password requirement failure.
 */
export function messageFromFirebasePasswordError(error: unknown): string | null {
  if (!firebasePasswordErrorCodes.has(readErrorCode(error))) {
    return null;
  }

  const rawMessage = readHttpErrorMessage(error);
  const detailed = messageFromIdentityToolkitPasswordError(rawMessage);
  if (detailed && rawMessage.includes(':')) {
    return detailed;
  }

  return readableProviderText(error instanceof Error ? error.message : '');
}

/**
 * Returns Firebase's password requirement text from an Identity Toolkit error message.
 *
 * @param rawMessage Identity Toolkit `error.message`, which starts with the error code.
 * @returns A sentence safe to show, or null when this is not a password requirement failure.
 */
export function messageFromIdentityToolkitPasswordError(rawMessage: string): string | null {
  const code = rawMessage.split(' ')[0] ?? '';
  if (!identityToolkitPasswordErrorCodes.has(code)) {
    return null;
  }

  const separator = rawMessage.indexOf(':');
  const detail = separator >= 0 ? rawMessage.slice(separator + 1) : '';
  return readableProviderText(detail);
}

/**
 * Keeps a short, single-line Firebase sentence.
 *
 * @param message Provider text.
 * @returns Text safe to show to the person who submitted the form.
 */
function readableProviderText(message: string): string {
  const cleaned = message.trim();
  if (cleaned && cleaned.length <= 300 && !cleaned.includes('\n')) {
    return cleaned;
  }

  return 'The password does not meet the identity provider requirements.';
}

/**
 * Reads an error code from an Admin SDK error object.
 *
 * @param error Thrown value.
 * @returns Code string, or an empty string.
 */
function readErrorCode(error: unknown): string {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return '';
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

/**
 * Reads the Identity Toolkit message kept on an Admin SDK error.
 *
 * @param error Thrown Admin SDK error.
 * @returns Raw `error.message`, or an empty string.
 */
function readHttpErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object' || !('httpResponse' in error)) {
    return '';
  }

  const data = (error as { httpResponse?: { data?: unknown } }).httpResponse?.data;
  if (!data || typeof data !== 'object' || !('error' in data)) {
    return '';
  }

  const message = (data as { error?: { message?: unknown } }).error?.message;
  return typeof message === 'string' ? message : '';
}

/**
 * Initializes the Admin SDK once per process.
 * The emulator is selected by the environment variable the SDK reads. No service-account key is required for the emulator.
 *
 * @param config Application configuration.
 * @returns Firebase Auth handle.
 */
export function createFirebaseAuth(config: AppConfig): Auth {
  if (config.firebase.emulatorHost) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = config.firebase.emulatorHost;
  }

  const existing = getApps()[0];
  const app =
    existing ??
    initializeApp(
      config.firebase.emulatorHost
        ? { projectId: config.firebase.projectId }
        : {
            credential: cert({
              projectId: config.firebase.projectId,
              clientEmail: config.firebase.clientEmail ?? '',
              privateKey: config.firebase.privateKey ?? '',
            }),
            projectId: config.firebase.projectId,
          },
    );

  return getAuth(app);
}
