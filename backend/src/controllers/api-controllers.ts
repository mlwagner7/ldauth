import type { NextFunction, Request, Response } from 'express';

import type { AppConfig } from '../config/environment';
import { CSRF_COOKIE_NAME, SESSION_COOKIE_NAME } from '../config/constants';
import type { RequestSchemas } from '../dtos/requests';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { toPublicUser } from '../models/user';
import type { CsrfRepository } from '../repositories/csrf-repository';
import { AuthenticationService } from '../services/authentication-service';
import { PasswordResetService } from '../services/password-reset-service';
import { UserAdministrationService } from '../services/user-administration-service';
import { UserService } from '../services/user-service';
import { cookieOptions } from '../middleware/security-middleware';

const genericRecoveryMessage =
  'If an account can receive email, password recovery has been started.';
const genericVerificationMessage =
  'If the account can receive a verification message, one has been sent.';

/**
 * HTTP handlers for registration, sessions, recovery, and administration.
 * Handlers validate input, call a service, and choose the response. They do not talk to Redis or Firebase.
 */
export class ApiControllers {
  /**
   * @param config Application configuration.
   * @param schemas Request schemas.
   * @param users Registration and profile service.
   * @param authentication Session service.
   * @param administration Administrator workflows.
   * @param recovery Password recovery and verification mail.
   * @param csrfTokens CSRF token store.
   */
  constructor(
    private readonly config: AppConfig,
    private readonly schemas: RequestSchemas,
    private readonly users: UserService,
    private readonly authentication: AuthenticationService,
    private readonly administration: UserAdministrationService,
    private readonly recovery: PasswordResetService,
    private readonly csrfTokens: CsrfRepository,
  ) {}

  /**
   * Issues a CSRF token for the browser.
   * The token is in the JSON body. The cookie stores only the lookup id.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  issueCsrf = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const issued = await this.csrfTokens.issue();
      response.cookie(
        CSRF_COOKIE_NAME,
        issued.id,
        cookieOptions(this.config, this.config.csrfTtlSeconds * 1000),
      );
      response.status(200).json({ csrfToken: issued.token });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Creates an internal username-and-password account.
   * HTTP 200 is intentional. The assignment requires 200 for successful registration rather than 201.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  createInternalUser = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = this.schemas.internalRegistration.parse(request.body);
      const user = await this.users.register(
        { ...body, source: 'internal' },
        { requestId: this.requestId(response) },
      );
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Creates a browser account with a real recovery email.
   * The account remains pending until an administrator approves a verified address.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  registerBrowser = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = this.schemas.browserRegistration.parse(request.body);
      const user = await this.users.register(
        {
          username: body.username,
          email: body.email,
          password: body.password,
          source: 'browser',
        },
        { requestId: this.requestId(response) },
      );
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Authenticates a username and password.
   * A browser call receives a session cookie. An internal call can ignore the cookie.
   * Bad credentials return 401. Pending and denied accounts return 403 after the password is accepted.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  login = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.schemas.login.parse(request.body);
      const result = await this.authentication.authenticate(body, {
        requestId: this.requestId(response),
      });
      response.cookie(
        SESSION_COOKIE_NAME,
        result.sessionCookie,
        cookieOptions(this.config, this.config.sessionExpirationMs),
      );
      response.status(200).json({ user: toPublicUser(result.user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Clears the browser session and revokes Firebase refresh tokens.
   * The cookie is cleared even when revocation fails. Revocation failure is still reported as 503.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  logout = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const user = response.locals.user;
      response.clearCookie(SESSION_COOKIE_NAME, cookieOptions(this.config, 0));
      if (!user) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      await this.authentication.signOut(user, { requestId: this.requestId(response) });
      response.status(200).json({ message: 'Signed out.' });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Starts password recovery and always describes the outcome generically when the request is accepted.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  forgotPassword = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = this.schemas.forgotPassword.parse(request.body);
      await this.recovery.requestPasswordReset(body.identifier, {
        requestId: this.requestId(response),
      });
      response.status(200).json({ message: genericRecoveryMessage });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Requests another verification email and returns a generic message.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  resendVerification = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const body = this.schemas.resendVerification.parse(request.body);
      await this.recovery.resendVerification(body, { requestId: this.requestId(response) });
      response.status(200).json({ message: genericVerificationMessage });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Returns the authenticated user's profile from Redis.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  currentUser = async (
    _request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const user = response.locals.user;
      if (!user) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      const current = await this.users.getOwnAccount(user, { requestId: this.requestId(response) });
      response.status(200).json({ user: toPublicUser(current) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Returns application users to an administrator.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  listUsers = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const actor = this.requireActor(response);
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
      const actor = this.requireActor(response);
      const userId = this.requireUserId(request);
      const body = this.schemas.statusChange.parse(request.body);
      const user = await this.administration.changeStatus(actor, userId, body.status, {
        requestId: this.requestId(response),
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
      const actor = this.requireActor(response);
      const userId = this.requireUserId(request);
      const body = this.schemas.roleChange.parse(request.body);
      const user = await this.administration.changeRole(actor, userId, body.role, {
        requestId: this.requestId(response),
      });
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Reads the request id assigned by middleware.
   *
   * @param response HTTP response.
   * @returns Request id, or `unknown` when middleware did not run.
   */
  private requestId(response: Response): string {
    return response.locals.requestId ?? 'unknown';
  }

  /**
   * Reads the authenticated user placed on the response by authentication middleware.
   *
   * @param response HTTP response.
   * @returns The application user.
   */
  private requireActor(response: Response) {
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
  private requireUserId(request: Request): string {
    const userId = request.params.id;
    if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) {
      throw new ApplicationError(404, ErrorCodes.notFound, 'The user was not found.');
    }

    return userId;
  }
}
