import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';

import type { AppConfig } from './config/environment';
import { JSON_BODY_LIMIT } from './config/constants';
import { errorMiddleware } from './middleware/error-middleware';
import {
  jsonContentTypeMiddleware,
  noStoreMiddleware,
  requestIdMiddleware,
  requestLogMiddleware,
} from './middleware/security-middleware';
import { registerRoutes, type RouteDependencies } from './routes/register-routes';

export type AppDependencies = RouteDependencies;

/**
 * Builds the Express application without listening.
 * Tests use this factory so they do not bind a port.
 *
 * @param dependencies Connected services and configuration.
 * @returns Configured Express application.
 */
export function createApp(dependencies: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', dependencies.config.trustProxy ? 1 : false);

  app.use(requestIdMiddleware());
  app.use(requestLogMiddleware(dependencies.logger));
  app.use(securityHeaders(dependencies.config));
  app.use(cors(corsOptions(dependencies.config)));
  app.use(noStoreMiddleware());
  app.use(jsonContentTypeMiddleware());
  app.use(express.json({ limit: JSON_BODY_LIMIT, strict: true }));
  app.use(cookieParser());
  registerRoutes(app, dependencies);
  app.use(errorMiddleware(dependencies.logger));

  return app;
}

/**
 * Selects Helmet settings that still allow the separately hosted portal to read API responses.
 * Swagger UI needs a relaxed content security policy, so that policy is disabled only when docs are enabled.
 *
 * @param config Application configuration.
 * @returns Helmet middleware.
 */
function securityHeaders(config: AppConfig) {
  return helmet({
    contentSecurityPolicy: config.swaggerEnabled
      ? false
      : {
          directives: {
            defaultSrc: ["'none'"],
            frameAncestors: ["'none'"],
          },
        },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });
}

/**
 * Allows credentialed browser calls only from the configured origins.
 * A wildcard origin is not used because the browser sends cookies.
 *
 * @param config Application configuration.
 * @returns CORS options.
 */
function corsOptions(config: AppConfig): cors.CorsOptions {
  return {
    origin(origin, callback) {
      if (!origin) {
        callback(null, false);
        return;
      }

      callback(null, config.corsAllowedOrigins.includes(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-CSRF-Token',
      'X-Request-Id',
      'X-Internal-Service-Key',
    ],
    maxAge: 600,
  };
}
