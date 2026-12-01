# Architecture

There is one box of source code and two things you can run.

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

The website is a pile of files that Nginx hands out. The door is an Express program. They are not the same program, and they do not share a cookie jar. The browser calls the door directly and says "please include my sticker."

## Service layout

Each layer has one job.

| Layer      | What it does                                                                                   | What it must not do                  |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------ |
| Route      | Names the URL and the order of checks                                                          | Decide the business outcome          |
| Middleware | Gives the request an id, checks headers, CORS, the handshake, the sticker, and the speed limit | Design Redis keys                    |
| Controller | Reads the form, picks the HTTP status, sets cookies                                            | Call Firebase or Redis               |
| Service    | Registers, logs in, approves, and recovers passwords                                           | Read the Express request or response |
| Repository | Owns Redis keys and the locked scripts                                                         | Decide who is allowed to register    |
| Provider   | Owns the Firebase Admin SDK and the password check                                             | Store the application role           |

`createRuntime` in `backend/src/composition.ts` connects to Redis once, builds the Firebase helper and the notebooks, and hands them to the services. Tests build the same services with fake notebooks or with the real local ones.

"Service" here means the cook inside one program. It does not mean a separate tiny website.

## Identity and authorization

Firebase owns the password, the hidden form of the password, the "email is verified" flag, the session sticker, and the reset email.

Redis owns the application card:

- `ldauth:user:{id}` the card itself
- `ldauth:username:{normalized}` "this name is taken"
- `ldauth:firebase:{uid}` "this Firebase person is this card"
- `ldauth:email:{email}` "this email is taken"
- `ldauth:users` the set of all ids
- `ldauth:reservation:username:{normalized}` a short hold while registration is in progress
- `ldauth:admin:active-count` how many active administrators exist
- `ldauth:ratelimit:{bucket}` a counter that expires
- `ldauth:csrf:{id}` a hash of a handshake token

The person cards do not expire. A Redis that keeps them must save them to disk and must not throw them away to free memory. The Redis used on a laptop does not save to disk, because it is only for practice. The production worker pool does not save to disk either. Its disk disappears on restart, and the cards go with it.

Usernames ignore capital letters. `Ada.Lovelace` is what people see. `ada.lovelace` is the lookup key. Passwords are not trimmed and are not changed. Firebase decides whether a password is acceptable. This project requires at least 12 characters, an uppercase letter, a lowercase letter, a number, and a special character. Spaces count. Sign-in does not force an old password to change. When Firebase rejects one, this program shows Firebase's reason. The local Auth emulator uses that same policy.

If there is no real email, the address becomes `{username}@internal.ldauth.invalid`. The ending `.invalid` is reserved so it cannot be a real person's mailbox. A real signup cannot use that ending. The fake address exists so Firebase can check the password. API answers hide it.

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

The hold is "write this name only if nobody has it," and it lasts 120 seconds. The final script refuses to write if the hold belongs to someone else, or if the name, email, or Firebase id is already used. For a normal signup the script writes `role=user` and `status=pending` even if the caller tried to sneak in another role.

The first administrator uses the same script with a special flag. The script creates an active admin only when the counter is zero, then adds one to the counter.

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
    API-->>Client: 403 and no token
  else Account is active
    API->>Firebase: Write the role claim, then mint an ID token
    API-->>Client: 200, the ID token, and a host-only refresh cookie
  end
```

An unknown name and a wrong password get the same 401 message. A waiting or denied person gets 403 only after the password was right, so the website can show the waiting page. A wrong password does not tell you whether the name exists. The ID token is a Firebase JWT. Its `role` claim is `user` or `admin`, copied from Redis at the moment the token is minted.

## Protected administration

```mermaid
sequenceDiagram
  participant Browser
  participant API
  participant Firebase
  participant Redis

  Browser->>API: Bearer token, origin, and CSRF token
  API->>Firebase: verifyIdToken with revocation check
  API->>Redis: Load user by Firebase UID
  API->>API: Require active admin
  API->>Redis: Run the requested script
  API-->>Browser: 200 or 403 or 409
```

Every protected request asks Firebase "is this token real and not cancelled?", then Redis "who is this?", then "are they active?", then "are they an admin?". The role on the token is not the role this API obeys. Redis is. If Firebase or Redis cannot be asked, the answer is 503. The program does not shrug and let the person in.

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

Fake addresses skip the mailbox check. Real addresses do not.

```mermaid
sequenceDiagram
  participant Admin
  participant API
  participant Firebase
  participant Redis

  Admin->>API: PATCH role
  API->>Redis: Change role unless this is the last active admin
  API->>Firebase: Write the new role claim
  Note over Redis: The next request to this API reads the new role
  API-->>Admin: Updated user or 409
