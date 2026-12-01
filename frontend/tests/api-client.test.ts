import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClient, ApiError, apiBaseUrl } from '../src/services/apiClient';
import { sampleUser } from './fixtures';

/**
 * Builds a JSON response the API client can read.
 *
 * @param status HTTP status.
 * @param body Response payload.
 * @returns Fetch response.
 */
function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Records fetch calls and answers them from the test.
 *
 * @param handler Response for one recorded call.
 * @returns The calls made through the stub.
 */
function installFetch(
  handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>,
): Array<{ url: string; init: RequestInit | undefined }> {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, init });
      return Promise.resolve(handler(url, init));
    }),
  );
  return calls;
}

/**
 * Reads one header from a recorded fetch call.
 *
 * @param init Fetch options.
 * @param name Header name.
 * @returns Header value.
 */
function header(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

describe('ApiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses the configured API origin and falls back to localhost', () => {
    expect(apiBaseUrl()).toBe(import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000');
  });

  it('keeps the access token in memory and sends it as a bearer token', async () => {
    const user = sampleUser();
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      if (url.endsWith('/api/v1/auth/login')) {
        return jsonResponse(200, { user, accessToken: 'access-1' });
      }

      return jsonResponse(200, { users: [user] });
    });
    const client = new ApiClient('http://localhost:3000/');

    await expect(client.login('ada.lovelace', 'Correct horse battery 1!')).resolves.toEqual(user);
    await expect(client.listUsers()).resolves.toEqual([user]);

    const login = calls[1];
    const list = calls[2];
    expect(login?.url).toBe('http://localhost:3000/api/v1/auth/login');
    expect(login?.init?.method).toBe('POST');
    expect(login?.init?.credentials).toBe('include');
    expect(login?.init?.body).toBe(
      JSON.stringify({ username: 'ada.lovelace', password: 'Correct horse battery 1!' }),
    );
    expect(header(login?.init, 'x-csrf-token')).toBe('csrf-1');
    expect(header(login?.init, 'authorization')).toBeNull();
    expect(header(list?.init, 'authorization')).toBe('Bearer access-1');
    expect(header(list?.init, 'x-csrf-token')).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it('loads a fresh CSRF token once after the API rejects the old one', async () => {
    let csrfIssue = 0;
    let loginAttempt = 0;
    installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        csrfIssue += 1;
        return jsonResponse(200, { csrfToken: `csrf-${csrfIssue}` });
      }

      loginAttempt += 1;
      if (loginAttempt === 1) {
        return jsonResponse(403, {
          error: { code: 'csrf_validation_failed', message: 'The security token is invalid.' },
        });
      }

      return jsonResponse(200, { user: sampleUser(), accessToken: 'access-1' });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(client.login('ada.lovelace', 'secret')).resolves.toMatchObject({
      username: 'ada.lovelace',
    });
    expect(csrfIssue).toBe(2);
    expect(loginAttempt).toBe(2);
  });

  it('refreshes an expired access token and retries the original request', async () => {
    let listed = 0;
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      if (url.endsWith('/api/v1/auth/refresh')) {
        return jsonResponse(200, { user: sampleUser(), accessToken: 'access-2' });
      }

      listed += 1;
      if (listed === 1) {
        return jsonResponse(401, {
          error: { code: 'authentication_required', message: 'Sign in again.' },
        });
      }

      return jsonResponse(200, { users: [sampleUser()] });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(client.listUsers()).resolves.toHaveLength(1);
    expect(calls.map((call) => call.url)).toEqual([
      'http://localhost:3000/api/v1/auth/csrf',
      'http://localhost:3000/api/v1/admin/users',
      'http://localhost:3000/api/v1/auth/refresh',
      'http://localhost:3000/api/v1/admin/users',
    ]);
    expect(header(calls[3]?.init, 'authorization')).toBe('Bearer access-2');
  });

  it('does not refresh the session when sign-in itself is rejected', async () => {
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      return jsonResponse(401, {
        error: { code: 'authentication_required', message: 'The username or password is wrong.' },
      });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(client.login('ada.lovelace', 'wrong')).rejects.toMatchObject({
      status: 401,
      code: 'authentication_required',
      message: 'The username or password is wrong.',
    });
    expect(calls).toHaveLength(2);
  });

  it('shows field messages from the API ahead of the generic message', async () => {
    installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      return jsonResponse(400, {
        error: {
          code: 'validation_failed',
          message: 'The form is invalid.',
          details: [{ message: ' Username is already taken. ' }, { message: 'Email is invalid.' }],
        },
      });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(
      client.register({
        username: 'ada.lovelace',
        email: 'ada@example.com',
        password: 'secret',
        confirmPassword: 'secret',
      }),
    ).rejects.toThrow('Username is already taken. Email is invalid.');
  });

  it('uses a generic sentence when the API returns no JSON', async () => {
    installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      return new Response('nope', { status: 502 });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(client.forgotPassword('ada.lovelace')).rejects.toBeInstanceOf(ApiError);
    await expect(client.forgotPassword('ada.lovelace')).rejects.toThrow(
      'The request could not be completed.',
    );
  });

  it('treats a missing refresh session as signed out', async () => {
    installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      return jsonResponse(401, {
        error: { code: 'authentication_required', message: 'Sign in again.' },
      });
    });
    const client = new ApiClient('http://localhost:3000');

    await expect(client.restoreSession()).resolves.toBeNull();
  });

  it('drops the access token when logout fails', async () => {
    let loggedIn = false;
    const calls = installFetch((url) => {
      if (url.endsWith('/api/v1/auth/csrf')) {
        return jsonResponse(200, { csrfToken: 'csrf-1' });
      }

      if (url.endsWith('/api/v1/auth/login')) {
        loggedIn = true;
        return jsonResponse(200, { user: sampleUser(), accessToken: 'access-1' });
      }

      if (url.endsWith('/api/v1/auth/logout')) {
        return jsonResponse(500, { error: { code: 'request_failed', message: 'Unavailable.' } });
      }

      return jsonResponse(200, { users: [] });
    });
    const client = new ApiClient('http://localhost:3000');
    await client.login('ada.lovelace', 'secret');

    await expect(client.logout()).rejects.toThrow('Unavailable.');
    await client.listUsers();

    const list = calls.find((call) => call.url.endsWith('/api/v1/admin/users'));
    expect(loggedIn).toBe(true);
    expect(header(list?.init, 'authorization')).toBeNull();
  });

  it('reports a missing CSRF token before calling the protected route', async () => {
    const calls = installFetch(() => jsonResponse(500, {}));
    const client = new ApiClient('http://localhost:3000');

    await expect(client.forgotPassword('ada.lovelace')).rejects.toMatchObject({
      code: 'csrf_unavailable',
      message: 'The security token could not be loaded.',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('http://localhost:3000/api/v1/auth/csrf');
  });
});
