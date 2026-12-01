# Security

The website is a helper. The API is the guard. Hiding a button in React does not keep someone out.

## Two callers

Browsers call the public routes. They must send an allowed `Origin` and a CSRF token on changes. The token comes back in JSON. Redis stores only its hash. Sign-in returns a Firebase ID token and sets an HTTP-only refresh cookie named `ldauth_refresh`. That cookie has no `Domain` and is `SameSite=Lax`, so it stays on the API host. The ID token is kept in memory and sent as `Authorization: Bearer`. It is not put in `localStorage`.

Internal programs send `X-Internal-Service-Key`. That header skips the browser checks. It does not make an administrator, and it does not skip the waiting list. `POST /api/v1/users` requires the key. One shared key cannot tell callers apart.

## Firebase

The Firebase API key stays on the server. Production authenticates to Firebase with the Cloud Run service account. A downloaded private key is used only outside production, and only when the Auth emulator is not running. The website has no Firebase client. Local development uses the Auth emulator, and startup rejects an emulator host that is not `localhost`, `127.0.0.1`, or `host.docker.internal`. Production refuses to start if the emulator is set or if cookies are not secure.

The Admin SDK cannot check a password. The API calls `accounts:signInWithPassword`, writes the Redis role onto the Firebase user as a custom claim, then mints an ID token that contains that claim. The ID token is returned to the caller. The refresh token is not. A token is minted only after Redis says the account is active. A Firebase user with no active Redis card is not allowed in. This API still reads Redis on every protected request, so a demotion or denial applies here on the next call even while an old token still shows the previous role. Sign-out cancels refresh tokens, and the next check rejects an ID token from before that cancellation. `POST /api/v1/auth/validate` lets another application ask whether a token is currently valid and whether its role claim is behind Redis. That route is an illustration. No other application is connected to it.

Firebase decides whether a password is acceptable. This project requires at least 12 characters, an uppercase letter, a lowercase letter, a number, and a special character. Spaces count. Sign-in does not force an existing password to change. This API does not add a different rule, and it does not trim the password. When Firebase rejects a password, the API shows Firebase's reason. The local Auth emulator is given that same policy. People without a real email cannot reset a password themselves. Forgot-password returns the same sentence whether or not the account exists.

## Redis

Redis is the source of truth for the person, the role, and the status. Important keys do not expire. Username reservation, the final write, and the last-administrator rule are Lua scripts, so two requests cannot pass a check and then both write. Passwords are not stored. If Redis is down, the answer is 503.

## Other controls

Login, registration, recovery, refresh, token validation, and CSRF issuance are rate limited in Redis. Refresh and token validation each have their own counter and use the same maximum and window as login. The counter expires, so a crash cannot leave a permanent lock. A taken username returns 409. A bad login uses one message for an unknown name and a wrong password.

`npm run create-admin` reads the password from a hidden prompt. `npm run seed-demo-admin` creates the example administrator only against the local emulator. There is no public URL that creates an administrator. Demoting or denying the last active administrator returns 409 and changes nothing. After a demotion, the next admin request returns 403.

Logs hide passwords, cookies, tokens, and the internal key. Administrator changes are structured log lines. They are not a separate audit database.

`GET /health` reports `live` and `ready`. A Redis failure is 503 with `ready: false`.

No one has been hired to attack this. The API and the portal run on Cloud Run at `https://ldauth.mattwagner.ca` and `https://ldauthui.mattwagner.ca`. The Redis address, the internal service key, and the Firebase API key are in Secret Manager. Redis is a separate Cloud Run worker pool with an ephemeral disk, so a restart drops the stored records. This page is not a compliance claim.
