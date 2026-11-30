import { pino } from 'pino';

import type { Logger, LoggerOptions } from 'pino';
import type { AppConfig } from './environment';

/**
 * Field paths removed from every log record before it is written.
 * Add a path here when a new sensitive value is introduced.
 */
export const logRedactPaths = [
  'password',
  '*.password',
  'confirmPassword',
  '*.confirmPassword',
  'idToken',
  '*.idToken',
  'accessToken',
  '*.accessToken',
  'refreshToken',
  '*.refreshToken',
  'sessionCookie',
  '*.sessionCookie',
  'privateKey',
  '*.privateKey',
  'private_key',
  '*.private_key',
  'internalServiceApiKey',
  '*.internalServiceApiKey',
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-internal-service-key"]',
  'req.headers["x-csrf-token"]',
  'headers.authorization',
  'headers.cookie',
  'headers["x-internal-service-key"]',
  'headers["x-csrf-token"]',
];

/**
 * Shared Pino options so tests exercise the same redaction rules as the running service.
 *
 * @param level Configured log level.
 * @returns Pino constructor options.
 */
export function createLoggerOptions(level: AppConfig['logLevel']): LoggerOptions {
  return {
    level,
    redact: {
      paths: logRedactPaths,
      censor: '[Redacted]',
    },
  };
}

/**
 * Creates the process logger.
 *
 * @param config Validated application configuration.
 * @returns A Pino logger with sensitive fields redacted.
 */
export function createLogger(config: AppConfig): Logger {
  return pino(createLoggerOptions(config.logLevel));
}
