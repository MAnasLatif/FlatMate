# Architecture

How FlatMate is put together. What the product does, and the rules it enforces, are in the [SRS](SRS.md); the journeys through the app are in [USER-FLOWS.md](USER-FLOWS.md). Update this document when the structure changes.

## System overview

FlatMate has three parts: a mobile app, an API on Cloudflare, and a marketing website. The app and the API form the product. The website is separate and does not talk to the API.

```mermaid
flowchart LR
  subgraph Clients
    APP["Mobile app<br/>Expo / React Native"]
    WEB["Marketing website<br/>Next.js"]
  end

  subgraph Cloudflare
    API["Worker (Hono)<br/>Better Auth, authorization, money rules"]
    DB[("D1<br/>SQLite")]
    FILES["R2<br/>private photos"]
    HUB["Durable Objects<br/>WebSocket hub per topic"]
    QUEUE["Queue<br/>flatmate-push"]
    CRON["Cron Triggers"]
    MAIL["Email Service"]
  end

  PUSH["Expo push service"]
  STORES["Google Play / App Store"]

  APP -->|HTTPS, session cookie| API
  APP -->|WebSocket per topic| HUB
  APP -->|signed links| API
  API --> DB
  API --> FILES
  API -->|change events| HUB
  API -->|new notifications| QUEUE
  API -->|codes and invites| MAIL
  CRON --> API
  QUEUE -->|consumer in the same Worker| PUSH
  PUSH --> APP
  WEB -->|download links| STORES
```

## Where each responsibility lives

| Responsibility | Where | Notes |
|---|---|---|
| Screens, navigation, forms | `app/` | Presents data and collects input. Holds no authority over money or permissions. |
| Identity and sessions | Better Auth in the Worker (`api/src/auth/`) | Email and password, and Google sign-in. Sign-up, password reset and email change are confirmed with 6-digit codes sent through Cloudflare Email Service; changing email needs a code from both addresses (`/v1/me/email-change`). The app keeps the session cookie in SecureStore with `@better-auth/expo`. |
| Authorization | The Worker (`api/src/http/app.ts`, `api/src/authz/`) | Every apartment route resolves the caller's membership and role before reading or writing. A record outside the caller's apartments is reported as not found. |
| Financial operations | Services in `api/src/<feature>/service.ts` | Each write runs as one D1 batch behind the apartment's version guard: posting expenses, payments, reversals, offsets, adjustments, dispute resolution, deposits, simplification, settlement. |
| Split validation and rounding | `api/src/money/split.ts` | The app checks the form as it is filled in. The server decides, including splits by room (`api/src/rooms/split.ts`). |
| Receipts, proofs, evidence, photos | R2 (`api/src/files/`) | Private. The API checks type, size and the real image bytes on upload, and lists photos with links signed for an hour. |
| Scheduled work | Cron Triggers calling `api/src/jobs/` | Finalizing expenses and payments, closing settlement periods, repeatable charges, reminders, budget alerts, push receipts. Idempotent and timezone-aware. |
| Change events | `ApartmentHub` Durable Objects (`api/src/realtime/`) | One event for every visible change, on an apartment or user topic, with no data in it. The app's event router refetches. |
| Offline reading | Encrypted saved query cache on the phone (`app/src/lib/saved-cache.ts`) | A copy of what the user already loaded, never a source of truth. |
| Offline expenses | Encrypted queue on the phone (`app/src/lib/offline-queue.ts`) | Expenses added offline, sent on reconnect with their id as the request id. |
| Notifications | Created with each write (`api/src/events/record.ts`); delivered by the queue consumer through Expo | Push text is generic; in the app a red dot marks the record each one is about. Setup: `api/README.md`. |
| Invite emails | `/v1/apartments/:id/invite-emails` and Email Service | The API applies the daily limits and issues the code. |
| Public marketing pages | `web/` | Static content and store links. No user data. |

## The trust boundary

The mobile app runs on devices the project does not control, so it is treated as an untrusted client. It holds no secret: only the API's address. Anything that must be true (who may see a record, whether a split adds up, whether a member may add an expense) is enforced in the Worker, and the data itself is guarded by constraints and triggers in D1. Hiding a control in the UI is a convenience for the user and is never the security mechanism.

