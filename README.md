<p align="center">
  <img src="apps/web/public/favicon.svg" alt="Flowboard logo" width="96" height="96">
</p>

<h1 align="center">Flowboard</h1>

<p align="center">
  A real-time collaborative kanban board: boards, columns and cards, shared live with the people on them.
</p>

<p align="center">
  <a href="https://github.com/alesssz/Flowboard/actions/workflows/ci.yml"><img src="https://github.com/alesssz/Flowboard/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <a href="https://github.com/alesssz/Flowboard/actions/workflows/audit.yml"><img src="https://github.com/alesssz/Flowboard/actions/workflows/audit.yml/badge.svg?branch=main" alt="Audit"></a>
</p>

Flowboard is a kanban board for working together: the people invited to a board see each other's changes, and who else is there, as they happen. It works on desktop and phones, with the mouse, touch or the keyboard, in light and dark. A React app and a Node.js API on PostgreSQL, in one TypeScript workspace; it runs locally and is not deployed yet.

<p align="center">
  <img src="docs/images/phone-board.png" alt="The board on a phone: the first column, the next one peeking in at the edge" width="240">
  <img src="docs/images/phone-card.png" alt="A card open on a phone: its column, labels, overdue date, assignees, description and comments, with the avatar of another member who has it open too" width="240">
  <img src="docs/images/phone-members.png" alt="The members dialog on a phone: each member's role, and a single-use invitation link just made, with Copy and Revoke" width="240">
</p>

<p align="center">
  <img src="docs/images/desktop-board.png" alt="The sample board on a laptop: five coloured columns of cards with labels, due dates, comment counts and assignees; the avatar beside the title shows another member on the board" width="760">
</p>

## Features

- **Boards** of one's own, created with starter columns, renamed, deleted and switched from their title; the open board is in the address, so a reload or a link opens it again.
- **Columns and cards** dragged with the mouse, a finger or the keyboard. Cards have a description, labels, a due date that turns amber on the day and red once past, assignees, comments, and a box that marks them completed.
- **Live, together**: a change made by one person shows to everyone else on the board within a fraction of a second, without a reload; avatars show who else has the board open, and who has the same card open. A card's description is written together, letter by letter, each seeing where the others are, keeping what they write and undoing only their own.
- **Members and roles**: owners invite people with single-use links and set each one's role; editors change columns, cards and labels; viewers read and comment.
- **Accounts** with an email and a password, and a session that ends after a week unused.
- **Any screen**: desktop and phone, light and dark, the keyboard and screen readers.

