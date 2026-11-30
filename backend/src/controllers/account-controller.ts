import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { toPublicUser } from '../models/user';
import { requestId } from './http';

import type { NextFunction, Request, Response } from 'express';
import type { UserService } from '../services/user-service';

/**
 * Handler for the signed-in user's own account.
 */
export class AccountController {
  /**
   * @param users Profile service.
   */
  constructor(private readonly users: UserService) {}

  /**
   * Returns the authenticated user's profile from Redis.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  current = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const user = response.locals.user;
      if (!user) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      const current = await this.users.getOwnAccount(user, { requestId: requestId(response) });
      response.status(200).json({ user: toPublicUser(current) });
    } catch (error) {
      next(error);
    }
  };
}
