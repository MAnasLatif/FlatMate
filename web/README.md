# FlatMate website

The public website for FlatMate, built with Next.js. It explains what the app does, sends visitors to Google Play and the App Store, and hosts the pages the stores require: the privacy policy, the terms of use and the account deletion instructions.

It is not a web version of the app. It has no sign-in, stores no user data, sets no cookies, and does not connect to the production database. If a web client for FlatMate is ever wanted, it will be a separate project.

## Pages

| Route             | What it is                                                                                                                        |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `/`               | Home: the example flat drawn as a metro map, how a cost travels, disputes, settling up, what FlatMate never does, the store links |
| `/features`       | Every feature, grouped as lines                                                                                                   |
| `/support`        | Common questions and the contact address                                                                                          |
| `/privacy`        | Privacy policy                                                                                                                    |
| `/terms`          | Terms of use                                                                                                                      |
| `/delete-account` | How to delete an account, what is deleted and what is kept (the URL Google Play asks for)                                         |

`sitemap.xml`, `robots.txt`, the web manifest, the icons and the social sharing image are generated from `src/app/`.

## Stack

- Next.js 16 with the App Router, statically rendered
- TypeScript in strict mode
- Plain CSS: design tokens in `src/app/globals.css`, one CSS module per component or page
- The Overpass font through `next/font`, self-hosted at build time
- Vitest for unit tests

The design system (the flat as a metro network) is recorded in [`../DESIGN.md`](../DESIGN.md), and the product facts the copy relies on in [`../PRODUCT.md`](../PRODUCT.md).

## Running it

```sh
cd web
npm install
npm run dev
```

Then open http://localhost:3000. To use another port, run `npx next dev -p 3100`.

## Configuration

Copy `.env.example` to `.env.local` only when you need to change a default:

| Variable               | Default                          | Purpose                                                                                                              |
| ---------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_SITE_URL` | `https://flatmate.anaslatif.dev` | The site's public address, used for canonical links, the sitemap and sharing images. Set it for preview deployments. |

Store links, the contact address and the policy date live in `src/lib/site.ts`. When the app is published, set `stores.googlePlay` and `stores.appStore` there and the "coming soon" signs become real links.

## Deploying

The site is deployed on Vercel at `flatmate.anaslatif.dev`:

1. Import the GitHub repository in Vercel and set the **Root Directory** to `web`. Vercel detects Next.js.
2. Add the domain `flatmate.anaslatif.dev` in the project's Domains settings, and create the CNAME record Vercel shows at the DNS provider for `anaslatif.dev`.
3. Pushes to `main` deploy to production; pull requests get preview deployments.

## Scripts

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

## Rules specific to this folder

- Pages are statically rendered, load fast and score well on Core Web Vitals.
- Semantic HTML, keyboard navigation, visible focus and readable contrast in light and dark.
- Every page has a title, a description and a canonical URL.
- Only `NEXT_PUBLIC_` variables reach the browser, and they are public. No secrets here.
- Claims about the app must match what it really does. Check the [requirements](../docs/SRS.md) when describing features, and never imply that FlatMate moves money or verifies bank transfers. The example flat on the home page is labelled as made up; no testimonials, ratings or download counts exist, so none are shown.

The general engineering rules are in [AGENTS.md](../AGENTS.md).
