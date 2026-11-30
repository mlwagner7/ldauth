import { z } from 'zod';

import {
  assertTimeLimits,
  CSRF_TTL_SECONDS,
  DEFAULT_SESSION_MS,
  DEFAULT_SYNTHETIC_EMAIL_DOMAIN,
  FIREBASE_SESSION_MAX_MS,
  FIREBASE_SESSION_MIN_MS,
  PASSWORD_MAX_LENGTH_DEFAULT,
  PASSWORD_MIN_LENGTH_FLOOR,
  REGISTRATION_RESERVATION_TTL_SECONDS,
} from './constants';

const environmentNames = ['development', 'test', 'production'] as const;
const logLevels = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
const sameSiteValues = ['lax', 'strict', 'none'] as const;

/**
 * Validated application configuration.
 * Hosted environments cannot inherit insecure development defaults.
 */
export type AppConfig = {
  environment: (typeof environmentNames)[number];
  port: number;
  logLevel: (typeof logLevels)[number];
  trustProxy: boolean;
  firebase: {
    projectId: string;
    apiKey: string;
    emulatorHost?: string;
    clientEmail?: string;
    privateKey?: string;
  };
  redisUrl: string;
  redisKeyPrefix: string;
  internalServiceApiKey: string;
  password: {
    minLength: number;
    maxLength: number;
  };
  sessionExpirationMs: number;
  cookie: {
    secure: boolean;
    sameSite: (typeof sameSiteValues)[number];
  };
  corsAllowedOrigins: string[];
  rateLimit: {
    loginMax: number;
    loginWindowSeconds: number;
    registerMax: number;
    registerWindowSeconds: number;
    recoveryMax: number;
    recoveryWindowSeconds: number;
    csrfMax: number;
    csrfWindowSeconds: number;
  };
  dependencyTimeoutMs: number;
  swaggerEnabled: boolean;
  syntheticEmailDomain: string;
  registrationReservationTtlSeconds: number;
  csrfTtlSeconds: number;
};

const booleanFromString = z.enum(['true', 'false']).transform((value) => value === 'true');

const environmentSchema = z
  .object({
    NODE_ENV: z.enum(environmentNames).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(logLevels).optional(),
    TRUST_PROXY: booleanFromString.optional(),
    FIREBASE_PROJECT_ID: z.string().min(1),
    FIREBASE_API_KEY: z.string().min(1),
    FIREBASE_AUTH_EMULATOR_HOST: z.string().min(1).optional(),
    FIREBASE_CLIENT_EMAIL: z.string().min(1).optional(),
    FIREBASE_PRIVATE_KEY: z.string().min(1).optional(),
    REDIS_URL: z.string().min(1),
    REDIS_KEY_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9:_-]{1,40}$/)
      .default('ldauth'),
    INTERNAL_SERVICE_API_KEY: z.string().min(20),
    PASSWORD_MIN_LENGTH: z.coerce.number().int().min(PASSWORD_MIN_LENGTH_FLOOR).default(15),
    PASSWORD_MAX_LENGTH: z.coerce
      .number()
      .int()
      .min(PASSWORD_MIN_LENGTH_FLOOR)
      .max(256)
      .default(PASSWORD_MAX_LENGTH_DEFAULT),
    SESSION_EXPIRATION_MS: z.coerce
      .number()
      .int()
      .min(FIREBASE_SESSION_MIN_MS)
      .max(FIREBASE_SESSION_MAX_MS)
      .default(DEFAULT_SESSION_MS),
    COOKIE_SECURE: booleanFromString.optional(),
    COOKIE_SAMESITE: z.enum(sameSiteValues).default('lax'),
    CORS_ALLOWED_ORIGINS: z.string().min(1),
    RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().positive().default(10),
    RATE_LIMIT_LOGIN_WINDOW_SECONDS: z.coerce.number().int().positive().default(900),
    RATE_LIMIT_REGISTER_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_REGISTER_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
    RATE_LIMIT_RECOVERY_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_RECOVERY_WINDOW_SECONDS: z.coerce.number().int().positive().default(3600),
    RATE_LIMIT_CSRF_MAX: z.coerce.number().int().positive().default(30),
    RATE_LIMIT_CSRF_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
    DEPENDENCY_TIMEOUT_MS: z.coerce.number().int().positive().max(30_000).default(5_000),
    SWAGGER_ENABLED: booleanFromString.optional(),
    SYNTHETIC_EMAIL_DOMAIN: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)
      .default(DEFAULT_SYNTHETIC_EMAIL_DOMAIN),
  })
  .superRefine((value, context) => {
    if (value.PASSWORD_MIN_LENGTH > value.PASSWORD_MAX_LENGTH) {
      context.addIssue({
        code: 'custom',
        path: ['PASSWORD_MIN_LENGTH'],
        message: 'PASSWORD_MIN_LENGTH cannot exceed PASSWORD_MAX_LENGTH.',
      });
    }
  });

