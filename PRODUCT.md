# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

This record covers the public website in `web/`. The product itself is the FlatMate mobile app (Android first, iOS from the same codebase); its requirements live in `docs/SRS.md`, which wins over anything here.

## Stack

Next.js (App Router) and TypeScript in strict mode, as `web/README.md` sets. Hosted on Vercel at `flatmate.anaslatif.dev`. Pages are statically rendered. The site has no accounts, stores no user data and never connects to the production database.

## Users

- **People who share a flat**, anywhere in the world: students, young professionals, friends and other shared-living groups. They arrive tired of a spreadsheet or a group chat that no longer adds up, and want to know whether FlatMate keeps the record straight between them. They decide whether to install it.
- **The flatmate who was sent a link** by the person setting up the apartment, checking what they are being asked to join.
- **Store reviewers and careful users** who need the privacy policy, terms, account deletion instructions and a contact address.
- **Developers** who may self-host or contribute to the open-source project.

## Product Purpose

FlatMate helps people who share a flat record shared costs, split them fairly, see who owes whom, raise disagreements and settle up each month. One person can belong to several apartments, each fully separate. Success for the website: a visitor understands what FlatMate does and does not do, trusts it, and installs the app; a reviewer finds every required policy page.

## Positioning

A shared-expense ledger built around how flatmates actually disagree and settle:

- **Accepted by default, objectable for a window.** Nobody has to click Accept. An affected member can object within a set window (7 days by default), which opens a dispute and holds only what it affects.
- **Every balance is explainable.** Balances come from records that are added and never edited; corrections are new linked entries.
- **Statuses mean what they say.** Recorded, provisional, disputed and final stay distinct.
- **It never moves money.** Members pay each other outside the app and record it. A recorded payment is a claim, not proof of a transfer.
- **Open source and self-hostable**, under the MIT licence.

## Operating Context

Flatmates add expenses as they happen (groceries, rent, utilities), often offline, and settle once a month on a settlement day the apartment chooses. Rent and other fixed bills repeat automatically; variable bills such as electricity wait for the real figure. Payments happen outside the app (bank transfer, wallet, cash) and are then recorded.

## Capabilities and Constraints

Confirmed capabilities, all built (SRS phases 0 to 3):

- Several apartments per person, each with its own members, currency, time zone and settlement day. Joining with a code needs an admin's approval.
- Expenses split equally, by percentage or by fixed amounts, with members excluded and more than one payer. Receipts attached as photos.
- Balances per person and per pair, traceable to the expenses behind them.
- Objection windows and disputes; disputed amounts are held, the rest stays payable.
- Payments recorded with optional reference and proof; the recipient can object. Unobjected payments become "confirmed by app policy", never bank-verified.
- Netting and debt simplification, always explicit and agreed.
- Monthly settlement with carry-forward, PDF statements, budgets, quick-adds, spending comparison.
- Repeatable expenses, unpaid bills with a collector, security deposits, shared inventory, rooms and splits by room and time lived there.
- Works offline for reading, queues expenses added offline, updates live without refresh.
- Push notifications that never carry names, amounts or account details.

Constraints and terminology:

- Never imply FlatMate moves money, holds money, connects to banks or verifies transfers.
- Use the app's words: *you owe*, *you'll receive*, *provisional*, *disputed*, *final*, *apartment*, *flatmate*.
- One currency per apartment, no conversion.
- English only for now.

Undecided:

- **Store availability.** The app is not yet on Google Play or the App Store. The site says so plainly ("coming soon") and links nowhere until store URLs exist.
- **Account deletion in the app** is not built yet (GitHub issue #42). Until then, deletion is requested by email.
- **Legal jurisdiction** for the terms has not been chosen; the policies avoid jurisdiction-specific claims until it is.

## Brand Commitments

- Name: **FlatMate**. Store identifier `dev.manaslatif.flatmate`.
- Logo mark: house with three people, in `app/assets/images/logo-mark.png` and `logo-mark-dark.png`; app icon `app/assets/images/icon.png`.
- Published by **anaslatif.dev**. Public contact: **contact@anaslatif.dev**.
- Voice: plain, calm, exact. Short sentences, no hype, no promises the app does not keep.
- Licence: MIT. Source: https://github.com/MAnasLatif/FlatMate.

## Evidence on Hand

- The product itself, which can be shown truthfully through its real screens and real behavior.
- No users, testimonials, reviews, ratings, download counts, press or case studies exist yet. Never invent them.

## Product Principles

1. Say exactly what the app does, and what it does not. Trust is the product.
2. Show the mechanism (accepted by default, objection window, explainable balances), not adjectives.
3. Every required page is easy to find: privacy, terms, account deletion, support.
4. Fast and readable on a mid-range phone, which is where most visitors arrive from.

## Accessibility & Inclusion

WCAG 2.2 AA: semantic HTML, keyboard navigation, visible focus, readable contrast in light and dark, respects reduced motion. Copy in plain English that translates well.

## Data facts for the policies

What the app processes, from the code and SRS:

- Account: email, display name, optional profile photo; sign-in by email and password or Google.
- Apartment records: expenses, splits, payments, disputes, deposits, inventory, rooms, comments; receipt and payment-proof photos in private storage behind signed URLs.
- Receiving accounts (bank or wallet title and number), private unless the owner shares them with an apartment.
- Push tokens for notifications; notification preferences.
- Processors: Cloudflare (the API on Workers, database on D1, photos on R2, live updates, and the sign-in and invite emails through Email Service), Expo push service with Firebase Cloud Messaging and Apple Push Notification service, Google for Google sign-in.
- No analytics, advertising or tracking SDKs in the app. No data sold.
- PDF statements are generated on the phone and not stored on a server.
