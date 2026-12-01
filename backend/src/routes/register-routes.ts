import { Router, type Express } from 'express';
import swaggerUi from 'swagger-ui-express';

import type { AppConfig } from '../config/environment';
import { AccountController } from '../controllers/account-controller';
import { AuthController } from '../controllers/auth-controller';
import { HealthController } from '../controllers/health-controller';
import { UserManagementController } from '../controllers/user-management-controller';
import { UsersController } from '../controllers/users-controller';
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
  auth: AuthController;
  users: UsersController;
  account: AccountController;
  userManagement: UserManagementController;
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
  const { config, logger, auth, users, account, userManagement, limits } = dependencies;
  const protectBrowser = browserProtection(config, dependencies.csrfTokens);
  const authenticated = requireUser(dependencies.authentication);
  const administrator = requireAdmin(dependencies.authorization);

  app.get('/health', dependencies.health.check);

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

  api.get('/auth/csrf', csrfLimit, auth.issueCsrf);
  api.post('/users', registerLimit, requireInternalService(config, logger), users.create);
  api.post('/auth/register', registerLimit, protectBrowser, auth.register);
  api.post('/auth/login', loginLimit, optionalInternalService(config), protectBrowser, auth.login);
  api.post(
    '/auth/refresh',
    rateLimit({
      limits,
      logger,
      scope: 'refresh',
      maxAttempts: config.rateLimit.loginMax,
      windowSeconds: config.rateLimit.loginWindowSeconds,
      subjects: addressSubject,
    }),
    protectBrowser,
    auth.refresh,
  );
  api.post(
    '/auth/validate',
    rateLimit({
      limits,
      logger,
      scope: 'validate',
      maxAttempts: config.rateLimit.loginMax,
      windowSeconds: config.rateLimit.loginWindowSeconds,
      subjects: addressSubject,
    }),
    auth.validateToken,
  );
  api.post('/auth/logout', authenticated, protectBrowser, auth.logout);
  api.post('/auth/forgot-password', recoveryLimit, protectBrowser, auth.forgotPassword);
  api.post('/auth/resend-verification', recoveryLimit, protectBrowser, auth.resendVerification);
  api.get('/users/me', authenticated, account.current);
  api.get('/admin/users', authenticated, administrator, userManagement.list);
  api.patch(
    '/admin/users/:id/status',
    authenticated,
    administrator,
    protectBrowser,
    userManagement.changeStatus,
  );
  api.patch(
    '/admin/users/:id/role',
    authenticated,
    administrator,
    protectBrowser,
    userManagement.changeRole,
  );

  app.use('/api/v1', api);

  app.use((_request, _response, next) => {
    next(new ApplicationError(404, ErrorCodes.notFound, 'The requested resource does not exist.'));
  });
}
