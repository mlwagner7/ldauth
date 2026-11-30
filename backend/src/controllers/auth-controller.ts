import { CSRF_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../config/constants';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { cookieOptions, readBearerToken } from '../middleware/security-middleware';
import { toPublicUser } from '../models/user';
import { requestId } from './http';

import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from '../config/environment';
import type { RequestSchemas } from '../dtos/requests';
import type { CsrfRepository } from '../repositories/csrf-repository';
import type { AuthenticationService } from '../services/authentication-service';
import type { PasswordResetService } from '../services/password-reset-service';
import type { UserService } from '../services/user-service';

const genericRecoveryMessage =
  'If an account can receive email, password recovery has been started.';
const genericVerificationMessage =
  'If the account can receive a verification message, one has been sent.';

/**
 * Browser and session HTTP handlers.
 * Handlers validate input, call a service, and choose the response.
 */
export class AuthController {
  /**
   * @param config Application configuration.
   * @param schemas Request schemas.
   * @param users Registration service.
   * @param authentication Session service.
   * @param recovery Password recovery and verification mail.
   * @param csrfTokens CSRF token store.
   */
  constructor(
    private readonly config: AppConfig,
    private readonly schemas: RequestSchemas,
    private readonly users: UserService,
    private readonly authentication: AuthenticationService,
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
   * Creates a browser account with a real recovery email.
   * The account remains pending until an administrator approves a verified address.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  register = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const body = this.schemas.browserRegistration.parse(request.body);
      const user = await this.users.register(
        {
          username: body.username,
          email: body.email,
          password: body.password,
          source: 'browser',
        },
        { requestId: requestId(response) },
      );
      response.status(200).json({ user: toPublicUser(user) });
    } catch (error) {
      next(error);
    }
  };

  /**
  /**
   * Authenticates a username and password.
   * The response carries the ID token. The refresh token is set as an HTTP-only cookie.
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
        requestId: requestId(response),
      });
      this.setRefreshCookie(response, result.refreshToken);
      response.status(200).json({
        user: toPublicUser(result.user),
        accessToken: result.accessToken,
        expiresIn: result.expiresInSeconds,
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Mints a new ID token from the refresh cookie.
   * The cookie is replaced when Firebase rotates the refresh token.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  refresh = async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const refreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
      if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      const result = await this.authentication.refresh(refreshToken, {
        requestId: requestId(response),
      });
      this.setRefreshCookie(response, result.refreshToken);
      response.status(200).json({
        user: toPublicUser(result.user),
        accessToken: result.accessToken,
        expiresIn: result.expiresInSeconds,
      });
    } catch (error) {
      if (
        error instanceof ApplicationError &&
        (error.statusCode === 401 || error.statusCode === 403)
      ) {
        response.clearCookie(REFRESH_COOKIE_NAME, cookieOptions(this.config, 0));
      }

      next(error);
    }
  };

  /**
   * Checks an ID token for a third-party caller.
   * The body says whether the token is currently usable and whether its role claim is behind Redis.
   * This route illustrates that check. No other application calls it yet.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  validateToken = async (
    request: Request,
    response: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const accessToken = readBearerToken(request);
      if (!accessToken) {
        response.status(200).json({ valid: false });
        return;
      }

      const result = await this.authentication.validateAccessToken(accessToken);
      response.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  /**
   * Clears the refresh cookie and revokes Firebase refresh tokens.
   * The cookie is cleared even when revocation fails. Revocation failure is still reported as 503.
   *
   * @param request HTTP request.
   * @param response HTTP response.
   * @param next Error continuation.
   */
  logout = async (_request: Request, response: Response, next: NextFunction): Promise<void> => {
    try {
      const user = response.locals.user;
      response.clearCookie(REFRESH_COOKIE_NAME, cookieOptions(this.config, 0));
      if (!user) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      await this.authentication.signOut(user, { requestId: requestId(response) });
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
        requestId: requestId(response),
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
      await this.recovery.resendVerification(body, { requestId: requestId(response) });
      response.status(200).json({ message: genericVerificationMessage });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Stores the refresh token in a host-only HTTP-only cookie.
   *
   * @param response HTTP response.
   * @param refreshToken Firebase refresh token. It is not written to the JSON body.
   */
  private setRefreshCookie(response: Response, refreshToken: string): void {
    response.cookie(
      REFRESH_COOKIE_NAME,
      refreshToken,
      cookieOptions(this.config, this.config.sessionExpirationMs),
    );
  }
}
