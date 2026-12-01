/**
 * OpenAPI document for the implemented API.
 * Example credentials are fictional.
 */
export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'ldauth API',
    version: '1.0.0',
    description:
      'Authentication and authorization API. Firebase Authentication stores credentials and mints ID tokens. The ID token carries a role claim. Redis stores application users, roles, and approval status and remains the source for this API. Successful registration and authentication return HTTP 200 because the original assignment requires 200 rather than 201.',
  },
  tags: [
    {
      name: 'Internal',
      description: 'Original internal-service contract. Requires the internal service key.',
    },
    {
      name: 'Browser',
      description: 'Browser portal contract. Requires an allowed origin and a CSRF token.',
    },
    { name: 'Account', description: 'Authenticated user operations.' },
    {
      name: 'Administration',
      description: 'Administrator operations. Requires an active administrator ID token.',
    },
    { name: 'Health', description: 'Process and dependency probes.' },
  ],
  components: {
    securitySchemes: {
      internalServiceKey: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Internal-Service-Key',
      },
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Firebase ID token. The role custom claim is user or admin.',
      },
      csrfHeader: {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
      },
    },
    schemas: {
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          username: { type: 'string', example: 'ada.lovelace' },
          role: { type: 'string', enum: ['user', 'admin'] },
          status: { type: 'string', enum: ['pending', 'active', 'denied'] },
          email: { type: 'string', nullable: true, example: 'ada@example.com' },
          recoveryAvailable: { type: 'boolean' },
          emailVerified: { type: 'boolean' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
              requestId: { type: 'string' },
              details: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    path: { type: 'string' },
                    message: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Process liveness and Redis readiness',
        responses: {
          '200': {
            description:
              'The process is live and Redis answered PONG. Body: { live: true, ready: true }.',
          },
          '503': {
            description:
              'The process is live and Redis is unavailable. Body: { live: true, ready: false }.',
          },
        },
      },
    },
    '/api/v1/auth/csrf': {
      get: {
        tags: ['Browser'],
        summary: 'Issue a CSRF token',
        responses: {
          '200': {
            description: 'Token issued in the body and referenced by the ldauth_csrf cookie.',
          },
        },
      },
    },
    '/api/v1/users': {
      post: {
        tags: ['Internal'],
        summary: 'Create an internal user',
        description:
          'Original assignment registration contract. Email is optional. Accounts are created as pending users and cannot choose a role. Returns HTTP 200 on success.',
        security: [{ internalServiceKey: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: { type: 'string', example: 'ada.lovelace' },
                  password: { type: 'string', example: 'Correct horse battery 1!' },
                  email: { type: 'string', example: 'ada@example.com' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'User created and waiting for approval.' },
          '401': { description: 'Internal service key missing or incorrect.' },
          '409': { description: 'Username or email is not available.' },
        },
      },
    },
    '/api/v1/auth/register': {
      post: {
        tags: ['Browser'],
        summary: 'Register from the browser',
        security: [{ csrfHeader: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'email', 'password', 'confirmPassword'],
                properties: {
                  username: { type: 'string', example: 'ada.lovelace' },
                  email: { type: 'string', example: 'ada@example.com' },
                  password: { type: 'string', example: 'Correct horse battery 1!' },
                  confirmPassword: { type: 'string', example: 'Correct horse battery 1!' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Pending account created. Returns HTTP 200 rather than 201.' },
          '400': { description: 'Validation failed.' },
          '403': { description: 'Origin or CSRF validation failed.' },
          '409': { description: 'Username or email is not available.' },
        },
      },
    },
    '/api/v1/auth/login': {
      post: {
        tags: ['Browser', 'Internal'],
        summary: 'Authenticate with username and password',
        description:
          'Browser callers send an origin and CSRF token. The response includes an ID token with the current role claim. The refresh token is set as the host-only ldauth_refresh cookie and is not in the JSON body. Internal callers may send the service key instead. Bad credentials return 401.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                  username: { type: 'string', example: 'ada.lovelace' },
                  password: { type: 'string', example: 'Correct horse battery 1!' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Credentials accepted and the account is active.' },
          '401': { description: 'The username or password is incorrect.' },
          '403': {
            description:
              'The account is pending, denied, or the browser request failed CSRF or origin checks.',
          },
        },
      },
    },
    '/api/v1/auth/refresh': {
      post: {
        tags: ['Browser'],
        summary: 'Mint a new ID token from the refresh cookie',
        description:
          'Rewrites the role claim when Redis has a newer role, then returns an ID token that contains the current role. The refresh cookie is rotated.',
        security: [{ csrfHeader: [] }],
        responses: {
          '200': { description: 'A new ID token and the current user.' },
          '401': { description: 'The refresh token is missing or revoked.' },
          '403': { description: 'The account is pending or denied.' },
        },
      },
    },
    '/api/v1/auth/validate': {
      post: {
        tags: ['Account'],
        summary: 'Validate an ID token for another application',
        description:
          'Illustration for a future third-party caller. Send the ID token as a bearer token. No CSRF token is required. valid is false when the token is missing, rejected, or the account is not active. role is the Redis role. roleChanged is true when the claim on this token is behind Redis. This API does not notify callers when the role changes later.',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': {
            description:
              'Body is { valid: true, role, roleChanged } or { valid: false }. A dependency outage is 503.',
          },
        },
      },
    },
    '/api/v1/auth/logout': {
      post: {
        tags: ['Account'],
        summary: 'Sign out',
        security: [{ bearerAuth: [] }, { csrfHeader: [] }],
        responses: {
          '200': { description: 'Refresh cookie cleared and Firebase refresh tokens revoked.' },
          '401': { description: 'Authentication is required.' },
        },
      },
    },
    '/api/v1/auth/forgot-password': {
      post: {
        tags: ['Browser'],
        summary: 'Request password recovery',
        description: 'The response is generic. Synthetic internal accounts do not receive email.',
        security: [{ csrfHeader: [] }],
        responses: { '200': { description: 'Generic recovery acknowledgement.' } },
      },
    },
    '/api/v1/auth/resend-verification': {
      post: {
        tags: ['Browser'],
        summary: 'Resend email verification',
        security: [{ csrfHeader: [] }],
        responses: { '200': { description: 'Generic verification acknowledgement.' } },
      },
    },
    '/api/v1/users/me': {
      get: {
        tags: ['Account'],
        summary: 'Current user',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Authenticated active user.' },
          '401': { description: 'Authentication is required.' },
          '403': { description: 'The account is pending or denied.' },
        },
      },
    },
    '/api/v1/admin/users': {
      get: {
        tags: ['Administration'],
        summary: 'List users',
        security: [{ bearerAuth: [] }],
        responses: {
          '200': { description: 'Application users.' },
          '403': { description: 'The caller is not an active administrator.' },
        },
      },
    },
    '/api/v1/admin/users/{id}/status': {
      patch: {
        tags: ['Administration'],
        summary: 'Approve or deny a user',
        security: [{ bearerAuth: [] }, { csrfHeader: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': { description: 'Status updated.' },
          '403': { description: 'The caller is not an active administrator.' },
          '409': {
            description: 'The email is unverified or the last administrator would be disabled.',
          },
        },
      },
    },
    '/api/v1/admin/users/{id}/role': {
      patch: {
        tags: ['Administration'],
        summary: 'Change a user role',
        security: [{ bearerAuth: [] }, { csrfHeader: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          '200': {
            description:
              'Role updated in Redis and on the Firebase user. This API applies the Redis role on the next request. An existing ID token keeps the previous claim until refresh.',
          },
          '409': { description: 'The last active administrator cannot be demoted.' },
        },
      },
    },
  },
} as const;