Secrets (`BETTER_AUTH_SECRET`, Google's client secret, the Expo access token) exist only as Worker secrets. Photo links are signed with a key derived from the auth secret.

## The financial model

Balances are never stored as a number that gets overwritten. They are derived from records that are added and never edited:

- An **expense** and its **revisions**: each change to the money is a new revision.
- **Payer contributions** record who funded it. There can be several.
- **Splits** record who owes which share.
- A **payment** records a transfer that one member claims to have made to another.
- A **dispute** or **payment objection** challenges a share or a claimed payment.
- **Offsets**, **adjustments** and **debt simplifications** record netting, corrections and agreed re-routing.

These produce **ledger entries** between pairs of members (`charge`, `charge_reversal`, `payment`, `offset`, `adjustment`, `transfer`), and every balance shown in the app can be traced back to them. Amounts are integers in minor units. Corrections are new linked entries, so closed periods stay auditable; triggers in D1 reject any update or delete of these records. The full model, with the kinds and statuses, is in [SRS section 5](SRS.md#5-money-and-the-ledger), and the rules for working on it are in [AGENTS.md](../AGENTS.md#money-and-ledger-rules).

## Writes and concurrency

D1 runs a batch of statements as one transaction, but has no row locks. Every write to an apartment goes through `writeApartment` (`api/src/lib/write.ts`):

1. Read the apartment's `version`.
2. The service reads what it needs, checks its rules and builds its statements.
3. The batch starts by inserting a guard row; a trigger aborts the whole batch if the version moved, then bumps it.
4. On a conflict nothing was applied, so the service runs again on fresh data, up to three times.

Writes to one apartment are therefore serialized, and every check holds at commit. Apartments never block each other. Retried submissions are recognized by their request ids, and the unique constraints that back them.

## Data in the app

The app has four layers, and data only moves through them in this order:

| Layer | Where | Job |
|---|---|---|
| Screen | `app/src/app/` | Renders the loading, empty, error, offline and content states. Never fetches. |
| Hooks | `features/<feature>/hooks.ts` | TanStack Query: cache keys, `useQuery` and `useMutation`, and which queries to refresh after a write. |
| Data access | `features/<feature>/api.ts` | Calls to the API through `api()`, turning responses into app types. |
| Infrastructure | `app/src/lib/` | The API and auth clients, the query client, configuration, errors, money, time, encrypted storage. |

Features are organized by domain (`auth`, `apartments`, `expenses`, `disputes`, `payments`, `settlement`, `recurring`, `notifications`, `deposits`, `inventory`, `rooms`, `debt-transfers`, `activity`, `sync` and others), with one-directional dependencies. When one feature adds a section to another's screen, the route composes them, so the feature that owns the screen does not import the other. The API is organized the same way.

**Reads** return figures computed on the server, such as balances, positions and what is still open of each expense. **Writes** each run as one transaction. A refused request answers `{ "error": "<code>" }` with a stable code such as `not_admin`, which the app turns into a sentence.

**Cache keys** group everything about one apartment's money under `['money', apartmentId]`, so a single invalidation after any financial change refreshes balances, lists and detail screens together. Apartment, member and settings data sit under `['apartments', apartmentId]`. Payments made into one of the user's accounts can come from several apartments, so they sit under `['account-payments', accountId]`. The offline queue's key is never saved with the cache.

## Event-driven sync

Every write that changes data another member, or the same user on another device, can see sends a change event. The app never polls.

- A write returns the activity it records; `commit` stores an `audit_events` row for each in the same batch, with the notifications it causes. After the commit it sends the change events: to `apartment:<id>` for the apartment's kinds, and to `user:<id>` for one person's own changes, such as being removed, a join request being answered, or a new notification.
- Each topic is one `ApartmentHub` Durable Object holding that topic's WebSockets with hibernation, so idle connections cost nothing. Opening a topic needs a session and, for an apartment, membership of it; someone who leaves or is removed is disconnected.
- An event names only the kinds of record that changed. The app's event router (`app/src/features/sync/changes.ts`) maps each kind to the cache keys it invalidates, in one table typed so that a new kind without a mapping fails the type check, and the data is refetched.
- A failed send never rolls back the write. After a reconnect, or when the app returns to the foreground, the router refreshes everything under its topics instead of trusting that no event was missed.

```mermaid
sequenceDiagram
  participant A as Member A's app
  participant W as Worker
  participant D as D1
  participant H as ApartmentHub (apartment:id)
  participant B as Member B's app
  A->>W: POST /v1/apartments/:id/expenses
  W->>D: one batch: guard, expense, splits, ledger entries, audit_events, notifications
  W-->>A: expense id
  A->>A: invalidate ['money', apartment]
  W->>H: broadcast { kinds: ["expense"] }
  H-->>B: change event over the WebSocket
  B->>B: event router invalidates ['money', apartment]
  B->>W: refetch
```

## Offline

The query cache is saved on the phone with `@tanstack/react-query-persist-client` in `expo-sqlite/kv-store`, encrypted with a random AES-256 key held in the device keychain, per user, for up to 7 days, and deleted at sign-out. It is restored behind the splash screen. Only successful queries are saved, and never signed image links.

Expenses added offline go into a separate encrypted queue (`app/src/lib/offline-queue.ts`, `app/src/features/expenses/offline-queue*.ts`). A sender mounted while signed in runs when the app starts online and on every reconnect from React Query's `onlineManager`, checks each expense against the current members, and posts it with its own id as the request id.

## Data isolation

Each apartment is its own tenant. Apartment-owned tables carry an `apartment_id`, and every route checks that the caller is a current member with the right role, or a former member reading what they were part of. Some data has stricter rules: receiving-account details (private unless shared), payments, offsets, adjustments and simplifications (their people and admins), notifications (their owner), and repeatable expenses (admins). The tests in `api/test/` call each route as members, former members and strangers.

## Environments

Development, staging and production each use their own Cloudflare account or resources, and their own configuration and secrets. Local development runs the Worker with `cf dev`, which simulates D1, R2, Durable Objects and Queues; the tests run it in workerd. Schema changes reach every environment the same way, through the migration files in `api/migrations/`, applied with `cf d1 migrations apply`.

## Repository structure

One repository with `app/` (Expo), `api/` (Cloudflare Worker), `web/` (Next.js) and `docs/` (SRS, architecture, user flows, testing). A feature usually changes the API and the app together, so one repository lets that happen in a single reviewed change. `app/`, `api/` and `web/` are independent npm projects with their own lockfiles; there is no workspace tool until they need to share code.
