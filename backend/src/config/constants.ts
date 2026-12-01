/**
 * Named runtime limits and cookie names.
 * The refresh cookie lifetime stays inside 5 minutes and 14 days.
 */

/** HttpOnly cookie that holds the Firebase refresh token. The ID token is not stored in a cookie. */
export const REFRESH_COOKIE_NAME = 'ldauth_refresh';

/** Identifier cookie for the synchronizer CSRF token. The token itself is not stored here. */
export const CSRF_COOKIE_NAME = 'ldauth_csrf';

/** Header the browser sends with the CSRF token returned by the API. */
export const CSRF_HEADER_NAME = 'x-csrf-token';

/** Shared secret header used only by trusted internal services. */
export const INTERNAL_SERVICE_HEADER_NAME = 'x-internal-service-key';

/** Minimum refresh-cookie lifetime. */
export const FIREBASE_SESSION_MIN_MS = 5 * 60 * 1000;

/** Maximum refresh-cookie lifetime. */
export const FIREBASE_SESSION_MAX_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Confirms the built-in time limits still match Firebase and outlast a dependency call.
 * Startup calls this so a changed constant cannot silently fall outside those bounds.
 *
 * @param dependencyTimeoutMs Configured timeout for Firebase and Redis calls.
 */
export function assertTimeLimits(dependencyTimeoutMs: number): void {
  if (FIREBASE_SESSION_MIN_MS !== 5 * 60 * 1000) {
    throw new Error('FIREBASE_SESSION_MIN_MS must stay at 5 minutes.');
  }

  if (FIREBASE_SESSION_MAX_MS !== 14 * 24 * 60 * 60 * 1000) {
    throw new Error('FIREBASE_SESSION_MAX_MS must stay at 14 days.');
  }

  if (
    DEFAULT_SESSION_MS < FIREBASE_SESSION_MIN_MS ||
    DEFAULT_SESSION_MS > FIREBASE_SESSION_MAX_MS
  ) {
    throw new Error('DEFAULT_SESSION_MS must fall inside the refresh-cookie lifetime.');
  }

  if (CSRF_TTL_SECONDS < 60) {
    throw new Error('CSRF_TTL_SECONDS must be at least 60 seconds.');
  }

  if (REGISTRATION_RESERVATION_TTL_SECONDS * 1000 <= dependencyTimeoutMs) {
    throw new Error('The username reservation must outlast a dependency timeout.');
  }
}

/** Default refresh-cookie lifetime: 5 days. The ID token itself expires after about an hour. */
export const DEFAULT_SESSION_MS = 5 * 24 * 60 * 60 * 1000;

/** Maximum JSON body size accepted by the API. */
export const JSON_BODY_LIMIT = '10kb';

/**
 * How long a username reservation is held while Firebase account creation is in progress.
 * This is much longer than the dependency timeout so a slow identity call does not lose the reservation.
 */
export const REGISTRATION_RESERVATION_TTL_SECONDS = 120;

/** Lifetime of a CSRF token and its matching cookie. */
export const CSRF_TTL_SECONDS = 4 * 60 * 60;

/** Reserved domain for accounts that have no real recovery address. */
export const DEFAULT_SYNTHETIC_EMAIL_DOMAIN = 'internal.ldauth.invalid';
