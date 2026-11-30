import type { NextFunction, Request, Response } from 'express';

import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { executeRedis, type AppRedisClient } from '../repositories/redis-client';
import type { Logger } from 'pino';

/**
 * Process and dependency health endpoints.
 * Readiness pings Redis. It does not call Firebase on every probe.
 */
export class HealthController {
  /**
   * @param redis Shared Redis connection.
   * @param timeoutMs Maximum wait for the readiness ping.
   * @param logger Logger used by the Redis command wrapper.
   */
  constructor(
    private readonly redis: AppRedisClient,
    private readonly timeoutMs: number,
    private readonly logger: Logger,
  ) {}

  /**
   * Reports that the process can answer HTTP requests.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   */
  live = (_request: Request, response: Response): void => {
    response.status(200).json({ status: 'live' });
  };

  /**
   * Reports whether Redis is reachable.
   * A failed ping returns 503 so orchestrators stop sending traffic.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  ready = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const result = await executeRedis(this.redis.ping(), this.timeoutMs, this.logger);
      if (result !== 'PONG') {
        throw new ApplicationError(
          503,
          ErrorCodes.dependencyUnavailable,
          'The authorization store is unavailable.',
        );
      }

      response.status(200).json({ status: 'ready' });
    } catch (error) {
      next(error);
    }
  };
}
