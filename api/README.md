# FlatMate API

The backend of FlatMate: one Cloudflare Worker written with [Hono](https://hono.dev), on Cloudflare's developer platform.

| Piece                                                             | Cloudflare product                         | Binding        |
| ----------------------------------------------------------------- | ------------------------------------------ | -------------- |
| HTTP API and sign-in ([Better Auth](https://www.better-auth.com)) | Workers                                    | —              |
| Every record                                                      | D1 (SQLite)                                | `DB`           |
| Receipts, payment proofs, dispute evidence, profile photos        | R2, private                                | `FILES`        |
| Live change events to phones                                      | Durable Objects with WebSocket hibernation | `HUB`          |
| Push delivery to Expo                                             | Queues                                     | `PUSH_QUEUE`   |
| Sign-in codes and invite emails                                   | Email Service                              | `EMAIL`        |
| Brute-force limit on join codes                                   | Rate limiting                              | `JOIN_LIMITER` |
| Finalizing, settlement, reminders, repeatable bills               | Cron Triggers                              | —              |

The configuration is `cloudflare.config.ts`, used by the [`cf` CLI](https://developers.cloudflare.com/cf/). There is no Wrangler file.

## Local development

You need Node.js 22.23 or later.

```sh
cd api
npm install
cp .dev.vars.example .dev.vars    # set BETTER_AUTH_SECRET to 32 or more random characters
npm run dev
```

`npm run dev` serves the API with local D1, R2, Durable Objects and Queues. Apply the schema to the local database with `npx cf d1 migrations apply <database id> --local`; `cf` takes the database's ID, not its name, so create the database first (see [Deploying](#deploying), step 2). The tests need none of this: each run starts from a fresh database with every migration applied. Point the app's `EXPO_PUBLIC_API_URL` at it with an address the phone can reach, such as your computer's LAN address.

| Command                          | What it does                                                           |
| -------------------------------- | ---------------------------------------------------------------------- |
| `npm run dev`                    | Run the Worker locally                                                 |
| `npm run lint` / `npm run check` | Generate binding types, then format check, lint and type check (Vite+) |
| `npm run typecheck`              | Type check only                                                        |
| `npm test`                       | The tests, in workerd, against a fresh D1 with every migration applied |
| `npm run format`                 | Format                                                                 |
| `npm run deploy`                 | Build and deploy (see [Deploying](#deploying))                         |

Run `node scripts/auth-schema.mjs` to print the SQL Better Auth needs; `migrations/0001_auth.sql` was made from it.

## Layout

```
api/
├── cloudflare.config.ts   Worker, bindings, crons and the queue consumer
├── migrations/            D1 schema, applied in order; never edit one already deployed
├── src/
│   ├── index.ts           Routes, error handling, the cron and queue handlers
│   ├── http/              Session check, apartment membership middleware, shared request schemas
│   ├── authz/             Who may do what in an apartment
│   ├── auth/              Better Auth options (email codes, Google, Expo)
│   ├── lib/               D1 access, the version-guarded write, time zones, codes, errors
│   ├── events/            Activity rows, notifications and change events for each write
│   ├── money/             Splits, apportioning and matching debts (SRS 5.2)
│   ├── ledger/            Balances, obligations, adjustments
│   ├── <feature>/         service.ts (rules and SQL) and routes.ts (validated HTTP) per feature
│   ├── files/             R2 uploads and signed links
│   ├── notifications/     Push text and delivery through Expo
│   ├── realtime/          The ApartmentHub Durable Object and its WebSocket route
│   └── jobs/              Scheduled work
└── test/                  Vitest tests, one file per feature
```

## Rules specific to this folder

- **Authorization is in the Worker.** D1 has no row-level security. Every route under `/v1` needs a session, and every apartment route resolves the caller's membership first (`asMember`, `asAdmin`, `asHistory`). A record looked up by id is checked against the caller's apartments, and anything they may not see is reported as not found.
- **Writes to an apartment go through `writeApartment`.** It reads the apartment's `version`, lets the service read what it needs and build its statements, and commits them in one D1 batch behind a guard row; if another write landed in between, nothing is applied and the service runs again on fresh data. This replaces Postgres row locks, so a check made while building still holds when the batch commits. Scheduled jobs use it too.
- **Every write records its activity.** A write returns `events`; `commit` adds an `audit_events` row for each, the notifications it causes (`src/events/record.ts`), and after the commit sends change events (kind only, never ids or amounts) and queues pushes.
- **Money is integer minor units**, split with `src/money/split.ts`. The ledger, revisions, splits, payers, payments, offsets, adjustments and deposit actions are immutable: SQLite triggers reject updates and deletes.
- **D1 limits:** a batch is one transaction; keep a request well under 1,000 queries; a GLOB pattern can be at most 50 bytes.
- **Error codes are an interface.** A refusal is `{ "error": "<code>" }` with a meaningful status; the app maps codes to sentences, so do not rename one without changing the app.
- **Email change is only `/v1/me/email-change`**, which checks codes from both addresses. Better Auth's direct change-email endpoints are closed in `src/index.ts`.

## Deploying

Steps that change a Cloudflare account. Read each command before running it, and use one account per environment.

1. Sign in: `npx cf auth login`.
2. Create the resources named in `cloudflare.config.ts`, with locations near your users:

   ```sh
   npx cf d1 create --name flatmate --primary-location-hint apac
   npx cf r2 buckets create --name flatmate-files --location-hint apac
   npx cf queues create --queue-name flatmate-push
   ```

3. Apply the schema: `npx cf d1 migrations apply <database id> --dir migrations`.
4. Onboard the sender domain of `EMAIL_FROM` in Email Service (Email > Email Sending in the dashboard) and wait until it is verified. Until then, sign-up and reset codes cannot be sent.
5. Check `domains`, `PUBLIC_URL` and `EMAIL_FROM` in `cloudflare.config.ts`: the API's custom domain (production uses `api.flatmate.anaslatif.dev`, whose zone must be in the same account), its public address, and the sender. Local development sets its own `PUBLIC_URL` in `.dev.vars`.
6. Deploy with the secrets, from a file you keep outside the repository:

   ```sh
   npx cf deploy --secrets-file ../flatmate-secrets.env
   ```

   | Secret                                     | What it is                                                                                                              |
   | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
   | `BETTER_AUTH_SECRET`                       | 32 or more random characters (`openssl rand -hex 32`). Changing it signs everyone out.                                  |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in. The authorized redirect URI is `<PUBLIC_URL>/api/auth/callback/google`. Leave empty to turn Google off. |
   | `EXPO_ACCESS_TOKEN`                        | Only if enhanced push security is on for the Expo project.                                                              |

7. Set the app's `EXPO_PUBLIC_API_URL` to `PUBLIC_URL` for that environment, as EAS environment variables (see [app/README.md](../app/README.md)).

Migrations must stay compatible with the app versions already on phones, because a mobile release cannot be rolled back at once. D1 Time Travel restores a database to any minute of the last 30 days; plan a data change's reverse path before running it.

## Push notifications

How push reaches phones is in [SRS section 6](../docs/SRS.md#6-notifications). Every new notification becomes a message on the `flatmate-push` queue; the consumer sends it to each of the person's devices through Expo, retries what Expo could not take, and keeps Expo's tickets, which the 15-minute cron checks for receipts. Muted groups, notifications over a day old and people without a device are skipped.

Expo delivers to Android through Firebase Cloud Messaging, so Android needs a Firebase project. FlatMate uses nothing else from Firebase.

1. In the [Firebase console](https://console.firebase.google.com), create a project and add an Android app with the package name `dev.manaslatif.flatmate` (it must match `android.package` in `app/app.config.ts`). Download `google-services.json` and save it as `app/google-services.json`; git ignores it.
2. Under **Project settings > Service accounts**, generate a private key. **It is a secret**: keep it out of the repository.
3. From `app/`, run `npx eas-cli@latest credentials`, choose Android, the build profile, **Google Service Account**, then **Push Notifications (FCM V1)**, and upload the key. EAS keeps it; delete your local copy.
4. Give builds the Firebase file: `npx eas-cli@latest env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment development`, and for local tooling add `GOOGLE_SERVICES_JSON=./google-services.json` to `app/.env`.
5. Rebuild the development build (`npx eas-cli@latest build -p android --profile development`) and install it.

To try it, sign in on the phone and allow notifications, then from a second account in the same apartment add an expense that includes the first person. The push arrives within seconds.

iOS uses the same API and Expo service with an Apple Push Notifications key, set up with `npx eas-cli@latest credentials` for iOS (a paid Apple Developer account is needed).

### Troubleshooting

See what happened to recent notifications:

```sh
npx cf d1 query <database id> --sql "select type, push_status, push_attempts, push_error, created_at from notifications order by created_at desc limit 20"
```

| Status    | Meaning                                                                                                     |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `pending` | Waiting in the queue. Still pending after a minute: check the queue consumer in the Worker's logs.          |
| `sent`    | Expo accepted it for at least one device.                                                                   |
| `failed`  | Expo refused it; `push_error` has the code, and the queue retries up to five times.                         |
| `skipped` | `no_device`, `muted`, `expired`, or `DeviceNotRegistered` (the app was uninstalled; its token was deleted). |

- **`InvalidCredentials`** or **`MismatchSenderId`** in the logs (`push credentials rejected`): the FCM key in EAS is missing, or comes from a different Firebase project than `google-services.json`. Upload the right key and rebuild.
- **`no_device` for someone with the app:** they refused the notification permission or use Expo Go.
- **No reminder arrives:** reminders go out from 09:00 in the apartment's time zone, only when the apartment has them on and the bill is unpaid with a due date in the window.

Live logs: `npx wrangler tail flatmate-api` (the `cf` CLI does not tail yet).
