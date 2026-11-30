/**
 * Named runtime limits and cookie names.
 * Firebase session cookies must last between 5 minutes and 14 days.
 */

/** Browser session cookie. Host-only; the Domain attribute is never set. */
export const SESSION_COOKIE_NAME = 'ldauth_session';

/** Identifier cookie for the synchronizer CSRF token. The token itself is not stored here. */
export const CSRF_COOKIE_NAME = 'ldauth_csrf';

/** Header the browser sends with the CSRF token returned by the API. */
export const CSRF_HEADER_NAME = 'x-csrf-token';

/** Shared secret header used only by trusted internal services. */
export const INTERNAL_SERVICE_HEADER_NAME = 'x-internal-service-key';

/** Minimum Firebase session-cookie lifetime. */
export const FIREBASE_SESSION_MIN_MS = 5 * 60 * 1000;

/** Maximum Firebase session-cookie lifetime. */
export const FIREBASE_SESSION_MAX_MS = 14 * 24 * 60 * 60 * 1000;

/** Default browser session lifetime: 5 days. */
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

/** Floor for the configurable password length. Shorter passwords are rejected at startup. */
export const PASSWORD_MIN_LENGTH_FLOOR = 15;

/** Firebase accepts very long passwords. The application limit stays well below that ceiling. */
export const PASSWORD_MAX_LENGTH_DEFAULT = 128;

/** Reserved domain for accounts that have no real recovery address. */
export const DEFAULT_SYNTHETIC_EMAIL_DOMAIN = 'internal.ldauth.invalid';