```

The role script and the status script update the admin counter in the same step as the card. Two demotions at the same moment cannot both succeed if that would leave zero administrators.

## Sessions, CSRF, and trust boundaries

Browser login returns a Firebase ID token and sets a cookie named `ldauth_refresh`. The ID token is what the website sends on later requests, in the `Authorization: Bearer` header. The page keeps that token in memory. It is not written to `localStorage`. The refresh cookie is the long-lived secret. JavaScript on the page cannot read it. It has no `Domain`, so it stays on the door's address. Production also marks it `Secure`, which means "only over HTTPS." `SameSite=Lax` lets the website subdomain send it, because both names are in the `mattwagner.ca` neighborhood. A website outside that neighborhood does not get the cookie on a cross-site form post.

The ID token expires after about an hour. `POST /api/v1/auth/refresh` trades the refresh cookie for a new ID token. If Redis has a newer role, that call writes the claim and the new token carries it. An old token keeps the role it was born with. `POST /api/v1/auth/validate` is the illustration for another application: send the bearer token, and the answer is `{ valid, role, roleChanged }` or `{ valid: false }`. `role` is the Redis role. `roleChanged` means the claim on that token is behind Redis. Nothing calls that route yet, and this API does not push a notice when a role changes.

The handshake cookie `ldauth_csrf` only stores a random id. Redis stores a hash of the real token. The raw token comes back in the JSON answer and the website remembers it. The website cannot read the door's cookies, so the older "put the same secret in two cookies" trick does not work here. The validate route does not use that handshake, because a future caller would not have the browser cookie.

Internal programs send `X-Internal-Service-Key`. That header skips the browser origin check and the handshake. It does not make the caller an administrator. `POST /api/v1/users` requires the key. Browser signup is a different URL.

Sign-out throws away the refresh cookie and tells Firebase to cancel that person's refresh tokens. The next check asks Firebase to honor cancellations. A copied ID token fails after that. Cancellation covers every Firebase session for that person, not one browser. If the cancellation call fails, the cookie is still thrown away and the answer is 503.

## Errors, logging, and lifecycle

Expected problems become an `ApplicationError` with a short code, a sentence a caller can read, and the request id. Bad form data lists the fields and does not repeat the values the person typed. A surprise bug is 500. Redis or Firebase being down is 503.

Logs hide passwords, cookies, tokens, and the internal key. Administrator changes write a log line with `audit: true`, who did it, who it was done to, the old value, the new value, the time, and the request id. That log line is the audit record for this exercise.

`GET /health` answers with `{ "live": true, "ready": true }` when the process is up and Redis answers. If Redis does not answer, the status is 503 and the body is `{ "live": true, "ready": false }`. The check pings Redis and does not call Firebase.

The server listens on `0.0.0.0`. On `SIGINT` or `SIGTERM` it stops accepting requests and then closes Redis.

## Scaling and trade-offs

You can run more copies of the door. They share one Redis and one Firebase project. Speed limits and username locks stay correct because they live in Redis. Each protected request asks Firebase whether the ID token was cancelled. That extra call is the price of sign-out that the server can enforce.

The shape is one door program plus one static website. It does not invent its own password storage, its own JWT, a two-database transaction, or a big permission system. The leftover risk is that Firebase and Redis can disagree.

## Who may do what

There are two name tags: `user` and `admin`. There are three states: `pending`, `active`, and `denied`. Everyone starts as a waiting user. The client cannot pick a role or a status. A waiting or denied person cannot use protected routes. An active user can see their own card. An active administrator can list people, say yes, say no, and change name tags.

A browser signup with a real email must be verified in Firebase before approval. An internal account with no email gets `{username}@internal.ldauth.invalid`. That address is not a mailbox. Those accounts can be approved without email, and they cannot reset a password alone. Password recovery works only for a real email, and the answer always sounds the same. Firebase finishes the reset on its own page.

The last active administrator cannot be demoted or denied. The Redis script checks the admin counter and the card together.

## If registration gets stuck

Firebase and Redis cannot be written in one motion. Registration holds the username, creates the Firebase person, then writes the Redis card.

If Firebase creation fails, the hold is released. If the Redis write fails, the program deletes the Firebase person only when the email still matches and Redis does not already point at that person. If that delete cannot be confirmed, both leftovers stay and a log line says `registration_requires_recovery` plus the Firebase id.

To clean it up, compare that id in the Firebase console with `ldauth:reservation:username:*` and `ldauth:firebase:*`. Delete the Firebase person only when no Redis card points at them. Then delete the matching reservation key.

## Deployment

`backend/Dockerfile` builds the door and runs it as the `node` user. `frontend/Dockerfile` builds the website and Nginx serves it on port 8080. Express does not serve the website.

Cloud Run services `ldauth` and `ldauthui` are the live hosts for `https://ldauth.mattwagner.ca` and `https://ldauthui.mattwagner.ca`. Leave every other `mattwagner.ca` name alone. Redis should be its own database that remembers data. The worker pool used now does not remember data across a restart. Secret Manager holds the Redis address, the internal service key, and the Firebase API key. Production uses the Cloud Run service account to talk to Firebase. GitHub proves who it is to Google without a long-lived Google key in this repository.

`.github/workflows/deploy.yml` runs after a push to `main`. If the Google Cloud settings are missing, the job says so and skips deployment instead of failing. When they are present, it builds both images, deploys both services, and checks `/health` plus the website. Send traffic back to an older revision with:

```bash
gcloud run services update-traffic ldauth --region REGION --to-revisions REVISION=100
gcloud run services update-traffic ldauthui --region REGION --to-revisions REVISION=100
```

Work is committed on `dev` and reaches `main` through a pull request. Keep the separate commits when merging.

## Later

These are not built: administrator MFA, leaked-password screening, anomaly detection, secret rotation, per-device sign-out, a key per internal caller, more than two roles, an automatic Firebase/Redis cleaner, an audit store and history page, Redis backup and failover, disaster-recovery drills, paging, tracing, Terraform, browser automation, load tests, a hired security test, automatic rollback, and administrator password reset for accounts that have no mailbox. This exercise can be deployed carefully. It is not a formally audited identity product.
