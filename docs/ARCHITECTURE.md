# Architecture

ldauth is one repository and two deployable applications.

```mermaid
flowchart LR
  browser[Portal at ldauthui]
  service[Internal service]
  api[API at ldauth]
  firebase[Firebase Authentication]
  redis[(Redis)]

  browser -->|credentialed HTTPS| api
  service -->|internal service key| api
  api --> firebase
  api --> redis
```

The portal is a static React application served by Nginx. The API is Express. They do not share a process or a cookie domain. The browser calls the API origin directly with `credentials: 'include'`.

## Service layout

| Layer      | Responsibility                                         | Does not                   |
| ---------- | ------------------------------------------------------ | -------------------------- |
| Route      | URL, middleware order                                  | Business decisions         |
| Middleware | Request id, headers, CORS, CSRF, sessions, rate limits | Redis key design           |
| Controller | Parse the body, choose the status, set cookies         | Call Firebase or Redis     |
| Service    | Registration, login, approval, recovery                | Read `req` or `res`        |
| Repository | Redis keys and Lua scripts                             | Decide who may register    |
| Provider   | Firebase Admin SDK and Identity Toolkit                | Store the application role |

`createRuntime` in `backend/src/composition.ts` connects Redis once, constructs the provider and repositories, and passes them into the services. Tests construct the same services with in-memory fakes or with the real clients.

A service is not a separate process. The word names the business-logic object inside one Node.js process.

## Identity and authorization

Firebase owns the password, the password hash, the email verification flag, the session cookie, and password-reset mail. Redis owns the application user:

- `ldauth:user:{id}` hash
- `ldauth:username:{normalized}` username index
- `ldauth:firebase:{uid}` identity index
- `ldauth:email:{email}` email index
- `ldauth:users` set of ids
- `ldauth:reservation:username:{normalized}` short-lived registration lock
- `ldauth:admin:active-count` active administrator counter
- `ldauth:ratelimit:{bucket}` expiring counter
- `ldauth:csrf:{id}` hash of a CSRF token

User hashes do not expire. Production Redis needs persistence and a memory policy that does not evict these keys. The local Compose Redis container disables persistence because it is only a development instance.

Usernames are case-insensitive. `Ada.Lovelace` is stored for display and `ada.lovelace` is the index. Passwords are not trimmed or rewritten. The policy is a minimum of 15 characters and a maximum of 128, including spaces. Firebase still applies its own length limits. The application rejects control characters before calling Firebase.

An account without a real email gets `{username}@internal.ldauth.invalid`. That domain is reserved by using the `.invalid` TLD. Real registrations cannot use it. The synthetic address is stored so the API can ask Firebase to check the password, and it is removed from API responses.

## Registration

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant Redis
  participant Firebase

  Client->>API: POST username and password
  API->>Redis: Reserve username if absent
  API->>Firebase: createUser
  API->>Redis: Commit user, indexes, and clear reservation
  alt Redis commit fails
    API->>Firebase: Delete only the matching unowned user
    API-->>Client: 409 or 503
  else Commit succeeds
    API-->>Client: 200 pending user
  end
```

The reservation is `SET NX` with a 120 second TTL. The commit script refuses to write when the reservation owner does not match, or when the username, email, or Firebase UID index already exists. For a normal registration the script writes `role=user` and `status=pending` even if a caller tried to pass something else.

The initial administrator uses the same script with an `initialAdmin` flag. The script creates an active admin only when the counter is zero, then increments the counter.

## Authentication

```mermaid
sequenceDiagram
  participant Client
  participant API
  participant Redis
  participant Firebase

  Client->>API: POST username and password
  API->>Redis: Load user by normalized username
  API->>Firebase: signInWithPassword
  alt Account is not active
    API-->>Client: 403 and no session cookie
  else Account is active
    API->>Firebase: createSessionCookie
    API-->>Client: 200 and host-only cookie
  end
```

Unknown users and bad passwords both return 401 with the same message. Pending and denied accounts return 403 only after the password is correct, so the portal can show the approval page. A wrong password does not reveal the account status.

## Protected administration

```mermaid
sequenceDiagram
  participant Browser
  participant API
  participant Firebase
  participant Redis

  Browser->>API: Cookie, origin, and CSRF token
  API->>Firebase: verifySessionCookie with revocation check
  API->>Redis: Load user by Firebase UID
  API->>API: Require active admin
  API->>Redis: Run the requested script
  API-->>Browser: 200 or 403 or 409
```

Every protected request checks Firebase, then Redis, then status, then role. A missing dependency becomes 503. It does not become a successful empty authorization decision.

## Approval and role changes

```mermaid
sequenceDiagram
  participant Admin
  participant API
  participant Firebase
  participant Redis

  Admin->>API: PATCH status active
  API->>Firebase: Read emailVerified for a real email
  API->>Redis: Change status and adjust admin count
  API-->>Admin: Updated user
```

Synthetic accounts skip the mailbox check. Real accounts do not.

```mermaid
sequenceDiagram
  participant Admin
  participant API
  participant Redis

  Admin->>API: PATCH role
  API->>Redis: Change role unless this is the last active admin
  Note over Redis: The next request reads the new role
  API-->>Admin: Updated user or 409
```

Role and status scripts update `ldauth:admin:active-count` in the same script as the user hash. Two concurrent demotions cannot both pass the last-admin check.

## Sessions, CSRF, and trust boundaries

Browser login sets `ldauth_session`. The cookie is HTTP-only, path `/`, and has no `Domain`. Production sets `Secure`. `SameSite=Lax` allows the portal subdomain to send it on a same-site fetch. A site outside `mattwagner.ca` does not receive it on a cross-site POST.

The CSRF cookie `ldauth_csrf` stores a random id. Redis stores the SHA-256 hash of the token. The raw token is in the JSON response. JavaScript on the portal origin cannot read the API host's cookie, so the double-submit cookie pattern is not used.

Internal services send `X-Internal-Service-Key`. That header skips the browser origin and CSRF checks. It does not grant an admin session. `POST /api/v1/users` requires the key. Browser registration is a separate route.

Sign-out clears the cookie and calls `revokeRefreshTokens`. The next verification uses `verifySessionCookie(cookie, true)`, so a copied cookie fails after revocation. Revocation applies to every Firebase session for that user. If revocation fails, the cookie is still cleared and the API returns 503.

## Errors, logging, and lifecycle

Expected failures become `ApplicationError` with a code, a client-safe message, and the request id. Zod failures add field messages and do not echo submitted values. Unhandled failures become 500. Redis and Firebase failures become 503.

Pino redacts passwords, cookies, tokens, and the internal key. Administrative changes log `audit: true` with the actor, target, previous value, new value, time, and request id. That log is the audit record for this exercise.

`GET /health/live` checks the process. `GET /health/ready` pings Redis. Readiness does not call Firebase.

The server listens on `0.0.0.0` and closes the HTTP server, then Redis, on `SIGINT` and `SIGTERM`.

## Scaling and trade-offs

More API instances can share one Redis and one Firebase project. Rate limits and username locks stay correct because they are in Redis. Session verification calls Firebase on each protected request because revocation is checked. That is the cost of server-side sign-out.

The design is intentionally one API process model plus one static portal. It avoids a custom password store, a custom JWT, a distributed transaction, and a permission framework. The remaining operational risk is the Firebase and Redis split, which is documented with a manual recovery procedure in the README.
