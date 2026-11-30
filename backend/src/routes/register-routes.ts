import { Router, type Express } from 'express';
import swaggerUi from 'swagger-ui-express';

import type { AppConfig } from '../config/environment';
import { ApiControllers } from '../controllers/api-controllers';
import { HealthController } from '../controllers/health-controller';
import { ApplicationError, ErrorCodes } from '../errors/application-error';
import { openApiDocument } from '../openapi/openapi-document';
import type { Logger } from 'pino';
import type { CsrfRepository } from '../repositories/csrf-repository';
import type { RateLimitRepository } from '../repositories/rate-limit-repository';
import { AuthenticationService } from '../services/authentication-service';
import { AuthorizationService } from '../services/authorization-service';
import {
  addressSubject,
  browserProtection,
  credentialSubjects,
  optionalInternalService,
  rateLimit,
  requireAdmin,
  requireInternalService,
  requireUser,
} from '../middleware/security-middleware';

export type RouteDependencies = {
  config: AppConfig;
  logger: Logger;
  controllers: ApiControllers;
  health: HealthController;
  authentication: AuthenticationService;
  authorization: AuthorizationService;
  csrfTokens: CsrfRepository;
  limits: RateLimitRepository;
};

/**
 * Mounts health, documentation, and versioned API routes.
 * Route handlers do not contain business rules. Middleware order is the trust boundary.
 *
 * @param app Express application.
 * @param dependencies Services and middleware collaborators.
 */
export function registerRoutes(app: Express, dependencies: RouteDependencies): void {
  const { config, logger, controllers, limits } = dependencies;
  const protectBrowser = browserProtection(config, dependencies.csrfTokens);
  const authenticated = requireUser(dependencies.authentication);
  const administrator = requireAdmin(dependencies.authorization);

  app.get('/health/live', dependencies.health.live);
  app.get('/health/ready', dependencies.health.ready);

  if (config.swaggerEnabled) {
    app.use(
      '/docs',
      swaggerUi.serve,
      swaggerUi.setup(openApiDocument, { customSiteTitle: 'ldauth API' }),
    );
  }

  const api = Router();
  const loginLimit = rateLimit({
    limits,
    logger,
    scope: 'login',
    maxAttempts: config.rateLimit.loginMax,
    windowSeconds: config.rateLimit.loginWindowSeconds,
    subjects: credentialSubjects,
  });
  const registerLimit = rateLimit({
    limits,
    logger,
    scope: 'register',
    maxAttempts: config.rateLimit.registerMax,
    windowSeconds: config.rateLimit.registerWindowSeconds,
    subjects: addressSubject,
  });
  const recoveryLimit = rateLimit({
    limits,
    logger,
    scope: 'recovery',
    maxAttempts: config.rateLimit.recoveryMax,
    windowSeconds: config.rateLimit.recoveryWindowSeconds,
    subjects: addressSubject,
  });
  const csrfLimit = rateLimit({
    limits,
    logger,
    scope: 'csrf',
    maxAttempts: config.rateLimit.csrfMax,
    windowSeconds: config.rateLimit.csrfWindowSeconds,
    subjects: addressSubject,
  });

  api.get('/auth/csrf', csrfLimit, controllers.issueCsrf);
  api.post(
    '/users',
    registerLimit,
    requireInternalService(config, logger),
    controllers.createInternalUser,
  );
  api.post('/auth/register', registerLimit, protectBrowser, controllers.registerBrowser);
  api.post(
    '/auth/login',
    loginLimit,
    optionalInternalService(config),
    protectBrowser,
    controllers.login,
  );
  api.post('/auth/logout', authenticated, protectBrowser, controllers.logout);
  api.post('/auth/forgot-password', recoveryLimit, protectBrowser, controllers.forgotPassword);
  api.post(
    '/auth/resend-verification',
    recoveryLimit,
    protectBrowser,
    controllers.resendVerification,
  );
  api.get('/users/me', authenticated, controllers.currentUser);
  api.get('/admin/users', authenticated, administrator, controllers.listUsers);
  api.patch(
    '/admin/users/:id/status',
    authenticated,
    administrator,
    protectBrowser,
    controllers.changeStatus,
  );
  api.patch(
    '/admin/users/:id/role',
    authenticated,
    administrator,
    protectBrowser,
    controllers.changeRole,
  );

  app.use('/api/v1', api);

  app.use((_request, _response, next) => {
    next(new ApplicationError(404, ErrorCodes.notFound, 'The requested resource does not exist.'));
  });
}
