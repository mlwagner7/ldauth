/**
 * Password policy.
 * Length is the control. Composition rules are intentionally omitted so passphrases remain usable.
 * Passwords are never trimmed, lowercased, or truncated.
 */

export type PasswordPolicy = {
  minLength: number;
  maxLength: number;
};

/**
 * Returns true when the password contains an ASCII control character.
 * The check is written with character codes so the source does not contain a control-character regex.
 *
 * @param password Candidate password.
 * @returns True when a control character is present.
 */
function containsControlCharacter(password: string): boolean {
  for (let index = 0; index < password.length; index += 1) {
    const code = password.charCodeAt(index);
    if (code <= 31 || code === 127) {
      return true;
    }
  }

  return false;
}

/**
 * Returns a client-safe validation message, or null when the password meets the policy.
 *
 * @param password Candidate password. The exact characters are preserved.
 * @param policy Configured length bounds.
 * @returns A validation message, or null when the password is valid.
 */
export function getPasswordValidationError(
  password: string,
  policy: PasswordPolicy,
): string | null {
  if (password.length < policy.minLength) {
    return `Password must be at least ${policy.minLength} characters.`;
  }

  if (password.length > policy.maxLength) {
    return `Password must be at most ${policy.maxLength} characters.`;
  }

  if (containsControlCharacter(password)) {
    return 'Password cannot include control characters.';
  }

  return null;
}
