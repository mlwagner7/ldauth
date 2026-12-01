import { describe, expect, it } from 'vitest';
import { Writable } from 'node:stream';

import pino from 'pino';

import { loadConfig } from '../../src/config/environment';
import { createLoggerOptions } from '../../src/config/logger';
import { createRequestSchemas } from '../../src/dtos/requests';
import { toApplicationError } from '../../src/errors/translate-error';
import { toPublicUser, type UserRecord } from '../../src/models/user';
import {
  messageFromFirebasePasswordError,
  messageFromIdentityToolkitPasswordError,
} from '../../src/providers/firebase-identity-provider';
import { normalizeEmail } from '../../src/utilities/email';
import { safeEqual } from '../../src/utilities/secret';
import { getUsernameValidationError, normalizeUsername } from '../../src/utilities/username';
import { testConfig } from '../helpers/test-config';

describe('username policy', () => {
  it('accepts a display name and normalizes it without using the server locale', () => {
    expect(getUsernameValidationError('Ada.Lovelace')).toBeNull();
    expect(normalizeUsername('Ada.Lovelace')).toBe('ada.lovelace');
  });

  it('rejects short names, spaces, and names that do not start with a letter or number', () => {
    expect(getUsernameValidationError('ab')).not.toBeNull();
    expect(getUsernameValidationError(' ada')).not.toBeNull();
    expect(getUsernameValidationError('.ada')).not.toBeNull();
  });
});

describe('firebase password errors', () => {
  it('returns the missing Firebase password rules from the provider response', () => {
    const error = Object.assign(new Error('The password does not meet the requirements.'), {
      code: 'auth/password-does-not-meet-requirements',
      httpResponse: {
        data: {
          error: {
            message:
              'PASSWORD_DOES_NOT_MEET_REQUIREMENTS : Password must contain an upper case character',
          },
        },
      },
    });

    expect(messageFromFirebasePasswordError(error)).toBe(
      'Password must contain an upper case character',
    );
  });

  it('returns the Admin SDK password sentence', () => {
    const error = Object.assign(
      new Error('The password must be a string with at least 6 characters.'),
      { code: 'auth/invalid-password' },
    );

    expect(messageFromFirebasePasswordError(error)).toBe(
      'The password must be a string with at least 6 characters.',
    );
  });

  it('returns the Identity Toolkit password sentence without the error code', () => {
    expect(
      messageFromIdentityToolkitPasswordError(
        'WEAK_PASSWORD : Password should be at least 6 characters',
      ),
    ).toBe('Password should be at least 6 characters');
  });

  it('does not treat a wrong password as a complexity failure', () => {
    expect(messageFromIdentityToolkitPasswordError('INVALID_PASSWORD')).toBeNull();
    expect(
      messageFromFirebasePasswordError(
        Object.assign(new Error('nope'), { code: 'auth/user-not-found' }),
      ),
    ).toBeNull();
  });
});

describe('email normalization', () => {
  it('trims and lowercases an address without rewriting the local part', () => {
    expect(normalizeEmail('  Ada.Lovelace@Example.com ')).toBe('ada.lovelace@example.com');
  });
});

describe('configuration', () => {
  it('loads a local test configuration', () => {
    const config = testConfig();
    expect(config.firebase.emulatorHost).toBe('127.0.0.1:9099');
    expect(config.cookie.secure).toBe(false);
  });

  it('rejects an Auth emulator that is not local', () => {
    expect(() =>
      loadConfig({
        ...productionEnvironment(),
        NODE_ENV: 'development',
        FIREBASE_AUTH_EMULATOR_HOST: 'firebase.example.com:9099',
        COOKIE_SECURE: 'false',
        CORS_ALLOWED_ORIGINS: 'http://localhost:5173',
      }),
    ).toThrow(/local/);
  });

  it('rejects the Firebase emulator in production', () => {
    expect(() =>
      loadConfig({
        ...productionEnvironment(),
        FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      }),
    ).toThrow(/EMULATOR/);
  });

  it('rejects insecure cookies in production', () => {
    expect(() => loadConfig({ ...productionEnvironment(), COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );
  });

  it('rejects a short internal service key in production', () => {
    expect(() =>
      loadConfig({
        ...productionEnvironment(),
        INTERNAL_SERVICE_API_KEY: 'short-but-twenty-chars',
      }),
    ).toThrow(/32/);
  });
});

describe('public user mapping', () => {
  it('hides a synthetic email address', () => {
    const user = sampleUser({ emailKind: 'synthetic', email: 'ada@internal.ldauth.invalid' });
    expect(toPublicUser(user).email).toBeNull();
    expect(toPublicUser(user).recoveryAvailable).toBe(false);
  });
});

describe('request schemas', () => {
  const schemas = createRequestSchemas();

  it('rejects a role submitted during registration', () => {
    const result = schemas.browserRegistration.safeParse({
      username: 'ada.lovelace',
      email: 'ada@example.com',
      password: 'correct horse battery',
      confirmPassword: 'correct horse battery',
      role: 'admin',
    });

    expect(result.success).toBe(false);
  });

  it('does not copy a rejected password into the error response', () => {
    const password = 'too-short';
    const parsed = schemas.login.safeParse({ username: 'ada', password, role: 'admin' });
    expect(parsed.success).toBe(false);
    if (parsed.success) {
      return;
    }

    const error = toApplicationError(parsed.error);
    expect(JSON.stringify(error.details)).not.toContain(password);
  });
});

describe('logging redaction', () => {
  it('removes passwords and session cookies from log output', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString());
        callback();
      },
    });
    const logger = pino(createLoggerOptions('info'), stream);
    logger.info(
      {
        password: 'correct horse battery',
        accessToken: 'secret-token',
        sessionCookie: 'secret-cookie',
      },
      'event',
    );

    const output = lines.join('');
    expect(output).toContain('[Redacted]');
    expect(output).not.toContain('correct horse battery');
    expect(output).not.toContain('secret-cookie');
    expect(output).not.toContain('secret-token');
  });
});

describe('secret comparison', () => {
  it('matches equal values and rejects different lengths', () => {
    expect(safeEqual('integration-test-internal-key', 'integration-test-internal-key')).toBe(true);
    expect(safeEqual('short', 'integration-test-internal-key')).toBe(false);
  });
});

/**
 * Minimum production environment used to prove insecure defaults do not pass.
 *
 * @returns Environment map.
 */
function productionEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    FIREBASE_PROJECT_ID: 'ldauth-prod',
    FIREBASE_API_KEY: 'production-api-key',
    FIREBASE_CLIENT_EMAIL: 'firebase@example.com',
    FIREBASE_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----\\n',
    REDIS_URL: 'rediss://redis.example:6380',
    INTERNAL_SERVICE_API_KEY: 'production-internal-service-key-32',
    CORS_ALLOWED_ORIGINS: 'https://ldauthui.mattwagner.ca',
    COOKIE_SECURE: 'true',
  };
}

/**
 * Builds a user record for mapper tests.
 *
 * @param overrides Fields that differ from the sample.
 * @returns User record.
 */
function sampleUser(overrides: Partial<UserRecord>): UserRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    firebaseUid: 'firebase-1',
    username: 'Ada.Lovelace',
    normalizedUsername: 'ada.lovelace',
    email: 'ada@example.com',
    emailKind: 'real',
    role: 'user',
    status: 'pending',
    emailVerified: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}
