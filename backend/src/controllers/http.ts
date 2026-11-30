import { ApplicationError, ErrorCodes } from '../errors/application-error';

import type { Request, Response } from 'express';
import type { UserRecord } from '../models/user';

/**
 * Reads the request id assigned by middleware.
 *
 * @param response HTTP response.
 * @returns Request id, or `unknown` when middleware did not run.
 */
export function requestId(response: Response): string {
  return response.locals.requestId ?? 'unknown';
}

/**
 * Reads the authenticated user placed on the response by authentication middleware.
 *
 * @param response HTTP response.
 * @returns The application user.
 */
export function requireActor(response: Response): UserRecord {
  const user = response.locals.user;
  if (!user) {
    throw new ApplicationError(
      401,
      ErrorCodes.authenticationRequired,
      'Authentication is required.',
    );
  }

  return user;
}

/**
 * Reads the user id route parameter.
 *
 * @param request HTTP request.
 * @returns User id.
 */
export function requireUserId(request: Request): string {
  const userId = request.params.id;
  if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) {
    throw new ApplicationError(404, ErrorCodes.notFound, 'The user was not found.');
  }

  return userId;
}
