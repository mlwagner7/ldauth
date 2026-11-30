import { loadConfig, type AppConfig } from '../../src/config/environment';

/**
 * Builds configuration for tests.
 * Values point at local infrastructure only. Callers can override individual settings.
 *
 * @param overrides Environment values that replace the safe defaults.
 * @returns Validated test configuration.
 */
export function testConfig(overrides: NodeJS.ProcessEnv = {}): AppConfig {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '3000',
    LOG_LEVEL: 'silent',
    TRUST_PROXY: 'false',
    FIREBASE_PROJECT_ID: 'ldauth-local',
    FIREBASE_API_KEY: 'local-emulator-key',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    REDIS_URL: 'redis://127.0.0.1:6379',
    REDIS_KEY_PREFIX: `ldauthtest${process.pid}`,
    INTERNAL_SERVICE_API_KEY: 'integration-test-internal-key',
    COOKIE_SECURE: 'false',
    COOKIE_SAMESITE: 'lax',
    CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
    SWAGGER_ENABLED: 'false',
    ...overrides,
  });
}