All of it, part by part: the web app's [structure](apps/web/README.md#structure) and the API's [endpoints](apps/api/README.md#endpoints).

## Engineering highlights

- **A board is reachable only by its members, as their role allows.** Every query filters on the user's membership, and every write on the role it needs, in the query itself, so nothing changes between a check and a write: another user's board answers as if it did not exist (`404`), a role that does not allow a change gets a `403`. A test table runs every route as no one, an outsider, a viewer and an editor. The browser sees one origin, so there is no CORS to get wrong, and the API answers only its own `Host` (against DNS rebinding). ([Defences](docs/security.md#defences))
- **Live updates never carry what a request would refuse.** The WebSocket sends ids only (*this board changed*, *these comments changed*), and the browser reads what changed again through the API, which checks every request. The one content it carries, a description written together, merges with Yjs: every change is checked again for the role, then tried on a copy of the document before it is applied, so a viewer reads it as it changes and a change that is not plain text, or too long, is refused. Its writers' cursors travel the same way, each named by the server, never by the tab. ([Endpoints](apps/api/README.md#endpoints))
- **A dragged card never jumps back.** Moves show at once, applied to the cached board with the same rule the API applies, and the API's answer replaces the guess; a live notice arriving while a move is on its way only marks the board stale, so a read cannot put the card back for a moment. ([Conventions](apps/web/README.md#conventions))
- **A copy of the database lets nobody in.** Passwords are hashed with scrypt; session tokens and invitation links are random, and the database keeps only their SHA-256. An invitation's token sits after the `#` of its link, which browsers never send to a server, and accepting it deletes it in the same transaction, before the member is made, so a link lets one person in even when two use it at once. ([Accounts](docs/security.md#accounts))
- **Types written once, with no build step.** Request and response bodies are typed in a shared package, and requests validated against its Zod schemas; the web app and the API run its TypeScript sources as they are, and the web app never bundles Zod. ([Shared package](packages/shared/README.md#how-it-is-consumed))
- **Tested and checked on every push.** The API through HTTP on a database of its own, races included: the first write is held part-way through its transaction rather than hoping two requests overlap, and each such test was seen to fail with its defence removed. Dates in three time zones; the main paths end to end in Chromium and WebKit, on a desktop and a phone, finding controls as a screen reader does. CI uses only GitHub's own actions, pinned to commit hashes, beside a weekly dependency audit, CodeQL and secret scanning. ([End-to-end tests](e2e/README.md#writing-a-test), [CI](docs/ci-and-security.md#rules-for-workflows))

## Tech stack

React 19 (TypeScript strict, Vite) · TanStack Query · dnd-kit · Socket.IO and Yjs · Node.js 24 and Express 5 · Prisma 7 · PostgreSQL 18 · Zod 4 · Vitest, Supertest and Playwright · pnpm workspaces · Docker Compose · GitHub Actions. Why each one: [Stack](docs/development.md#stack).

```mermaid
flowchart LR
  Browser["React app in the browser<br/>optimistic moves · live notices"] -- "/api · WebSocket · session cookie" --> Vite["Vite dev server<br/>one origin, no CORS"]
  Vite --> API["Express + Socket.IO<br/>every query filtered on membership and role"]
  API -- "Prisma" --> DB[("PostgreSQL")]
  API -. "ids of what changed · description changes" .-> Browser
```

## Quick start

Requires Node.js 24, pnpm 12 and Docker (running).

```powershell
pnpm install
cp apps/api/.env.example apps/api/.env
pnpm db:up           # PostgreSQL in Docker
pnpm db:migrate
pnpm db:seed         # the sample board and the demo account
pnpm dev             # the web app and the API, reloading on change
```

Open http://localhost:5873 and sign in with `demo@flowboard.local` / `flowboard`. `pnpm check` runs types, lint and build; `make help` lists every command. Setup in detail, ports and known problems: [Development](docs/development.md).

## Documentation

| Section | Contents |
|---|---|
| [Development](docs/development.md) | Repository layout, the stack and why, setup, local services and ports, scripts, the Makefile, troubleshooting, conventions |
| [Security](docs/security.md) | The threats covered, each with its defence and its test, and what is not covered yet |
| [CI and security](docs/ci-and-security.md) | The workflows and their rules, the dependency audit, the repository's settings on GitHub |
| [Web app](apps/web/README.md) | Scripts, structure, conventions |
| [API](apps/api/README.md) | Scripts, database, structure, every endpoint, tests, environment variables |
| [Shared package](packages/shared/README.md) | The types and schemas both sides use, and how they are consumed |
| [End-to-end tests](e2e/README.md) | Running them, their environment, writing one, the screenshots |

Work known and waiting, and the roadmap, are in the [backlog](docs/backlog.md).

## Status

Everything above runs locally, with the API's routes, the web app's logic and the main paths tested on every push. Putting Flowboard online is on hold, with what was decided for it in [OPS-3](docs/backlog.md#ops-3-flowboard-cannot-be-deployed-yet). Later: due-date reminders, attachments, undo and offline use. The directions: [Roadmap](docs/backlog.md#roadmap).

A personal project, made public to be read. There is no licence: the code can be read and studied, but all rights are reserved. A security problem is reported privately, as [SECURITY.md](SECURITY.md) says.
