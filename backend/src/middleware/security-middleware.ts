import { randomUUID } from 'node:crypto';

import type { CookieOptions, NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

import type { AppConfig } from '../config/environment';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  INTERNAL_SERVICE_HEADER_NAME,
} from '../config/constants';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import type { CsrfRepository } from '../repositories/csrf-repository';
import type { RateLimitRepository } from '../repositories/rate-limit-repository';
import { AuthenticationService } from '../services/authentication-service';
import { AuthorizationService } from '../services/authorization-service';
import { safeEqual } from '../utilities/secret';
import { clientAddress, rateLimitSubject } from '../utilities/client-address';

/**
 * Cookie attributes for the refresh and CSRF cookies.
 * Domain is omitted so the cookie is host-only and is not sent to other mattwagner.ca hosts.
 *
 * @param config Application configuration.
 * @param maxAgeMs Cookie lifetime in milliseconds.
 * @returns Express cookie options.
 */
export function cookieOptions(config: AppConfig, maxAgeMs: number): CookieOptions {
  return {
    httpOnly: true,
    secure: config.cookie.secure,
    sameSite: config.cookie.sameSite,
    path: '/',
    maxAge: maxAgeMs,
  };
}

/**
 * Assigns a request id and returns it on the response.
 * An inbound id is accepted only when it is a short token. Anything else is replaced.
 *
 * @returns Express middleware.
 */
export function requestIdMiddleware(): (req: Request, res: Response, next: NextFunction) => void {
  return (request, response, next) => {
    const incoming = request.get('x-request-id');
    const requestId = incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    response.locals.requestId = requestId;
    response.setHeader('x-request-id', requestId);
    next();
  };
}

/**
 * Writes one completion log for each request.
 * The body, cookies, and authorization headers are not included.
 *
 * @param logger Structured logger.
 * @returns Express middleware.
 */
export function requestLogMiddleware(
  logger: Logger,
): (req: Request, res: Response, next: NextFunction) => void {
  return (request, response, next) => {
    const started = Date.now();
    response.on('finish', () => {
      logger.info(
        {
          event: 'request_completed',
          requestId: response.locals.requestId,
          method: request.method,
          path: request.path,
          statusCode: response.statusCode,
          durationMs: Date.now() - started,
        },
        'request completed',
      );
    });
    next();
  };
}

/**
 * Marks API responses as uncacheable.
 *
 * @returns Express middleware.
 */
export function noStoreMiddleware(): (req: Request, res: Response, next: NextFunction) => void {
  return (_request, response, next) => {
    response.setHeader('cache-control', 'no-store');
    next();
  };
}

/**
 * Rejects state-changing requests that are not JSON.
 * A POST with no body, such as sign-out, may omit the content type.
 *
 * @returns Express middleware.
 */
export function jsonContentTypeMiddleware(): (
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (request, _response, next) => {
    if (request.method !== 'POST' && request.method !== 'PATCH' && request.method !== 'PUT') {
      next();
      return;
    }

    const contentType = request.get('content-type');
    const length = Number(request.get('content-length') ?? '0');

    if (!contentType) {
      if (Number.isFinite(length) && length > 0) {
        next(
          new ApplicationError(
            415,
            ErrorCodes.unsupportedMediaType,
            'The request content type must be application/json.',
          ),
        );
        return;
      }

      next();
      return;
    }

    if (!contentType.toLowerCase().startsWith('application/json')) {
      next(
        new ApplicationError(
          415,
          ErrorCodes.unsupportedMediaType,
          'The request content type must be application/json.',
        ),
      );
      return;
    }

    next();
  };
}

/**
 * Requires the internal service key and rejects the request when it is missing or wrong.
 * The comparison does not reveal which failure occurred.
 *
 * @param config Application configuration.
 * @param logger Structured logger.
 * @returns Express middleware.
 */
export function requireInternalService(
  config: AppConfig,
  logger: Logger,
): (req: Request, res: Response, next: NextFunction) => void {
  return (request, response, next) => {
    const presented = request.get(INTERNAL_SERVICE_HEADER_NAME) ?? '';
    if (!presented || !safeEqual(presented, config.internalServiceApiKey)) {
      logger.info(
        { event: 'internal_authentication_failed', requestId: response.locals.requestId },
        'internal service authentication failed',
      );
      next(
        new ApplicationError(401, ErrorCodes.authenticationRequired, 'Authentication is required.'),
      );
      return;
    }

    response.locals.internalService = true;
    next();
  };
}

/**
 * Accepts a valid internal service key without requiring it.
 * A present but incorrect key is rejected so a browser cannot disable CSRF by sending a guess.
 *
 * @param config Application configuration.
 * @returns Express middleware.
 */
