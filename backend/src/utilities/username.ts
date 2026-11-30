/**
 * Username rules shared by request validation and persistence.
 * Usernames are matched case-insensitively. The original spelling is stored for display.
 */

const USERNAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/;

/**
 * Returns a client-safe validation message, or null when the username is acceptable.
 * The value is not trimmed. Leading or trailing spaces fail the character rule.
 *
 * @param username Candidate username.
 * @returns A validation message, or null when the username is valid.
 */
export function getUsernameValidationError(username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) {
    return 'Username must be 3 to 32 characters and start with a letter or number. Periods, underscores, and hyphens are allowed.';
  }

  return null;
}

/**
 * Canonical form used for uniqueness.
 * The alphabet is ASCII, so `toLowerCase` is stable and does not depend on the server locale.
 *
 * @param username Display username that has already passed validation.
 * @returns Lowercase username used for lookups and reservations.
 */
export function normalizeUsername(username: string): string {
  return username.toLowerCase();
}
