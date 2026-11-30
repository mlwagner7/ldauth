import type { Logger } from 'pino';

import { createApp, type AppDependencies } from './app';
import { loadConfig, type AppConfig } from './config/environment';
import { createLogger } from './config/logger';
import { AccountController } from './controllers/account-controller';
import { AuthController } from './controllers/auth-controller';
import { HealthController } from './controllers/health-controller';
import { UserManagementController } from './controllers/user-management-controller';
import { UsersController } from './controllers/users-controller';
import { createRequestSchemas } from './dtos/requests';
import {
  createFirebaseAuth,
  FirebaseIdentityProvider,
} from './providers/firebase-identity-provider';
import { CsrfRepository } from './repositories/csrf-repository';
import { RateLimitRepository } from './repositories/rate-limit-repository';
import { createRedisClient, type AppRedisClient } from './repositories/redis-client';
import { UserRepository } from './repositories/user-repository';
import { AuthenticationService } from './services/authentication-service';
import { AuthorizationService } from './services/authorization-service';
import { PasswordResetService } from './services/password-reset-service';
import { UserAdministrationService } from './services/user-administration-service';
import { UserService } from './services/user-service';

export type ApplicationRuntime = {
  config: AppConfig;
  logger: Logger;
  redis: AppRedisClient;
  app: ReturnType<typeof createApp>;
  administration: UserAdministrationService;
  close: () => Promise<void>;
};

/**
 * Connects Redis and Firebase and builds the object graph.
 * This is the composition root. There is no dependency-injection container.
 *
 * @param config Validated configuration. Tests pass an explicit object.
 * @param logger Optional logger. Tests can pass a silent logger.
 * @returns A connected application runtime.
 */
export async function createRuntime(
  config: AppConfig = loadConfig(),
  logger: Logger = createLogger(config),
): Promise<ApplicationRuntime> {
  const redis = createRedisClient(config);
  redis.on('error', (error: Error) => {
    logger.error({ event: 'redis_client_error', causeName: error.name }, 'redis client error');
  });
  await redis.connect();

  const dependencies = createDependencies(config, logger, redis);

  return {
    config,
    logger,
    redis,
    app: createApp(dependencies),
    administration: dependencies.administration,
    close: async () => {
      if (redis.isOpen) {
        await redis.quit();
      }
    },
  };
}

/**
 * Wires services for an already connected Redis client.
 * Tests use this when they need the administration service without listening.
 *
 * @param config Validated configuration.
 * @param logger Structured logger.
 * @param redis Connected Redis client.
 * @returns Route dependencies, including the administration service.
 */
export function createDependencies(
  config: AppConfig,
  logger: Logger,
  redis: AppRedisClient,
): AppDependencies & { administration: UserAdministrationService } {
  const firebase = new FirebaseIdentityProvider(createFirebaseAuth(config), config, logger);
  const users = new UserRepository(redis, config, logger);
  const limits = new RateLimitRepository(redis, config, logger);
  const csrfTokens = new CsrfRepository(redis, config, logger);
  const authorization = new AuthorizationService();
  const userService = new UserService(users, firebase, config, logger);
  const authentication = new AuthenticationService(users, firebase, authorization, config, logger);
  const administration = new UserAdministrationService(
    users,
    firebase,
    authorization,
    config,
    logger,
  );
  const recovery = new PasswordResetService(users, firebase, logger);
  const schemas = createRequestSchemas(config.password);
  const auth = new AuthController(
    config,
    schemas,
    userService,
    authentication,
    recovery,
    csrfTokens,
  );
  const usersController = new UsersController(schemas, userService);
  const account = new AccountController(userService);
  const userManagement = new UserManagementController(schemas, administration);
  const health = new HealthController(redis, config.dependencyTimeoutMs, logger);

  return {
    config,
    logger,
    auth,
    users: usersController,
    account,
    userManagement,
    health,
    authentication,
    authorization,
    csrfTokens,
    limits,
    administration,
  };
}
