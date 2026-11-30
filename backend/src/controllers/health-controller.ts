import { executeRedis } from '../repositories/redis-client';

import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import type { AppRedisClient } from '../repositories/redis-client';

/**
 * One health endpoint.
 * The JSON body says whether the process is live and whether Redis is ready. Readiness does not call Firebase.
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
   * Reports process liveness and Redis readiness together.
   * Redis failure is HTTP 503 with `ready: false`. The process is still live.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   */
  check = async (_request: Request, response: Response): Promise<void> => {
    try {
      const result = await executeRedis(this.redis.ping(), this.timeoutMs, this.logger);
      response.status(result === 'PONG' ? 200 : 503).json({
        live: true,
        ready: result === 'PONG',
      });
    } catch {
      response.status(503).json({ live: true, ready: false });
    }
  };
}
