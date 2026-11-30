# ldauth

Authentication and authorization platform for a senior engineering exercise.

The original assignment is a Node.js REST API that registers and authenticates users with Redis as the application data store. This repository keeps that API independently testable. A React portal, account approval, and role administration are additions on top of it.

Firebase Authentication stores credentials and issues session cookies. Redis stores application users, username uniqueness, roles, and approval status. A Firebase account is not authorization to use the application.

The hosted shape is two Cloud Run services:

- API: `https://ldauth.mattwagner.ca`
- Portal: `https://ldauthui.mattwagner.ca`
- API docs: `https://ldauth.mattwagner.ca/docs`

No production deployment has been executed from this workspace. The workflow is present and the remaining Google Cloud setup is documented below.

## Technology stack

| Dependency                             | Purpose                                                         |
| -------------------------------------- | --------------------------------------------------------------- |
| Node.js 26                             | Current Active LTS runtime                                      |
| TypeScript                             | Strict types without a dependency-injection framework           |
| Express                                | HTTP routing and middleware                                     |
| Firebase Admin SDK                     | Create identities, session cookies, revocation, and user lookup |
| Identity Toolkit REST                  | Password check. The Admin SDK cannot verify a password          |
| Redis client                           | Authoritative application data, atomic scripts, and rate limits |
| Zod                                    | Environment and request validation                              |
| Pino                                   | Structured logs with field redaction                            |
| Helmet                                 | HTTP security headers                                           |
| Swagger UI                             | OpenAPI documentation                                           |
| Vitest and Supertest                   | Unit and HTTP tests                                             |
| React, Vite, React Router, Material UI | Demonstration portal                                            |
| Docker                                 | Separate API and portal images                                  |
| GitHub Actions                         | Verification on `dev` and deployment on `main`                  |

## Architectural decisions

The API follows a Node.js service layout:

`Route -> middleware -> controller -> service -> repository or provider`

Routes declare URLs. Controllers translate HTTP. Services own the workflow. Repositories own Redis. The Firebase provider owns Identity Toolkit and the Admin SDK. `backend/src/composition.ts` constructs that graph. There is no dependency-injection container.

Authentication proves a password and produces a Firebase session cookie. Authorization reads the role and status from Redis on every protected request. Demotion takes effect on the next request because the role is not cached in the cookie.

The portal and API are different origins. The session cookie is host-only on the API. `SameSite=Lax` is sufficient for these two subdomains of `mattwagner.ca` because they are the same site. The cookie is not given a `Domain` attribute, so it is not sent to other `mattwagner.ca` hosts. State-changing browser calls also send an `Origin` and a CSRF token. The token is returned in JSON and kept in memory. It is not stored in `localStorage`.

## Why Firebase is used

The assignment asks for a Node.js and Redis authentication API. Credential storage and password verification are delegated to Firebase Authentication. Redis remains the authoritative store for application users and authorization.

Credential handling is security-sensitive. An established identity provider already hashes passwords, verifies them, issues tokens, and supports password reset. A custom implementation would add security and maintenance work that this exercise does not need. The application code concentrates on registration orchestration, username uniqueness, approval, and roles.

The trade-off is real. The API depends on Firebase, adds a network call, and must map usernames onto Firebase email identities. Firebase and Redis do not share a transaction. A Firebase identity does not grant application access. Firebase is not an open-source authentication library, and the Firebase API key is not an authorization secret.

## Getting started

Prerequisites: Node.js 26, npm, Docker, and a JDK for the Firebase Auth emulator.

```bash
npm ci
copy .env.example .env
docker compose up -d redis
npm run emulators
```

In a second terminal:

```bash
npm run dev
npm run create-admin
```

The administrator command prompts for the username, recovery email, and password. It refuses to run when stdin is not a terminal, and it refuses to create another administrator when one already exists.

In a third terminal:

```bash
npm run dev:frontend
```

The portal is `http://localhost:5173`. The API is `http://localhost:3000`. Swagger is `http://localhost:3000/docs`.

```bash
npm test
npm run build
```

Integration tests refuse to run unless Redis and the Auth emulator are local.

## API usage

Successful registration and authentication return HTTP 200. The original assignment requires 200 rather than the conventional 201.

Internal registration:

```bash
curl -s -X POST http://localhost:3000/api/v1/users \
  -H "content-type: application/json" \
  -H "x-internal-service-key: replace-with-a-local-development-key" \
  -d "{\"username\":\"ada.lovelace\",\"password\":\"correct horse battery\"}"
```

