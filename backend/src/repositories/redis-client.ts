import { createClient, type RedisClientType } from 'redis';

import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { withTimeout } from '../utilities/timeout';

/** Connected Redis client shared by repositories. One process keeps one connection. */
export type AppRedisClient = RedisClientType;

/**
 * Creates the Redis client without connecting.
 * Connection happens once during application startup.
 *
 * @param config Validated application configuration.
 * @returns A Redis client with a short connect timeout and no offline command queue.
 */
export function createRedisClient(config: AppConfig): AppRedisClient {
  return createClient({
    url: config.redisUrl,
    socket: {
      connectTimeout: config.dependencyTimeoutMs,
      reconnectStrategy: (retries: number) => {
        if (retries > 5) {
          return new Error('Redis reconnect limit reached.');
        }

        return Math.min(retries * 100, 1_000);
      },
    },
    disableOfflineQueue: true,
  });
}

/**
 * Runs a Redis command and converts failures into a client-safe availability error.
 * The original error name is retained as `cause` for logs and is not returned to clients.
 *
 * @param operation Redis command.
 * @param timeoutMs Maximum wait.
 * @param logger Logger that receives the error name. Messages are omitted because they can contain connection strings.
 * @returns The command result.
 * @throws ApplicationError with status 503 when Redis is slow or unavailable.
 */
export async function executeRedis<T>(
  operation: Promise<T>,
  timeoutMs: number,
  logger: Logger,
): Promise<T> {
  try {
    return await withTimeout(operation, timeoutMs, 'The authorization store');
  } catch (error) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    logger.error(
      { event: 'redis_command_failed', causeName: error instanceof Error ? error.name : 'unknown' },
      'redis command failed',
    );
    throw new ApplicationError(
      503,
      ErrorCodes.dependencyUnavailable,
      'The authorization store is unavailable.',
    );
  }
}
