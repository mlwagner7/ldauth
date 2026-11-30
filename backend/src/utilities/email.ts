const EMAIL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/**
 * Returns whether the address has a simple, practical email shape.
 * This is not a full RFC parser. Firebase performs its own acceptance check.
 *
 * @param email Candidate address.
 * @returns True when the address matches the application email pattern.
 */
export function isPlausibleEmail(email: string): boolean {
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

/**
 * Canonical email used for uniqueness and Firebase account creation.
 * Surrounding whitespace is removed. The local part is not dotted-stripped or otherwise rewritten.
 *
 * @param email Candidate address.
 * @returns Lowercase address without surrounding whitespace.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
