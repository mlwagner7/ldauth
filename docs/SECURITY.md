# Security

This document describes the controls in this exercise. It is not a formal OWASP assessment or a penetration-test report.

## Trust boundaries

The browser portal at `ldauthui.mattwagner.ca` is an untrusted client. The API at `ldauth.mattwagner.ca` is the security boundary. React route guards only improve the interface.

Internal services call `POST /api/v1/users` and may call `POST /api/v1/auth/login` with `X-Internal-Service-Key`. The comparison uses `timingSafeEqual` when the lengths match. The portal build does not contain that key.

A valid internal key skips origin and CSRF checks because those exist for browsers. It does not create an administrator and it does not bypass account status. Production should replace the shared key with a per-service identity. A shared key cannot tell callers apart and must be rotated manually.

| Risk | A stolen or guessed internal key can create pending users. |
| Mitigation | Header required, timing-safe compare, minimum length, rate limit, no admin bootstrap route. |
| Verification | Integration test rejects a missing key with 401. |
| Limitation | One key represents every internal caller. |

## Public browser access

CORS allows credentialed requests only from `CORS_ALLOWED_ORIGINS`. The allowlist is never `*`. A missing or unknown `Origin` on a browser state change returns 403. Safe responses set `Cross-Origin-Resource-Policy: cross-origin` so the portal can read them, and `Cache-Control: no-store`.

| Risk | A foreign site submits a state-changing request with the victim's cookie. |
| Mitigation | Host-only `SameSite=Lax` cookie, origin allowlist, and a synchronizer token whose hash is in Redis. |
| Verification | Integration tests reject a missing origin and a missing CSRF token. |
| Limitation | Another subdomain of `mattwagner.ca` is same-site, so `SameSite` alone would not stop it. The origin check and CSRF token are the control for that case. |

The session cookie is not placed in `localStorage` or in a response body. Login returns the public user and sets the cookie. The cookie has no `Domain`, so it is not shared with `ldauthui` or with other hosts under `mattwagner.ca`.

Sign-out clears the cookie and revokes Firebase refresh tokens. Verification checks revocation. A Firebase outage during verification is 503, not access. A Firebase outage during sign-out still clears the browser cookie and returns 503, because the copied cookie may remain valid until revocation succeeds or the cookie expires. The default lifetime is five days, inside Firebase's five-minute to 14-day session-cookie range.

## Firebase credentials

Local development uses the Auth emulator and does not need a service-account key. Production startup fails if the emulator host is set, if the service account is missing, or if cookies are not secure. The private key is read from the environment and is in the Pino redaction list.

The web API key is used only by the API when it calls Identity Toolkit. It identifies the Firebase project. It is not treated as a secret access-control mechanism. Anyone with the key can call Firebase's public endpoints, which is why application authorization stays in Redis and why authentication routes are rate limited.

The Admin SDK cannot check a password. The API calls `accounts:signInWithPassword`, then exchanges the ID token for a session cookie inside the Firebase provider. The ID token is not logged and is not returned to the client. A session is created only after the Redis account is active.

| Risk | A Firebase user calls the API or Firebase directly and expects application access. |
| Mitigation | Protected routes require a session cookie and a matching active Redis user. The role is read from Redis. |
| Verification | Pending accounts receive 403. A session whose UID is absent from Redis receives 401. |
| Limitation | Direct Firebase password reset still works for real emails. It does not change the Redis role or status. |

## Redis authorization

Redis is the source of truth for the user, role, and status. Authoritative keys have no TTL. Production must enable persistence and disable eviction for this keyspace. The local Compose file disables persistence on purpose.

Username reservation and the final write are atomic scripts. The last active administrator is protected by a script that reads the counter and the user hash together. Concurrent tests cover duplicate registration and the last-admin rejection.

Passwords, password hashes, Firebase private keys, and session cookies are not fields in the user hash. An integration test scans the test prefix after registration and asserts the password is absent.

