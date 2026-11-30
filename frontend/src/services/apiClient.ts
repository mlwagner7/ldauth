import type { PublicUser, RegistrationInput } from '../models/user';

/**
 * Error returned by the API.
 * The message is safe to show. The code lets the portal choose a page, such as pending approval.
 */
export class ApiError extends Error {
  /**
   * @param status HTTP status.
   * @param code Machine-readable error code.
   * @param message Human-readable message from the API.
   */
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type ErrorBody = {
  error?: {
    code?: string;
    message?: string;
    details?: Array<{ path?: string; message?: string }>;
  };
};

/**
 * Chooses the sentence a person should read.
 * Field messages explain what to change. The generic message is used when the API did not name a field.
 *
 * @param body Error payload from the API.
 * @returns Display text.
 */
function readableErrorMessage(body: ErrorBody): string {
  const details = body.error?.details
    ?.map((detail) => detail.message?.trim() ?? '')
    .filter((message) => message.length > 0);

  if (details && details.length > 0) {
    return details.join(' ');
  }

  return body.error?.message ?? 'The request could not be completed.';
}

/**
 * Browser API client.
 * Session cookies stay on the API host. The CSRF token is kept in memory and is not written to local storage.
 */
export class ApiClient {
  private csrfToken: string | null = null;

  /**
   * @param baseUrl API origin, without a trailing slash. Production supplies this at build time.
   */
  constructor(private readonly baseUrl: string) {}

  /**
   * Loads the current session, if the browser still has a valid cookie.
   *
   * @returns The user, or null when the session is missing or not active.
   */
  async restoreSession(): Promise<PublicUser | null> {
    await this.ensureCsrfToken();

    try {
      const body = await this.request<{ user: PublicUser }>('/api/v1/users/me', { method: 'GET' });
      return body.user;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        return null;
      }

      throw error;
    }
  }

  /**
   * Signs in with a username and password.
   * The API sets the session cookie. This method does not read or store that cookie.
   *
   * @param username Account username.
   * @param password Account password.
   * @returns The active user.
   */
  async login(username: string, password: string): Promise<PublicUser> {
    const body = await this.request<{ user: PublicUser }>('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    return body.user;
  }

  /**
   * Registers a browser account.
   *
   * @param input Registration form values.
   * @returns The pending user.
   */
  async register(input: RegistrationInput): Promise<PublicUser> {
    const body = await this.request<{ user: PublicUser }>('/api/v1/auth/register', {
      method: 'POST',
      body: input,
    });
    return body.user;
  }

  /**
   * Starts password recovery.
   *
   * @param identifier Username or email address.
   */
  async forgotPassword(identifier: string): Promise<string> {
    const body = await this.request<{ message: string }>('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: { identifier },
    });
    return body.message;
  }

  /**
   * Asks the API to send another verification email.
   *
   * @param username Account username.
   * @param password Current password.
   * @returns Generic API message.
   */
  async resendVerification(username: string, password: string): Promise<string> {
    const body = await this.request<{ message: string }>('/api/v1/auth/resend-verification', {
      method: 'POST',
      body: { username, password },
    });
    return body.message;
  }

  /**
   * Clears the session cookie and revokes the server session.
   */
  async logout(): Promise<void> {
    await this.request<{ message: string }>('/api/v1/auth/logout', { method: 'POST' });
  }

  /**
   * Loads the administrator user list.
   *
   * @returns Application users.
   */
  async listUsers(): Promise<PublicUser[]> {
    const body = await this.request<{ users: PublicUser[] }>('/api/v1/admin/users', {
      method: 'GET',
    });
    return body.users;
  }

  /**
   * Approves or denies an account.
   *
   * @param userId Application user id.
   * @param status Next status.
   * @returns Updated user.
   */
  async changeStatus(userId: string, status: 'active' | 'denied'): Promise<PublicUser> {
    const body = await this.request<{ user: PublicUser }>(`/api/v1/admin/users/${userId}/status`, {
      method: 'PATCH',
      body: { status },
    });
    return body.user;
  }

  /**
   * Changes an account role.
   *
   * @param userId Application user id.
   * @param role Next role.
   * @returns Updated user.
   */
  async changeRole(userId: string, role: 'user' | 'admin'): Promise<PublicUser> {
    const body = await this.request<{ user: PublicUser }>(`/api/v1/admin/users/${userId}/role`, {
      method: 'PATCH',
      body: { role },
    });
    return body.user;
  }

  /**
   * Fetches a CSRF token once and remembers it for this page load.
   */
  private async ensureCsrfToken(): Promise<void> {
    if (this.csrfToken) {
      return;
    }

    const response = await fetch(this.url('/api/v1/auth/csrf'), { credentials: 'include' });
    const body = (await response.json()) as { csrfToken?: string };
    if (!response.ok || !body.csrfToken) {
      throw new ApiError(
        response.status,
        'csrf_unavailable',
        'The security token could not be loaded.',
      );
    }

    this.csrfToken = body.csrfToken;
  }

  /**
   * Sends one API request with cookies and, for state changes, the CSRF header.
   * A stale CSRF token is refreshed once.
   *
   * @param path API path beginning with `/`.
   * @param options Method and optional JSON body.
   * @returns Parsed JSON body.
   */
  private async request<T>(path: string, options: { method: string; body?: unknown }): Promise<T> {
    await this.ensureCsrfToken();
    const response = await this.send(path, options);

    if (response.status === 403) {
      const errorBody = await response
        .clone()
        .json()
        .catch(() => ({}));
      if ((errorBody as ErrorBody).error?.code === 'csrf_validation_failed') {
        this.csrfToken = null;
        await this.ensureCsrfToken();
        return this.read<T>(await this.send(path, options));
      }
    }

    return this.read<T>(response);
  }

  /**
   * Performs the fetch. The CSRF header is sent for every state-changing method.
   *
   * @param path API path.
   * @param options Method and optional JSON body.
   * @returns Fetch response.
   */
  private async send(path: string, options: { method: string; body?: unknown }): Promise<Response> {
    const headers = new Headers();
    if (options.body !== undefined) {
      headers.set('content-type', 'application/json');
    }

    if (options.method !== 'GET' && this.csrfToken) {
      headers.set('x-csrf-token', this.csrfToken);
    }

    return fetch(this.url(path), {
      method: options.method,
      credentials: 'include',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  }

  /**
   * Converts a response into JSON or an {@link ApiError}.
   *
   * @param response Fetch response.
   * @returns Parsed body.
   */
  private async read<T>(response: Response): Promise<T> {
    const body = (await response.json().catch(() => ({}))) as T & ErrorBody;
    if (!response.ok) {
      throw new ApiError(
        response.status,
        body.error?.code ?? 'request_failed',
        readableErrorMessage(body),
      );
    }

    return body;
  }

  /**
   * Joins the configured origin and a path.
   *
   * @param path API path.
   * @returns Absolute URL.
   */
  private url(path: string): string {
    return `${this.baseUrl.replace(/\/$/, '')}${path}`;
  }
}

/**
 * Reads the API origin from the Vite environment.
 * Components do not hardcode the production host.
 *
 * @returns API origin.
 */
export function apiBaseUrl(): string {
  return import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';
}