/**
 * Reads and validates process environment values.
 * Invalid configuration throws before the server accepts traffic.
 *
 * @param env Environment map. Tests pass an explicit object so they do not read developer secrets.
 * @returns Typed configuration.
 * @throws Error when required values are missing or a hosted environment would be insecure.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = environmentSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'environment'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid application configuration. ${details}`);
  }

  const value = parsed.data;
  const production = value.NODE_ENV === 'production';
  const origins = parseOrigins(value.CORS_ALLOWED_ORIGINS, production);
  const cookieSecure = value.COOKIE_SECURE ?? production;
  const trustProxy = value.TRUST_PROXY ?? production;
  const swaggerEnabled = value.SWAGGER_ENABLED ?? !production;
  const logLevel = value.LOG_LEVEL ?? (production ? 'info' : 'debug');

  if (value.FIREBASE_AUTH_EMULATOR_HOST) {
    assertLocalEmulatorHost(value.FIREBASE_AUTH_EMULATOR_HOST);
  }

  if (production && value.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('FIREBASE_AUTH_EMULATOR_HOST cannot be set when NODE_ENV is production.');
  }

  assertTimeLimits(value.DEPENDENCY_TIMEOUT_MS);

  if (production && (!value.FIREBASE_CLIENT_EMAIL || !value.FIREBASE_PRIVATE_KEY)) {
    throw new Error('Firebase service-account credentials are required in production.');
  }

  if (production && !cookieSecure) {
    throw new Error('COOKIE_SECURE must be true in production.');
  }

  if (value.COOKIE_SAMESITE === 'none' && !cookieSecure) {
    throw new Error('COOKIE_SAMESITE=none requires COOKIE_SECURE=true.');
  }

  if (production && value.INTERNAL_SERVICE_API_KEY.length < 32) {
    throw new Error('INTERNAL_SERVICE_API_KEY must be at least 32 characters in production.');
  }

  if (
    !value.FIREBASE_AUTH_EMULATOR_HOST &&
    (!value.FIREBASE_CLIENT_EMAIL || !value.FIREBASE_PRIVATE_KEY)
  ) {
    throw new Error(
      'Set FIREBASE_AUTH_EMULATOR_HOST for local development, or provide Firebase service-account credentials.',
    );
  }

  return {
    environment: value.NODE_ENV,
    port: value.PORT,
    logLevel,
    trustProxy,
    firebase: {
      projectId: value.FIREBASE_PROJECT_ID,
      apiKey: value.FIREBASE_API_KEY,
      ...(value.FIREBASE_AUTH_EMULATOR_HOST
        ? { emulatorHost: value.FIREBASE_AUTH_EMULATOR_HOST }
        : {}),
      ...(value.FIREBASE_CLIENT_EMAIL ? { clientEmail: value.FIREBASE_CLIENT_EMAIL } : {}),
      ...(value.FIREBASE_PRIVATE_KEY
        ? { privateKey: value.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n') }
        : {}),
    },
    redisUrl: value.REDIS_URL,
    redisKeyPrefix: value.REDIS_KEY_PREFIX,
    internalServiceApiKey: value.INTERNAL_SERVICE_API_KEY,
    password: {
      minLength: value.PASSWORD_MIN_LENGTH,
      maxLength: value.PASSWORD_MAX_LENGTH,
    },
    sessionExpirationMs: value.SESSION_EXPIRATION_MS,
    cookie: {
      secure: cookieSecure,
      sameSite: value.COOKIE_SAMESITE,
    },
    corsAllowedOrigins: origins,
    rateLimit: {
      loginMax: value.RATE_LIMIT_LOGIN_MAX,
      loginWindowSeconds: value.RATE_LIMIT_LOGIN_WINDOW_SECONDS,
      registerMax: value.RATE_LIMIT_REGISTER_MAX,
      registerWindowSeconds: value.RATE_LIMIT_REGISTER_WINDOW_SECONDS,
      recoveryMax: value.RATE_LIMIT_RECOVERY_MAX,
      recoveryWindowSeconds: value.RATE_LIMIT_RECOVERY_WINDOW_SECONDS,
      csrfMax: value.RATE_LIMIT_CSRF_MAX,
      csrfWindowSeconds: value.RATE_LIMIT_CSRF_WINDOW_SECONDS,
    },
    dependencyTimeoutMs: value.DEPENDENCY_TIMEOUT_MS,
    swaggerEnabled,
    syntheticEmailDomain: value.SYNTHETIC_EMAIL_DOMAIN,
    registrationReservationTtlSeconds: REGISTRATION_RESERVATION_TTL_SECONDS,
    csrfTtlSeconds: CSRF_TTL_SECONDS,
  };
}

/**
 * Splits the comma-separated origin allowlist and rejects values that are not bare origins.
 *
 * @param raw Configured origin list.
 * @param production When true, every origin must use HTTPS.
 * @returns Normalized origins without paths or trailing slashes.
 */
