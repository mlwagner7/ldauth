import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

import { toApplicationError } from '../errors/translate-error';

/**
 * Serializes failures as JSON and logs server-side failures without the request body.
 *
 * @param logger Structured logger.
 * @returns Express error middleware.
 */
export function errorMiddleware(
  logger: Logger,
): (error: unknown, req: Request, res: Response, next: NextFunction) => void {
  return (error, _request, response, _next) => {
    const applicationError = toApplicationError(error);
    const requestId = response.locals.requestId ?? 'unknown';

    if (applicationError.statusCode >= 500) {
      logger.error(
        {
          event: 'request_failed',
          requestId,
          code: applicationError.code,
          causeName: error instanceof Error ? error.name : 'unknown',
        },
        'request failed',
      );
    }

    response.status(applicationError.statusCode).json({
      error: {
        code: applicationError.code,
        message: applicationError.message,
        requestId,
        ...(applicationError.details ? { details: applicationError.details } : {}),
      },
    });
  };
}
