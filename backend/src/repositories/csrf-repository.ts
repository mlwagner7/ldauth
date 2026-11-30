import { createHash, randomBytes } from 'node:crypto';

import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { safeEqual } from '../utilities/secret';
import { executeRedis, type AppRedisClient } from './redis-client';
import { RedisKeys } from './redis-keys';

export type IssuedCsrfToken = {
  id: string;
  token: string;
};

/**
 * Stores the hash of a synchronizer CSRF token.
 * The browser receives the raw token in a JSON response and sends it back in a header.
 * The cookie holds only the lookup id, so JavaScript on another origin cannot read the token.
 */
export class CsrfRepository {
  private readonly keys: RedisKeys;

  /**
   * @param redis Shared Redis connection.
   * @param config Application configuration.
   */
  constructor(
    private readonly redis: AppRedisClient,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {
    this.keys = new RedisKeys(config.redisKeyPrefix);
  }

  /**
   * Creates a new CSRF token and stores its SHA-256 hash.
   * The raw token is returned once and is not written to Redis.
   *
   * @returns Cookie id and the token the browser must echo.
   */
  async issue(): Promise<IssuedCsrfToken> {
    const id = randomBytes(16).toString('hex');
    const token = randomBytes(32).toString('hex');
    const hash = this.hashToken(token);

    await executeRedis(
      this.redis.set(this.keys.csrf(id), hash, { EX: this.config.csrfTtlSeconds }),
      this.config.dependencyTimeoutMs,
      this.logger,
    );

    return { id, token };
  }

  /**
   * Compares a presented token with the stored hash.
   * A missing record fails closed.
   *
   * @param id Value from the CSRF cookie.
   * @param token Value from the CSRF header.
   * @returns True when the token matches the stored hash.
   */
  async verify(id: string, token: string): Promise<boolean> {
    if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(token)) {
      return false;
    }

    const stored = await executeRedis(
      this.redis.get(this.keys.csrf(id)),
      this.config.dependencyTimeoutMs,
      this.logger,
    );

    if (!stored) {
      return false;
    }

    return safeEqual(stored, this.hashToken(token));
  }

  /**
   * Hashes a CSRF token before storage.
   *
   * @param token Raw token.
   * @returns Hex-encoded SHA-256 hash.
   */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
