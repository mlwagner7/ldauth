/**
 * Builds Redis key names for one environment.
 * A test run uses its own prefix so it cannot read or delete another environment's users.
 */
export class RedisKeys {
  /**
   * @param prefix Key namespace, for example `ldauth` or a per-test prefix.
   */
  constructor(private readonly prefix: string) {}

  /**
   * Hash key for one application user.
   *
   * @param userId Application user identifier.
   * @returns Redis key.
   */
  user(userId: string): string {
    return `${this.prefix}:user:${userId}`;
  }

  /**
   * Unique username index. The value is the application user id.
   *
   * @param normalizedUsername Lowercase username.
   * @returns Redis key.
   */
  username(normalizedUsername: string): string {
    return `${this.prefix}:username:${normalizedUsername}`;
  }

  /**
   * Firebase UID index. The value is the application user id.
   *
   * @param firebaseUid Firebase identity identifier.
   * @returns Redis key.
   */
  firebase(firebaseUid: string): string {
    return `${this.prefix}:firebase:${firebaseUid}`;
  }

  /**
   * Email index for both real and synthetic addresses.
   *
   * @param email Normalized email address.
   * @returns Redis key.
   */
  email(email: string): string {
    return `${this.prefix}:email:${email}`;
  }

  /**
   * Set of application user ids. Used to list users without scanning unrelated keys.
   *
   * @returns Redis key.
   */
  users(): string {
    return `${this.prefix}:users`;
  }

  /**
   * Short-lived ownership record for an in-progress registration.
   *
   * @param normalizedUsername Lowercase username.
   * @returns Redis key.
   */
  reservation(normalizedUsername: string): string {
    return `${this.prefix}:reservation:username:${normalizedUsername}`;
  }

  /**
   * Counter of active administrators. Role and status changes update it inside a Lua script.
   *
   * @returns Redis key.
   */
  adminCount(): string {
    return `${this.prefix}:admin:active-count`;
  }

  /**
   * Fixed-window rate-limit counter.
   *
   * @param bucket Scope and subject, already free of secrets.
   * @returns Redis key.
   */
  rateLimit(bucket: string): string {
    return `${this.prefix}:ratelimit:${bucket}`;
  }

  /**
   * Stored hash of a CSRF token.
   *
   * @param csrfId Identifier held in the CSRF cookie.
   * @returns Redis key.
   */
  csrf(csrfId: string): string {
    return `${this.prefix}:csrf:${csrfId}`;
  }
}
