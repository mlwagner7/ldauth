# ldauth

An authentication and authorization API. Internal services can register a user, check a username and password, and validate a bearer token. The React portal, the approval queue, and the administrator screens extend the original assessment.

Firebase stores the password. Redis stores the user, the role, the account status, and the rate limits. The API reads that Redis record before it allows a protected request.

|         |                                   |
| ------- | --------------------------------- |
| API     | https://ldauth.mattwagner.ca      |
| Portal  | https://ldauthui.mattwagner.ca    |
| Swagger | https://ldauth.mattwagner.ca/docs |

The API runs without the portal. Request flow and deployment notes are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Controls and limits are in [docs/SECURITY.md](docs/SECURITY.md).

## How it was built

This was a time-boxed assessment and a trial of using AI tooling to go past the original requirements.

1. The specification was drafted and revised in ChatGPT.
2. Cursor used that specification for the first implementation.
3. The generated code was reviewed for architecture, security, boundaries, and maintainability.
4. Work landed on `dev`, then moved to `main` by pull request.
5. The portal layout, usability, and error text were revised by hand.
6. The flows were clicked through, including places where generated code proxied Firebase instead of calling it.
7. GitHub Actions builds and deploys the API and portal to Cloud Run.

AI sped up the writing. Direction, review, priority, and acceptance stayed with the developer.

## Architecture

```mermaid
flowchart TD
    UI[React frontend] --> API[Express API]
    IS[Internal services] --> API
    API --> MW[Middleware]
    MW --> C[Controllers]
    C --> S[Services]
    S --> R[Repositories]
    R --> Redis[(Redis)]
    S --> FB[Firebase Authentication]
```

HTTP handling, middleware, business rules, and persistence are separate. The composition root builds the dependencies directly.

Firebase holds the credentials. The Admin SDK provisions users, verifies tokens, and sets the `role` claim. Identity Toolkit checks the password. Redis holds the application user, the status, and the role. A new account is `user` and `pending` until an administrator approves it.

The assessment asked for usernames. Firebase authenticates an email, so the API maps the username to one. Email sign-in would be the simpler production choice.

Internal registration and login share one service key. `POST /api/v1/auth/validate` lets another application check a bearer token and see a stale role claim. Separate service identities, scopes, and key rotation would replace that shared key.

## Run locally

You need Node.js 26, npm, Docker, and a JDK. The Auth emulator is the `firebase-tools` dependency, and it needs Java. Run the commands from the repository root.

```bash
npm ci
```

```powershell
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env`.

```bash
docker compose up -d redis
npm run emulators
```

Leave that terminal open. The Auth emulator listens on `127.0.0.1:9099`.

In a second terminal, run `npm run dev`. In a third, run `npm run dev:frontend`.

|         |                            |
| ------- | -------------------------- |
| API     | http://localhost:3000      |
| Portal  | http://localhost:5173      |
| Swagger | http://localhost:3000/docs |

Redis is the Docker container. The API and the portal are the npm processes.

### First administrator

`npm run create-admin` asks for the password in the terminal, so the password stays out of shell history.

For the local emulator only:

```bash
npm run seed-demo-admin
```

That creates `root.admin` / `root@example.com` with the password `Correct horse battery 1!`. It refuses to run in production or against a remote Firebase host. Keep this password on the local emulator.

Firebase enforces the password policy: 12 characters, with an uppercase letter, a lowercase letter, a number, and a special character. Starting the emulator copies that policy onto it. The API passes the password through. An existing password stays valid when the policy changes.

## Try the API

Registration returns HTTP 200. A successful login also returns 200. These examples are Bash. On Windows, use Git Bash, or change the quotes for PowerShell.

```bash
curl -s -X POST http://localhost:3000/api/v1/users \
  -H 'content-type: application/json' \
  -H 'x-internal-service-key: replace-with-a-local-development-key' \
  -d '{"username":"ada.lovelace","password":"Correct horse battery 1!"}'
```

A new account is `pending` and has the role `user`. Login then returns 403 until an administrator approves it. A wrong password returns 401. Too many attempts return 429.

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H 'content-type: application/json' \
  -H 'x-internal-service-key: replace-with-a-local-development-key' \
  -d '{"username":"ada.lovelace","password":"Correct horse battery 1!"}'
```

A successful login returns a Firebase ID token with a `role` claim and sets an HTTP-only refresh cookie. The public sign-in name is the username. Firebase password authentication uses an email, so the API maps the username to one before it calls Identity Toolkit.

`POST /api/v1/auth/validate` reads `Authorization: Bearer` and has no JSON body. It checks the token against Redis and reports when the role claim is stale. Swagger lists the other routes.

## CI/CD

`.github/workflows/ci.yml` runs on a push to `dev` and on a pull request into `main`. The job typechecks, lints, checks formatting, audits dependencies, runs the tests, and then builds the API and the portal. Tests use a Redis service container and the Auth emulator. The steps run in order, and a failure stops the job.

`.github/workflows/deploy.yml` runs when `main` changes. It calls that same check first, so a failed test skips the deploy. When the `production` environment has the Google Cloud settings, the job authenticates with Workload Identity Federation, builds the API and portal images tagged with the commit, pushes them to Artifact Registry, and updates the two Cloud Run services. It then requests `/health` on the API and `/` on the portal. Missing settings skip the deploy.

This pipeline replaces only those two services. Redis stays a separate Cloud Run worker pool with an ephemeral disk, so a restart drops the user records. That is enough to show the pipeline. A durable store would replace it for a real deployment.

Other people can open and approve a pull request into `main`. Only the repository owner can merge it.

## Checks

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, and `npm audit --audit-level=high` were run in this workspace, along with Docker builds of `ldauth-api:local` and `ldauth-ui:local`. The portal was also clicked through by hand. The suite has 35 backend unit tests, 15 backend integration tests, and 33 frontend tests. Integration tests refuse to start unless Redis and the Auth emulator are on this machine. The last `npm audit` in this workspace reported 13 moderate findings, all inside the `firebase-tools` development dependency.

## Still open

- Multi-factor authentication.
- Public authentication errors that stay generic when an account is missing, disabled, or waiting for approval, with the detail kept in the logs.
- Service identities with their own credentials, scopes, and rotation.
- A durable store for user records, and infrastructure kept in version control.
- End-to-end, security, and load tests.