| Risk | Redis is unavailable and the API fails open. |
| Mitigation | Connection errors and timeouts become 503. `disableOfflineQueue` prevents commands from waiting forever. |
| Verification | Repository commands map Redis failures to 503. Readiness fails when ping does not return `PONG`. |
| Limitation | The application does not fail over to a second Redis endpoint. |

## Password policy

The application requires 15 to 128 characters and rejects ASCII control characters. It does not require character classes. Spaces count and are not trimmed, which keeps passphrases intact. A minimum length below 15 is rejected at startup.

Firebase also enforces its own password rules. The API validates first so the client receives the application message. Firebase remains the system that stores and checks the password. Compromised-password screening is not implemented.

Accounts without a real email cannot use self-service reset. `POST /api/v1/auth/forgot-password` returns the same 200 message whether or not the account exists. If Firebase rejects the send after a real account was found, the API returns 503. That can reveal an infrastructure failure, not the address. Recovery completion happens on Firebase's hosted page. This service does not mint a reset token.

## Rate limiting

Login, registration, recovery, and CSRF issuance use a Redis counter with a guaranteed expiry. The script repairs a missing TTL so a crash cannot leave a permanent lock. Limits are fixed windows, not permanent lockouts. Login is limited by client address and by a hash of the username. The raw password is not a key.

| Risk | Distributed credential stuffing. |
| Mitigation | Shared Redis counters and 429 with `Retry-After`. |
| Verification | Integration test allows two failures and rejects the third when the limit is 2. |
| Limitation | Fixed windows can allow a burst at the boundary. There is no progressive delay. |

## Username enumeration

Duplicate registration returns 409. That tells the caller the username is taken. The assignment requires uniqueness, and hiding the conflict would make the API unusable. Login uses one message for unknown users and bad passwords. An unknown user returns before Firebase is called, so timing can still differ. Rate limiting reduces how quickly that difference can be probed.

Registration rejects a client-supplied role. The Redis script also forces `user` and `pending`.

## Administrator protection

There is no public bootstrap route. `npm run create-admin` reads the password from a hidden prompt and only when stdin is a terminal. The commit script will not create an active admin while the counter is above zero.

Demotion and denial of the last active admin return 409 and do not change the record. After a successful demotion, the same session receives 403 from an admin route and can still call `/api/v1/users/me` when the account remains active.

## Logging and transport

Request logs contain the method, path, status, duration, and request id. They do not contain bodies. Redaction covers password fields, cookies, authorization headers, the internal key, the CSRF header, and token fields. A unit test logs a password and a session cookie and asserts that neither appears.

Audit events are structured logs. They are not an immutable store and they have no administrative history page. Production log retention and alerting are future work.

Production cookies require HTTPS. Cloud Run terminates TLS. `TRUST_PROXY` defaults to true in production so the client address used for rate limits comes from the platform's forwarded header. Local development does not trust proxy headers by default.

## Dependency and configuration failures

Startup validation rejects missing required variables, the emulator in production, insecure production cookies, `SameSite=None` without `Secure`, short production internal keys, and non-HTTPS production origins. Tests cover the emulator, cookie, and key checks.

External calls use a timeout. A timeout does not cancel the underlying Firebase or Redis operation. A timed-out registration can therefore need the manual recovery procedure in the README. The implementation does not delete a record unless it can show that this attempt created it and Redis does not own it.

## Deployment requirements that are not verified here

The following are required for a hosted deployment and were not provisioned or tested from this workspace:

- Cloud Run services `ldauth` and `ldauthui` with unauthenticated invoke, because the browser must reach them
- Secret Manager values and a runtime service account that can read only those secrets
- Workload identity federation for GitHub Actions
- An external persistent Redis instance
- A Firebase project with email/password auth and authorized domains
- DNS records for the two hostnames only
- Swagger left enabled for the demonstration URL, or set `SWAGGER_ENABLED=false` to remove it

No claim is made that this repository is compliant with a named security standard.
