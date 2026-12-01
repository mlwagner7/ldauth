# ldauth

This is a front door for an application.

A person picks a username and a password. Firebase keeps the password. Redis keeps the notebook that says who the person is, whether they are allowed in, and whether they are a normal user or an administrator. A Firebase account by itself is not permission to enter.

The original homework is the API. It works without the website. The website, the waiting list, and the administrator buttons are extras.

Two addresses are planned, and neither has been turned on from this workspace:

- Door: `https://ldauth.mattwagner.ca`
- Website: `https://ldauthui.mattwagner.ca`
- Door description: `https://ldauth.mattwagner.ca/docs`

How the pieces fit, how a request moves, and what is left for a real deployment are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). What keeps people out is in [docs/SECURITY.md](docs/SECURITY.md).

## Tools

Node.js 26 runs the door. TypeScript checks it. Express hears HTTP. The Firebase Admin SDK creates people and ID tokens. The token carries a `role` claim. Identity Toolkit checks passwords, because the Admin SDK cannot. Redis stores users, locks, and rate limits, and this API reads Redis before it allows a request. Zod checks settings and forms. Pino writes logs and hides secrets. Helmet adds safety headers. Swagger describes the API. Vitest and Supertest test it. React, Vite, React Router, and Material UI are the website. Docker builds two images. GitHub Actions checks `dev` and deploys `main` when Google Cloud settings exist.

## Start locally

You need Node.js 26, npm, Docker, and a JDK for the pretend Firebase.

```bash
npm ci
copy .env.example .env
docker compose up -d redis
npm run emulators
```

In another terminal, `npm run dev`. In a third, `npm run dev:frontend`.

The website is `http://localhost:5173`. The API is `http://localhost:3000`. Swagger is `http://localhost:3000/docs`.

Create the first administrator in a real terminal. It asks for the password so the password is not saved in command history:

```bash
npm run create-admin
```

For this example only, against the local emulator:

```bash
npm run seed-demo-admin
```

That creates `root.admin` / `root@example.com` with the password `Correct horse battery 1!`. It refuses to run in production or against a remote Firebase host. The Auth emulator is given the same password policy as Firebase: 12 characters, an uppercase letter, a lowercase letter, a number, and a special character. Sign-in does not force an existing password to change.

```bash
npm test
npm run build
```

Integration tests refuse to run unless Redis and the Auth emulator are on this machine.

## Try the API

A successful registration or login answers HTTP 200. The homework asked for 200.

```bash
curl -s -X POST http://localhost:3000/api/v1/users \
  -H "content-type: application/json" \
  -H "x-internal-service-key: replace-with-a-local-development-key" \
  -d "{\"username\":\"ada.lovelace\",\"password\":\"Correct horse battery 1!\"}"
```

```bash
curl -s -X POST http://localhost:3000/api/v1/auth/login \
  -H "content-type: application/json" \
  -H "x-internal-service-key: replace-with-a-local-development-key" \
  -d "{\"username\":\"ada.lovelace\",\"password\":\"Correct horse battery 1!\"}"
```

A new person is `pending` and has the role `user`. Login then answers 403 until an administrator says yes. A successful login returns an ID token with the role claim and sets an HTTP-only refresh cookie. A wrong password answers 401. `POST /api/v1/auth/validate` checks a bearer token for a future application and says whether the role claim is behind Redis. Swagger lists the other routes.

## What was checked

These commands were run in this workspace: `npm run typecheck`, `npm run lint`, `npm test` (32 unit tests and 12 integration tests against local Redis and the Auth emulator), `npm run build`, `npm audit --audit-level=high`, and Docker builds of `ldauth-api:local` and `ldauth-ui:local`. The website was also clicked through by hand. `npm audit` still reports 13 moderate findings, all inside the `firebase-tools` development dependency.

`private/INTERVIEW_PREPARATION.md` is local notes. Git and Docker leave it out.
