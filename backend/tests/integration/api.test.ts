import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { Express } from 'express';
import request, { type Response as SupertestResponse } from 'supertest';

import { applyAuthEmulatorPasswordPolicy } from '../../scripts/auth-emulator-password-policy';
import { createRuntime, type ApplicationRuntime } from '../../src/composition';
import { createFirebaseAuth } from '../../src/providers/firebase-identity-provider';
import { UserRepository } from '../../src/repositories/user-repository';
import { testConfig } from '../helpers/test-config';

const password = 'Correct horse battery 1!';
const origin = 'http://localhost:5173';
const internalKey = 'integration-test-internal-key';

let runtime: ApplicationRuntime;
let app: Express;
let users: UserRepository;

describe('authentication API', () => {
  beforeAll(async () => {
    const config = testConfig();
    assertSafeTarget(config.redisUrl, config.firebase.emulatorHost);
    await applyAuthEmulatorPasswordPolicy();
    runtime = await createRuntime(config);
    app = runtime.app;
    users = new UserRepository(runtime.redis, config, runtime.logger);
  });

  beforeEach(async () => {
    await users.deletePrefixedKeys();
    await clearAuthEmulator();
  });

  afterAll(async () => {
    if (!runtime) {
      return;
    }

    await users.deletePrefixedKeys();
    await clearAuthEmulator();
    await runtime.close();
  });

  it('creates and authenticates an internal user after approval', async () => {
    await provisionAdmin();
    const created = await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'ada.lovelace', password })
      .expect(200);

    expect(created.body.user).toMatchObject({
      username: 'ada.lovelace',
      role: 'user',
      status: 'pending',
      email: null,
    });

    const pendingLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'ada.lovelace', password })
      .expect(403);
    expect(pendingLogin.body.error.code).toBe('account_pending');

    const admin = await loginAdmin();
    const stored = await users.findByNormalizedUsername('ada.lovelace');
    const approved = await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/status`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ status: 'active' })
      .expect(200);
    expect(approved.body.user.status).toBe('active');

    const loggedIn = await request(app)
      .post('/api/v1/auth/login')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'Ada.Lovelace', password })
      .expect(200);
    expect(loggedIn.body.user.username).toBe('ada.lovelace');
    expect(loggedIn.body.accessToken.split('.')).toHaveLength(3);
    expect(roleClaim(loggedIn.body.accessToken)).toBe('user');
    expect(loggedIn.body.refreshToken).toBeUndefined();
  });

  it('rejects a duplicate username and concurrent registration', async () => {
    await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'grace.hopper', password })
      .expect(200);

    const duplicate = await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'Grace.Hopper', password })
      .expect(409);
    expect(duplicate.body.error.code).toBe('username_conflict');

    const attempts = await Promise.all([
      request(app)
        .post('/api/v1/users')
        .set('x-internal-service-key', internalKey)
        .send({ username: 'katherine.johnson', password }),
      request(app)
        .post('/api/v1/users')
        .set('x-internal-service-key', internalKey)
        .send({ username: 'Katherine.Johnson', password }),
    ]);
    const statuses = attempts.map((attempt) => attempt.status).sort();
    expect(statuses).toEqual([200, 409]);
  });

  it('does not store the password in Redis', async () => {
    await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'linus.torvalds', password })
      .expect(200);

    const values = await users.readAllValuesForAudit();
    expect(values.join('\n')).not.toContain(password);
  });

  it('rejects a password that misses the Firebase character rules', async () => {
    const weakPassword = 'correct horse battery';
    const response = await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'needs.mix', password: weakPassword })
      .expect(400);

    expect(JSON.stringify(response.body)).not.toContain(weakPassword);
    expect(response.body.error.code).toBe('invalid_request');
    expect(response.body.error.message).toMatch(/upper case character/);
  });

  it('returns the identity provider password error without echoing the password', async () => {
    const weakPassword = 'short';
    const response = await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'weak.password', password: weakPassword })
      .expect(400);

    expect(JSON.stringify(response.body)).not.toContain(weakPassword);
    expect(response.body.error.code).toBe('invalid_request');
    expect(response.body.error.message.toLowerCase()).toMatch(/password/);
    expect(response.body.error.message).not.toMatch(/at least 15/);
  });

  it('rejects invalid requests without echoing the password', async () => {
    const response = await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'ada.lovelace', password: 'short-secret', role: 'admin' })
      .expect(400);

    expect(JSON.stringify(response.body)).not.toContain('short-secret');
    expect(response.body.error.code).toBe('invalid_request');
  });

  it('requires the internal service key for the original registration contract', async () => {
    const response = await request(app)
      .post('/api/v1/users')
      .send({ username: 'ada.lovelace', password })
      .expect(401);
    expect(response.body.error.code).toBe('authentication_required');
  });

  it('protects browser registration with origin and CSRF checks', async () => {
    const agent = request.agent(app);
    const token = await csrf(agent);

    await agent
      .post('/api/v1/auth/register')
      .set('x-csrf-token', token)
      .send({
        username: 'barbara.liskov',
        email: 'barbara@example.com',
        password,
        confirmPassword: password,
      })
      .expect(403);

    await request(app)
      .post('/api/v1/auth/register')
      .set('origin', origin)
      .send({
        username: 'barbara.liskov',
        email: 'barbara@example.com',
        password,
        confirmPassword: password,
      })
      .expect(403);

    const registered = await agent
      .post('/api/v1/auth/register')
      .set('origin', origin)
      .set('x-csrf-token', token)
      .send({
        username: 'barbara.liskov',
        email: 'barbara@example.com',
        password,
        confirmPassword: password,
      })
      .expect(200);
    expect(registered.body.user).toMatchObject({ status: 'pending', email: 'barbara@example.com' });
  });

  it('requires verified email before approving a browser account and then allows sign-in', async () => {
    await provisionAdmin();
    const browser = request.agent(app);
    const token = await csrf(browser);
    await browser
      .post('/api/v1/auth/register')
      .set('origin', origin)
      .set('x-csrf-token', token)
      .send({
        username: 'radia.perlman',
        email: 'radia@example.com',
        password,
        confirmPassword: password,
      })
      .expect(200);

    const admin = await loginAdmin();
    const stored = await users.findByNormalizedUsername('radia.perlman');
    expect(stored).not.toBeNull();

    const blocked = await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/status`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ status: 'active' })
      .expect(409);
    expect(blocked.body.error.code).toBe('email_unverified');

    await createFirebaseAuth(runtime.config).updateUser(stored!.firebaseUid, {
      emailVerified: true,
    });
    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/status`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ status: 'active' })
      .expect(200);

    const session = await loginAs('radia.perlman');
    const setCookie = session.loginResponse.headers['set-cookie'];
    const cookie = Array.isArray(setCookie) ? setCookie.join(';') : (setCookie ?? '');
    expect(cookie).toContain('ldauth_refresh');
    expect(cookie.toLowerCase()).toContain('httponly');
    expect(cookie.toLowerCase()).toContain('samesite=lax');
    expect(cookie.toLowerCase()).not.toContain('domain=');
    expect(roleClaim(session.accessToken)).toBe('user');

    const profile = await session.agent
      .get('/api/v1/users/me')
      .set('authorization', bearer(session.accessToken))
      .expect(200);
    expect(profile.body.user.username).toBe('radia.perlman');

    // Firebase treats the sign-in time and the revocation time as whole seconds.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await session.agent
      .post('/api/v1/auth/logout')
      .set('origin', origin)
      .set('authorization', bearer(session.accessToken))
      .set('x-csrf-token', session.csrfToken)
      .expect(200);
    await session.agent
      .get('/api/v1/users/me')
      .set('authorization', bearer(session.accessToken))
      .expect(401);
  });

  it('rejects a normal user and a demoted administrator from administrative routes', async () => {
    await provisionAdmin();
    await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'second.admin', password })
      .expect(200);

    const stored = await users.findByNormalizedUsername('second.admin');
    const admin = await loginAdmin();
    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/status`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ status: 'active' })
      .expect(200);
    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/role`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ role: 'admin' })
      .expect(200);

    const promoted = await loginAs('second.admin');
    await promoted.agent
      .get('/api/v1/admin/users')
      .set('authorization', bearer(promoted.accessToken))
      .expect(200);

    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/role`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ role: 'user' })
      .expect(200);
    await promoted.agent
      .get('/api/v1/admin/users')
      .set('authorization', bearer(promoted.accessToken))
      .expect(403);
    await promoted.agent
      .get('/api/v1/users/me')
      .set('authorization', bearer(promoted.accessToken))
      .expect(200);

    const root = await users.findByNormalizedUsername('root.admin');
    const demotion = await admin.agent
      .patch(`/api/v1/admin/users/${root?.id}/role`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ role: 'user' })
      .expect(409);
    expect(demotion.body.error.code).toBe('last_administrator');
  });

  it('returns a generic password-recovery response', async () => {
    const agent = request.agent(app);
    const token = await csrf(agent);
    const response = await agent
      .post('/api/v1/auth/forgot-password')
      .set('origin', origin)
      .set('x-csrf-token', token)
      .send({ identifier: 'nobody.here' })
      .expect(200);
    expect(response.body.message).toMatch(/If an account can receive email/);
  });

  it('validates a role claim and reports when Redis has a newer role', async () => {
    await provisionAdmin();
    await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'grace.hopper', password })
      .expect(200);

    const stored = await users.findByNormalizedUsername('grace.hopper');
    const admin = await loginAdmin();
    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/status`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ status: 'active' })
      .expect(200);

    const session = await loginAs('grace.hopper');
    const current = await request(app)
      .post('/api/v1/auth/validate')
      .set('authorization', bearer(session.accessToken))
      .expect(200);
    expect(current.body).toEqual({ valid: true, role: 'user', roleChanged: false });

    await admin.agent
      .patch(`/api/v1/admin/users/${stored?.id}/role`)
      .set('origin', origin)
      .set('authorization', bearer(admin.accessToken))
      .set('x-csrf-token', admin.csrfToken)
      .send({ role: 'admin' })
      .expect(200);

    const stale = await request(app)
      .post('/api/v1/auth/validate')
      .set('authorization', bearer(session.accessToken))
      .expect(200);
    expect(stale.body).toEqual({ valid: true, role: 'admin', roleChanged: true });
    await session.agent
      .get('/api/v1/admin/users')
      .set('authorization', bearer(session.accessToken))
      .expect(200);

    const refreshed = await session.agent
      .post('/api/v1/auth/refresh')
      .set('origin', origin)
      .set('x-csrf-token', session.csrfToken)
      .expect(200);
    expect(roleClaim(refreshed.body.accessToken)).toBe('admin');
    const updated = await request(app)
      .post('/api/v1/auth/validate')
      .set('authorization', bearer(refreshed.body.accessToken))
      .expect(200);
    expect(updated.body).toEqual({ valid: true, role: 'admin', roleChanged: false });

    const rejected = await request(app)
      .post('/api/v1/auth/validate')
      .set('authorization', 'Bearer not-a-token')
      .expect(200);
    expect(rejected.body).toEqual({ valid: false });
  });

  it('rate limits repeated authentication attempts', async () => {
    const limitedConfig = testConfig({
      REDIS_KEY_PREFIX: `ldauthrate${process.pid}`,
      RATE_LIMIT_LOGIN_MAX: '2',
      RATE_LIMIT_LOGIN_WINDOW_SECONDS: '60',
    });
    const limited = await createRuntime(limitedConfig);
    const limitedUsers = new UserRepository(limited.redis, limitedConfig, limited.logger);

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await request(limited.app)
          .post('/api/v1/auth/login')
          .set('x-internal-service-key', internalKey)
          .send({ username: 'ada.lovelace', password })
          .expect(401);
      }

      const blocked = await request(limited.app)
        .post('/api/v1/auth/login')
        .set('x-internal-service-key', internalKey)
        .send({ username: 'ada.lovelace', password })
        .expect(429);
      expect(blocked.headers['retry-after']).toBeDefined();
    } finally {
      await limitedUsers.deletePrefixedKeys();
      await limited.close();
    }
  });

  it('rejects an unsupported content type and an oversized body', async () => {
    await request(app)
      .post('/api/v1/auth/login')
      .set('content-type', 'text/plain')
      .set('x-internal-service-key', internalKey)
      .send('username=ada')
      .expect(415);

    await request(app)
      .post('/api/v1/users')
      .set('x-internal-service-key', internalKey)
      .send({ username: 'ada.lovelace', password, padding: 'x'.repeat(20_000) })
      .expect(413);
  });

  it('reports liveness and readiness and hides documentation when it is disabled', async () => {
    const health = await request(app).get('/health').expect(200);
    expect(health.body).toEqual({ live: true, ready: true });
    await request(app).get('/docs/').expect(404);
  });
});

/**
 * Stops a test from running when Redis or Firebase is not a local target.
 *
 * @param redisUrl Configured Redis URL.
 * @param emulatorHost Configured Auth emulator host.
 */
function assertSafeTarget(redisUrl: string, emulatorHost: string | undefined): void {
  const hostname = new URL(redisUrl).hostname;
  if (!['localhost', '127.0.0.1', '::1', 'redis'].includes(hostname)) {
    throw new Error(`Refusing to run integration tests against Redis host ${hostname}.`);
  }

  if (
    !emulatorHost ||
    (!emulatorHost.startsWith('127.0.0.1') && !emulatorHost.startsWith('localhost'))
  ) {
    throw new Error('Refusing to run integration tests without a local Firebase Auth emulator.');
  }
}

/**
 * Reads a CSRF token and keeps the cookie on the supplied agent.
 *
 * @param agent Supertest agent.
 * @returns CSRF token.
 */
async function csrf(agent: ReturnType<typeof request.agent>): Promise<string> {
  const response = await agent.get('/api/v1/auth/csrf').expect(200);
  return response.body.csrfToken as string;
}

/**
 * Creates the first active administrator through the same service the CLI uses.
 */
async function provisionAdmin(): Promise<void> {
  await runtime.administration.provisionInitialAdministrator({
    username: 'root.admin',
    email: 'root@example.com',
    password,
  });
}

type BrowserSession = {
  agent: ReturnType<typeof request.agent>;
  csrfToken: string;
  accessToken: string;
  loginResponse: SupertestResponse;
};

/**
 * Formats a bearer header value.
 *
 * @param accessToken Firebase ID token.
 * @returns Authorization header value.
 */
function bearer(accessToken: string): string {
  return `Bearer ${accessToken}`;
}

/**
 * Reads the role custom claim from an ID token payload without trusting it.
 * Tests use this to show what the token carries. The API still verifies the signature.
 *
 * @param accessToken Firebase ID token.
 * @returns Role claim, or undefined when the payload has none.
 */
function roleClaim(accessToken: string): string | undefined {
  const segment = accessToken.split('.')[1] ?? '';
  const payload = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8')) as {
    role?: string;
  };
  return payload.role;
}

/**
 * Signs in through the browser contract and keeps the refresh cookie on the agent.
 *
 * @param username Account username.
 * @returns Agent, CSRF token, and ID token.
 */
async function loginAs(username: string): Promise<BrowserSession> {
  const agent = request.agent(app);
  const csrfToken = await csrf(agent);
  const loginResponse = await agent
    .post('/api/v1/auth/login')
    .set('origin', origin)
    .set('x-csrf-token', csrfToken)
    .send({ username, password })
    .expect(200);
  return {
    agent,
    csrfToken,
    accessToken: loginResponse.body.accessToken as string,
    loginResponse,
  };
}

/**
 * Signs in the provisioned administrator.
 *
 * @returns Browser session for the administrator.
 */
async function loginAdmin(): Promise<BrowserSession> {
  return loginAs('root.admin');
}

/**
 * Deletes Auth emulator accounts so tests do not accumulate identities.
 */
async function clearAuthEmulator(): Promise<void> {
  const response = await fetch('http://127.0.0.1:9099/emulator/v1/projects/ldauth-local/accounts', {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(`Firebase Auth emulator reset failed with status ${response.status}.`);
  }
}
