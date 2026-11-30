import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { executeRedis, type AppRedisClient } from './redis-client';
import { RedisKeys } from './redis-keys';
import { consumeRateLimitScript } from './redis-scripts';

export type RateLimitDecision = {
  allowed: boolean;
  retryAfterSeconds: number;
};

/**
 * Distributed fixed-window rate limit stored in Redis.
 * Limits remain in force across application instances because they do not live in process memory.
 */
export class RateLimitRepository {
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
   * Consumes one request from a named bucket.
   * The bucket key must already be a non-secret subject such as an address or a hash.
   *
   * @param bucket Rate-limit bucket name.
   * @param limit Maximum requests allowed in the window.
   * @param windowSeconds Window length. The key expires after this many seconds.
   * @returns Whether the request is allowed and how long a rejected caller should wait.
   */
  async consume(bucket: string, limit: number, windowSeconds: number): Promise<RateLimitDecision> {
    const reply = await executeRedis(
      this.redis.eval(consumeRateLimitScript, {
        keys: [this.keys.rateLimit(bucket)],
        arguments: [String(windowSeconds)],
      }),
      this.config.dependencyTimeoutMs,
      this.logger,
    );

    const count = Array.isArray(reply) ? Number(reply[0]) : Number.NaN;
    const ttl = Array.isArray(reply) ? Number(reply[1]) : windowSeconds;

    if (!Number.isFinite(count)) {
      return { allowed: false, retryAfterSeconds: windowSeconds };
    }

    return {
      allowed: count <= limit,
      retryAfterSeconds: Number.isFinite(ttl) && ttl > 0 ? ttl : windowSeconds,
    };
  }
}