export function optionalInternalService(
  config: AppConfig,
): (req: Request, res: Response, next: NextFunction) => void {
  return (request, response, next) => {
    const presented = request.get(INTERNAL_SERVICE_HEADER_NAME);
    if (!presented) {
      next();
      return;
    }

    if (!safeEqual(presented, config.internalServiceApiKey)) {
      next(
        new ApplicationError(401, ErrorCodes.authenticationRequired, 'Authentication is required.'),
      );
      return;
    }

    response.locals.internalService = true;
    next();
  };
}

/**
 * Requires an allowed Origin and a matching CSRF token for browser state changes.
 * Internal service calls skip both checks because they do not use the browser cookie.
 *
 * @param config Application configuration.
 * @param csrfTokens CSRF token store.
 * @returns Express middleware.
 */
export function browserProtection(
  config: AppConfig,
  csrfTokens: CsrfRepository,
): (req: Request, res: Response, next: NextFunction) => void {
  return async (request, response, next) => {
    try {
      if (response.locals.internalService) {
        next();
        return;
      }

      const origin = request.get('origin');
      if (!origin || !config.corsAllowedOrigins.includes(origin)) {
        throw new ApplicationError(
          403,
          ErrorCodes.originRejected,
          'The request origin is not allowed.',
        );
      }

      const csrfId = request.cookies?.[CSRF_COOKIE_NAME];
      const csrfToken = request.get(CSRF_HEADER_NAME);
      if (
        typeof csrfId !== 'string' ||
        !csrfToken ||
        !(await csrfTokens.verify(csrfId, csrfToken))
      ) {
        throw new ApplicationError(
          403,
          ErrorCodes.csrfFailed,
          'The security token is missing or invalid.',
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Reads a bearer token from the Authorization header.
 *
 * @param request HTTP request.
 * @returns The token, or null when the header is missing or not a single bearer token.
 */
export function readBearerToken(request: Request): string | null {
  const header = request.get('authorization');
  if (!header) {
    return null;
  }

  const [scheme, token, extra] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token || extra !== undefined) {
    return null;
  }

  return token;
}

/**
 * Requires a verified Firebase ID token and an active Redis user.
 *
 * @param authentication Token verification service.
 * @returns Express middleware.
 */
export function requireUser(
  authentication: AuthenticationService,
): (req: Request, res: Response, next: NextFunction) => void {
  return async (request, response, next) => {
    try {
      const accessToken = readBearerToken(request);
      if (!accessToken) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      response.locals.user = await authentication.verifyAccessToken(accessToken);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Requires the current user to be an active administrator.
 * This is a backend check. The React route guard is not the security boundary.
 *
 * @param authorization Authorization rules.
 * @returns Express middleware.
 */
export function requireAdmin(
  authorization: AuthorizationService,
): (req: Request, res: Response, next: NextFunction) => void {
  return (_request, response, next) => {
    try {
      const user = response.locals.user;
      if (!user) {
        throw new ApplicationError(
          401,
          ErrorCodes.authenticationRequired,
          'Authentication is required.',
        );
      }

      authorization.assertRole(user, 'admin');
      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Applies a Redis rate limit to one or more subjects derived from the request.
 * A dependency failure is returned as 503 and is not treated as a successful request.
 *
 * @param limits Rate-limit store.
 * @param logger Structured logger.
 * @param scope Stable limit name.
 * @param maxAttempts Maximum attempts in the window.
 * @param windowSeconds Window length.
 * @param subjects Function that returns bucket subjects. It must not return secrets.
 * @returns Express middleware.
 */
export function rateLimit(input: {
  limits: RateLimitRepository;
  logger: Logger;
  scope: string;
  maxAttempts: number;
  windowSeconds: number;
  subjects: (request: Request) => string[];
}): (req: Request, res: Response, next: NextFunction) => void {
  return async (request, response, next) => {
    try {
      for (const subject of input.subjects(request)) {
        const decision = await input.limits.consume(
          `${input.scope}:${subject}`,
          input.maxAttempts,
          input.windowSeconds,
        );

        if (!decision.allowed) {
          input.logger.warn(
            { event: 'rate_limited', requestId: response.locals.requestId, scope: input.scope },
            'rate limit exceeded',
          );
          response.setHeader('retry-after', String(decision.retryAfterSeconds));
          throw new ApplicationError(
            429,
            ErrorCodes.rateLimited,
            'Too many requests. Try again later.',
          );
        }
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

/**
 * Rate-limit subjects for credential attempts: client address and hashed username.
 *
 * @param request HTTP request.
 * @returns Bucket subjects.
 */
export function credentialSubjects(request: Request): string[] {
  const subjects = [`ip:${clientAddress(request)}`];
  const username = request.body?.username;
  if (typeof username === 'string' && username.length > 0 && username.length <= 64) {
    subjects.push(`user:${rateLimitSubject(username)}`);
  }

  return subjects;
}

/**
 * Rate-limit subject for anonymous requests.
 *
 * @param request HTTP request.
 * @returns One address subject.
 */
export function addressSubject(request: Request): string[] {
  return [`ip:${clientAddress(request)}`];
}