const localEmulatorHosts = new Set(['localhost', '127.0.0.1', '::1', 'host.docker.internal']);

/**
 * Rejects an Auth emulator host that is not on this machine or the local Docker host.
 * The emulator is a development stand-in and must not be pointed at another network.
 *
 * @param host Host and port from FIREBASE_AUTH_EMULATOR_HOST.
 */
export function assertLocalEmulatorHost(host: string): void {
  const hostname = emulatorHostname(host);
  if (!localEmulatorHosts.has(hostname)) {
    throw new Error(
      'FIREBASE_AUTH_EMULATOR_HOST must be localhost, 127.0.0.1, or host.docker.internal.',
    );
  }
}

/**
 * Reads the hostname from an emulator host value.
 *
 * @param host Host, with an optional port.
 * @returns Hostname without the port.
 */
function emulatorHostname(host: string): string {
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    return end > 1 ? host.slice(1, end) : host;
  }

  const colon = host.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(host.slice(colon + 1))) {
    return host.slice(0, colon);
  }

  return host;
}

function parseOrigins(raw: string, production: boolean): string[] {
  const origins = raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  if (origins.length === 0) {
    throw new Error('CORS_ALLOWED_ORIGINS must contain at least one origin.');
  }

  return origins.map((origin) => {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`CORS origin "${origin}" is not a valid URL.`);
    }

    if (parsed.origin !== origin.replace(/\/$/, '') && parsed.origin !== origin) {
      throw new Error(`CORS origin "${origin}" must not include a path, query, or fragment.`);
    }

    if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error(`CORS origin "${origin}" must not include a path, query, or fragment.`);
    }

    if (production && parsed.protocol !== 'https:') {
      throw new Error(`Production CORS origin "${origin}" must use HTTPS.`);
    }

    return parsed.origin;
  });
}
