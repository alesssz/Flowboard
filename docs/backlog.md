# Backlog

Work that is known and waiting: bugs, interface fixes, features, API and data changes, tooling, docs. One entry per point, each small enough to be picked up and finished on its own, with what is wrong (or missing), where, the options and the one recommended.

The [Roadmap](#roadmap), at the end, lists the directions; a direction becomes entries here once it is cut into pieces that can be done one at a time.

## Contents

- [How this page works](#how-this-page-works)
  - [Template](#template)
- [Tooling (OPS)](#tooling-ops)
  - [OPS-1 Resetting the data covers neither file storage nor production](#ops-1-resetting-the-data-covers-neither-file-storage-nor-production)
  - [OPS-2 A sign-in test runs close to Vitest's time limit](#ops-2-a-sign-in-test-runs-close-to-vitests-time-limit)
  - [OPS-3 Flowboard cannot be deployed yet](#ops-3-flowboard-cannot-be-deployed-yet)
- [Roadmap](#roadmap)

## How this page works

- **One point, one branch** from `main` (`fix/…`, `feat/…`, `chore/…`, `docs/…`); several small points may share one.
- **Done means deleted.** The branch that does a point removes its entry in the same commit. What the change did is told by the commit and by the docs it touched, not here.
- **IDs are never reused.** Each entry has an area prefix and a number (`UI-5`, `API-2`), kept for good. Each area counts on its own; the next number is one above the highest ever used in that area (`git log -S "UI-" -- docs/backlog.md` finds deleted ones).
- **Areas** appear with their first entry and go when they empty:

  | Prefix | Area |
  |---|---|
  | `UI` | Web app: layout, interaction, accessibility |
  | `FEAT` | New features, or changes to what an existing one does |
  | `API` | Server: routes, services, performance |
  | `DATA` | Database: schema, migrations |
  | `OPS` | Tooling, CI, deployment, dependencies |
  | `DOCS` | Documentation |

  A point that touches several areas goes where most of the work is.
- **Priority** is high (broken, or in the way), medium (worse than it should be) or low (polish). Within an area entries are in the order they were added.

### Template

```markdown
### UI-n Short statement of the problem

**Priority:** high | medium | low · **Kind:** e.g. layout bug, missing feature · **Found:** YYYY-MM-DD

**What is wrong.** What happens, where it shows, how to see it, and why it matters.

**Where.** Files and parts of them.

**Options.**
- A) …
- B) …

**Recommended.** Which option, why, and how to check it is done.
```

## Tooling (OPS)

### OPS-1 Resetting the data covers neither file storage nor production

**Priority:** low · **Kind:** tooling · **Found:** 2026-11-22

**What is wrong.** `make db-reset` empties the local database, applies the migrations and seeds it; nothing does the same for files or for production. Once attachments arrive (Roadmap: S3-compatible storage), a database reset would leave the bucket holding objects no row points to; once deployed, the production database and bucket could only be emptied by hand.

**Where.** `db:reset` in `apps/api/package.json` and its `Makefile` target; a new script in `scripts/` for the bucket; the production configuration, still to come.

**Options.**
- A) One reset per environment, database and bucket together: `make db-reset` also empties the local bucket, and `make prod-reset` does the same in production, naming the database and bucket it is about to empty and asking for the project's name typed back.
- B) Separate targets per store (`db-reset`, `storage-reset`) in each environment, combined by hand.

**Recommended.** A: the database and the files are only consistent when emptied together. To be done with attachments (bucket) and deployment (production). Done when a local reset leaves a seeded database and an empty bucket, and the production one does the same only after the typed confirmation, which `yes=1` does not skip.

### OPS-2 A sign-in test runs close to Vitest's time limit

**Priority:** low · **Kind:** test reliability · **Found:** 2026-11-27

**What is wrong.** "counts an email from zero again after a sign-in succeeds" (`apps/api/test/auth.test.ts`) makes 19 failed sign-ins and one that succeeds, one after the other, each checking a password with scrypt: about 3.4 seconds on a development machine, against Vitest's default limit of 5. Under load (other test files, a browser running) it went over once and failed, then passed on every run again. In CI a slower runner could fail it at random.

**Where.** The test in `apps/api/test/auth.test.ts`; `vitest.config.ts`.

**Options.**
- A) Give this test, and the other limit tests that check many passwords, a longer limit of their own (`it(name, fn, 15_000)`), with a comment saying why.
- B) Raise `testTimeout` for every test in `vitest.config.ts`.
- C) Let the tests run scrypt with a lower cost, through an option of `createApp`.

**Recommended.** A: the time is real and comes from the hashing the test is about; a longer limit for every test would hide a test that hangs, and a cheaper hash would test something else. Done when the limit tests pass with their own limit and a full run under load stays green.

### OPS-3 Flowboard cannot be deployed yet

**Priority:** low · **Kind:** deployment · **Found:** 2026-11-30

**What is wrong.** Flowboard runs only in development: no production image, no way to run it as deployed, and the production items of [security.md](security.md#not-covered-yet) still open. Putting it online is on hold by choice; this entry keeps what was decided and learnt when a first version was built and tried locally, then set aside, so the work starts from there.

**Where.** A `Dockerfile` and `.dockerignore` at the root; a `stack` profile in `compose.yaml`; a module serving the web app in `apps/api/src` (beside `security.ts`, mounted in `app.ts`, configured in `index.ts`); the seed; `docs/deployment.md`, new; the hosting platform's settings.

**Options.**
- A) **One container**: the API serves the built web app beside `/api`, so pages, API and WebSocket share one origin, as in development through Vite's proxy.
- B) A web server container (Caddy or nginx) in front, serving the files and passing `/api` to the API: two images to keep, worth it only on a server of one's own.

For the platform: **Render** (a Docker service with managed PostgreSQL on a private network, HTTPS, WebSockets, deployed on each push to `main` by the platform itself, so no third-party action in the workflows); Fly.io (deploys through flyctl in Actions, against the workflow rules); or a server of one's own with Compose and Caddy (updates and backups by hand, an SSH key in the secrets). Prices and free-tier limits to be checked first: a managed database and a pre-deploy command for the migrations may not be free.

**Recommended.** A, on Render, built as tried:
- **Image**: `node:24-alpine`, pnpm as `packageManager` says, two targets. `app` holds the compiled API, its runtime dependencies only (`pnpm install --prod --filter @flowboard/api...`), `@flowboard/shared`'s sources and the built web app; it runs as `node`, its files root's, with a health check on `/api/health` through Node's `fetch` (no curl in Alpine). `migrate` runs `prisma migrate deploy` and exits; Prisma's schema engine needs `openssl`, which Alpine lacks. `@flowboard/shared` needs no build: Node strips its TypeScript, only outside `node_modules`, so the image keeps the workspace's layout and links.
- **Serving the app** (`WEB_DIST`): the page for every path outside `/api` that is no file; `/assets` cached a year (`immutable`), a missing asset a `404`; the page and public files revalidated (`no-cache`). The pages' own Content Security Policy: `default-src 'self'`, scripts, styles, fonts, images (`data:` too) and connections from the origin only, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`; in Chromium and WebKit the built app raised no violation. Two mistakes the tests caught: the API's `Cache-Control: no-store`, set first, kept `express.static` from setting the assets' caching (remove it in the pages' router); and that router must skip `/api` entirely, or the API's JSON gets the pages' policy.
- **Behind the proxy**: `TRUST_PROXY` (a whole number of proxies, `1` on Render, refused otherwise), so the sign-in limits count the client's address and `req.secure` sees HTTPS; HSTS (`max-age=63072000; includeSubDomains`) on every response over HTTPS. The Host check then reads the `Host` header itself, never `X-Forwarded-Host`, which `trust proxy` would make Express use and a rebinding page can set.
- **Database**: two roles, an owner for the migrations and an app role with `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the owner's tables (`ALTER DEFAULT PRIVILEGES`), so the server cannot change the schema; no public address; secrets in the platform. The migrations run as the owner before each release, never by the server; a migration works with the code before it too.
- **Seed**: refuses to run with `NODE_ENV=production`, as its demo account's password is in the repository.
- **Locally**: a `stack` profile in `compose.yaml` (a database of its own, on an internal network with no published port, the roles made by an init script; the migrate service, then the app on `127.0.0.1:8780`). Its stop script removes the stack's containers by name: `docker compose --profile stack down` would stop the development database too, which has no profile.

Done when the image runs locally as deployed, its tests (the pages, their caching and policy, the proxy rules) pass, and the app is online over HTTPS only, deployed from `main`, with the security page's production items closed.

## Roadmap

The directions, done and to come; the entries above are the next pieces of them.

**Usable board**
- [x] pnpm workspace with a Vite + React web app and an Express API
- [x] CI (types, lint, build, API tests), weekly dependency audit, repository security settings
- [x] Board layout: coloured column lanes, cards with labels, due dates, assignees and comment counts
- [x] Card detail: full description and comments
- [x] Read API for boards and comments, on PostgreSQL with Prisma; the web app loads it with TanStack Query
- [x] Card editing: add, edit in place (title, description, due date, labels, assignees), delete
- [x] Column editing: add, rename, recolour, delete
- [x] Label editing, from a card's labels: create, rename, recolour, delete
- [x] Completed cards: a checkbox before the title; a completed card is never overdue
- [x] Boards: create (with starter columns), rename, delete, switch; the open board in the address
- [x] Comments: written by the signed-in member, edited or deleted by their author
- [x] Shared types (`@flowboard/shared`)
- [x] Request validation with Zod, in the shared package
- [x] Drag and drop of cards and columns (dnd-kit), mouse, touch and keyboard, with optimistic updates (TanStack Query)
- [x] API tests: every route through HTTP, on a test database, locally and in CI (Vitest, Supertest)
- [x] Web app tests: unit tests of its logic (Vitest), and the end-to-end tests below

**Collaboration**
- [x] Accounts and sign-in, with a session cookie ([security](security.md#accounts)); each account reaches only the boards it is a member of
- [x] Live updates (Socket.IO): a change shows at once to the others on the board
- [x] Presence: who else is on the board, and on which card
- [x] Board roles: owner (members, title, deletion), editor (columns, cards, labels), viewer (reads and comments)
- [x] Inviting members, with a single-use link
- [ ] Concurrent editing of card descriptions (Yjs)

**Production**
- [ ] Docker Compose for the whole stack (on hold: [OPS-3](#ops-3-flowboard-cannot-be-deployed-yet))
- [ ] Online deployment, with continuous deployment from `main` (on hold, as above)
- [x] End-to-end tests (Playwright): the main paths in Chromium and WebKit, desktop and phone

**Later**
- [ ] Due-date reminders (BullMQ + Redis)
- [ ] Attachments on S3-compatible storage
- [ ] Undo/redo, offline use (PWA), virtualised long columns
- [ ] AI assistant that drafts cards
