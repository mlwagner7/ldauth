import { toPublicUser } from '../models/user';
import { requestId, requireActor, requireUserId } from './http';

import type { NextFunction, Request, Response } from 'express';
import type { RequestSchemas } from '../dtos/requests';
import type { UserAdministrationService } from '../services/user-administration-service';

/**
 * Administrator handlers for listing users and changing status or role.
 */
export class UserManagementController {
  /**
   * @param schemas Request schemas.
   * @param administration Administrator workflows.
   */
  constructor(
    private readonly schemas: RequestSchemas,
    private readonly administration: UserAdministrationService,
  ) {}

  /**
   * Returns application users to an administrator.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  list = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = requireActor(response);
      const users = await this.administration.listUsers(actor);
      response.status(200).json({ users: users.map(toPublicUser) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Approves or denies an account.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  changeStatus = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const actor = requireActor(response);
      const userId = requireUserId(request);
      const body = this.schemas.statusChange.parse(request.body);
      const user = await this.administration.changeStatus(actor, userId, body.status, {
        requestId: requestId(response),
      });
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Changes a user's role.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  changeRole = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = requireActor(response);
      const userId = requireUserId(request);
      const body = this.schemas.roleChange.parse(request.body);
      const user = await this.administration.changeRole(actor, userId, body.role, {
        requestId: requestId(response),
      });
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };
}