Internal authentication:

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "content-type: application/json" \
  -H "x-internal-service-key: replace-with-a-local-development-key" \
  -d "{\"username\":\"ada.lovelace\",\"password\":\"correct horse battery\"}"
```

A new account is `pending` and has the `user` role. Authentication then returns 403 until an administrator approves it. Bad credentials return 401. The browser registration and login routes use the same services, with an origin check and a CSRF token instead of the internal key.

Swagger describes the request bodies, statuses, and examples.

## Authorization workflow

Roles are `user` and `admin`. Statuses are `pending`, `active`, and `denied`. Registration always creates a pending user. The client cannot choose a role or status. Redis scripts also force those values for ordinary registration.

A pending or denied account cannot call authenticated routes. An active user can view their own profile. An active admin can list users, approve or deny them, and change roles.

Browser accounts with a real email must have that email verified in Firebase before approval. Internal accounts created without an email use a synthetic address at `internal.ldauth.invalid`. Those accounts do not receive mail and can be approved without a mailbox. Password recovery is available only for a real email address. The recovery response is generic, and the reset itself is completed by Firebase.

The last active administrator cannot be demoted or denied. A Redis script checks the active-admin counter and the user record together.

## Development workflow

`dev` is the working branch. `main` is the release branch. Work is committed on `dev` and reaches `main` only through a pull request. The deployment workflow runs after a push to `main`.

Commits use Conventional Commits. Do not squash the incremental history when merging `dev` into `main`.

## Deployment

The API image is `backend/Dockerfile`. It compiles the API and runs `node` as the `node` user. The portal image is `frontend/Dockerfile`. It builds the Vite app and serves it with unprivileged Nginx on port 8080. Express does not serve the React app.

Cloud Run services:

- `ldauth` runs the API image.
- `ldauthui` runs the portal image.

Map only these hostnames:

- `ldauth.mattwagner.ca` to `ldauth`
- `ldauthui.mattwagner.ca` to `ldauthui`

Leave every other `mattwagner.ca` record unchanged. Redis must be an external persistent instance. Do not run the authoritative Redis database inside a Cloud Run container. Firebase credentials, the Redis URL, and the internal service key belong in Secret Manager. The deployment workflow uses workload identity federation and does not store a Google service-account key in the repository.

The workflow is `.github/workflows/deploy.yml`. It does not run until the GitHub environment `production` has `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT`, `GCP_PROJECT_ID`, `GCP_REGION`, `ARTIFACT_REPOSITORY`, and `FIREBASE_PROJECT_ID`. Secret Manager must contain `redis-url`, `internal-service-api-key`, `firebase-api-key`, `firebase-client-email`, and `firebase-private-key`.

Rollback is a traffic shift to the previous Cloud Run revision for each service:

```bash
gcloud run services update-traffic ldauth --region REGION --to-revisions REVISION=100
gcloud run services update-traffic ldauthui --region REGION --to-revisions REVISION=100
```

## Security

Implemented and covered by tests:

- Firebase holds passwords. Redis records were checked and do not contain the password.
- Username uniqueness and the last-admin rule use Redis Lua scripts.
- Session cookies are HTTP-only, host-only, and `SameSite=Lax`. Production configuration rejects `COOKIE_SECURE=false`.
- Browser state changes require an allowed `Origin` and a CSRF token.
- Login, registration, recovery, and CSRF issuance are rate limited in Redis.
- Authentication and recovery responses avoid account enumeration where the assignment allows it. Duplicate registration still returns 409.
- Logs redact passwords, cookies, tokens, and the internal key.
- The internal service key is required for `POST /api/v1/users`.
- Pending, denied, and non-admin callers are rejected by the API.
- Startup fails when production configuration is missing or insecure.

These controls were not formally penetration tested. Infrastructure assumptions that are not verified here include Cloud Run IAM, Secret Manager, Redis persistence, TLS at the load balancer, and DNS.

Details are in [docs/SECURITY.md](docs/SECURITY.md). The service layout is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Verification

Commands run in this workspace:

- `npm run typecheck`
- `npm run lint`
- `npm test` — 31 unit tests and 12 integration tests passed against local Redis and the Firebase Auth emulator
- `npm run build` — backend and frontend builds completed
- `npm audit --audit-level=high` — no high or critical advisories
- `docker build` — `ldauth-api:local` and `ldauth-ui:local` images built

The portal was also exercised in a browser against the local API: registration, pending sign-in, administrator approval, last-administrator protection, promotion and demotion, sign-out, an approved user home page, and the generic forgot-password response. Email verification for that local account was set through the Firebase emulator because the emulator does not deliver mail.

`npm audit` reports 13 moderate advisories, all under the `firebase-tools` development dependency used to run the local emulator. They are not part of the production API image.

The Vite production build warns that the Material UI bundle is larger than 500 kB. It does not fail the build.

## Manual recovery

Firebase and Redis are not one transaction. Registration reserves the username, creates the Firebase user, then commits the Redis record in a script. If Firebase creation fails, the reservation is released. If Redis commit fails, the service deletes the Firebase user only when the email still matches and Redis does not already point at that UID. If that delete cannot be confirmed, the Firebase user and reservation are left in place and an error is logged with `event` `registration_requires_recovery` and the Firebase UID.

To recover a stuck registration, compare that UID in the Firebase console with the Redis keys `ldauth:reservation:username:*` and `ldauth:firebase:*`. Delete the Firebase user only when no Redis user references it. Then delete the matching reservation key. Do not delete a Firebase user that Redis already references.

## Future production work

| Requirement                           | Risk if left undone                                          | Why it is deferred                                                 | Recommended approach                                                         |
| ------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| Administrator MFA                     | A stolen admin password is sufficient                        | Outside the assignment and adds an enrollment flow                 | Require Firebase MFA for admin accounts before promotion                     |
| Compromised-password screening        | Common passphrases may be accepted                           | Needs an external breach corpus and a privacy decision             | Check a k-anonymity range API during registration                            |
| Anomaly detection                     | Credential stuffing is only rate limited                     | Needs a baseline and an alert channel                              | Alert on rate-limit and authentication-failure ratios                        |
| Secret rotation                       | A leaked key remains valid until replaced                    | No hosted secret lifecycle was provisioned                         | Rotate Secret Manager versions and restart Cloud Run                         |
| Per-device session revocation         | Sign-out revokes every Firebase session for the user         | Firebase revocation is per user, not per cookie                    | Track session identifiers if per-device sign-out becomes necessary           |
| Service identity                      | One shared internal key identifies every caller              | The assignment does not require per-service identity               | Replace the key with workload identity or private service connect            |
| Finer authorization                   | Only user and admin exist                                    | The assignment specifies exactly two roles                         | Add explicit permissions only when a third role appears                      |
| Cross-system reconciliation           | A failed compensation can leave an orphan Firebase user      | A sweeper can delete the wrong account if it is careless           | Periodic job that reports orphans and deletes only unmatched synthetic users |
| Immutable audit storage               | Audit events exist only in logs                              | A database and retention policy were not required for the exercise | Append audit events to an append-only store                                  |
| Audit history UI                      | Administrators cannot browse past actions                    | The log is the record for this exercise                            | Read the audit store in the admin portal                                     |
| Backup and restore                    | Redis data can be lost                                       | No production Redis was provisioned                                | Enable RDB or AOF and test a restore                                         |
| Highly available Redis                | One Redis failure stops authorization                        | Local Compose uses one container                                   | Use a managed Redis service with persistence and failover                    |
| Disaster recovery                     | No recovery time objective is defined                        | No production environment was created                              | Document RTO and RPO and rehearse them                                       |
| Monitoring and alerting               | Failures are logged but not paged                            | No monitoring project was provisioned                              | Alert on 5xx rate, Redis errors, and auth-failure spikes                     |
| OpenTelemetry                         | Requests have an id but no traces                            | Tracing adds an exporter and sampling policy                       | Propagate the request id into traces                                         |
| Terraform                             | Cloud resources are documented, not codified                 | Billable infrastructure was not approved                           | Describe Cloud Run, IAM, secrets, and DNS in Terraform                       |
| Playwright                            | The portal was checked manually                              | Backend integration tests were the priority                        | Cover register, approve, sign-in, and demotion                               |
| Load testing                          | Capacity is unknown                                          | No performance target was set                                      | Test login and session verification before a launch                          |
| Penetration test and OWASP assessment | Controls are implemented, not independently assessed         | A formal test needs scope and permission                           | Commission a test against a staging project                                  |
| Automated rollback                    | A bad revision stays in service until someone shifts traffic | The manual Cloud Run revision shift is enough here                 | Add a failed-smoke-test traffic rollback                                     |
| Advanced account recovery             | Users without a real email need an operator                  | Synthetic accounts intentionally have no mailbox                   | Provide an administrator reset that uses Firebase Admin                      |

This is a production-oriented exercise, not a formally audited commercial identity platform.

## Private notes

`private/INTERVIEW_PREPARATION.md` is local interview preparation. It is gitignored and excluded from the Docker build. It is not part of the submission.
