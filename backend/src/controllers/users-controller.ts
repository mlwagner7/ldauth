import { toPublicUser } from '../models/user';
import { requestId } from './http';

import type { NextFunction, Request, Response } from 'express';
import type { RequestSchemas } from '../dtos/requests';
import type { UserService } from '../services/user-service';

/**
 * Internal user-creation handler.
 * HTTP 200 is intentional. The assignment requires 200 for successful registration rather than 201.
 */
export class UsersController {
  /**
   * @param schemas Request schemas.
   * @param users Registration service.
   */
  constructor(
    private readonly schemas: RequestSchemas,
    private readonly users: UserService,
  ) {}

  /**
   * Creates an internal username-and-password account.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  create = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.schemas.internalRegistration.parse(request.body);
      const user = await this.users.register(
        { ...body, source: 'internal' },
        { requestId: requestId(response) },
      );
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };
}
