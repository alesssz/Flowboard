# @flowboard/e2e

End-to-end tests: the web app in a real browser, against a real API and a database of their own, with [Playwright](https://playwright.dev/). Each test is a path a person takes (sign in, make a board, edit a card, drag it, comment, invite, work beside someone else) and checks what they would see.

## Running

From the repository root, with PostgreSQL up (`pnpm db:up`):

```powershell
pnpm test:e2e          # or: make e2e
```

The browsers are downloaded once, by Playwright, outside the project (`~/Library/Caches/ms-playwright` on macOS, `%LOCALAPPDATA%\ms-playwright` on Windows); again after Playwright is updated:

```powershell
pnpm --filter @flowboard/e2e exec playwright install chromium webkit
```

To run one file, one browser, or watch it happen: `pnpm --filter @flowboard/e2e exec playwright test tests/cards.spec.ts --project chromium --headed`. A failed test keeps its trace in `e2e/test-results/`; `pnpm --filter @flowboard/e2e exec playwright show-trace <path>` replays it step by step, with the page at each one.

## Environment

The tests start what they need and stop it at the end ([playwright.config.ts](playwright.config.ts)), beside a running `pnpm dev`, which they never touch:

| | Port or name | Development |
|---|---|---|
| API | 3701, its sources through tsx, without `apps/api/.env` | 3700 |
| Web app | 5874, Vite's dev server, its proxy pointed at 3701 (`API_PORT`) | 5873 |
| Database | `flowboard_e2e`, in the development container | `flowboard` |

Before the tests, [src/global-setup.ts](src/global-setup.ts) applies the migrations to `flowboard_e2e` (creating it on the first run) and empties it; a database whose name does not end in `_e2e` is refused. CI points `E2E_DATABASE_URL` at its own PostgreSQL.

## Projects

| Project | Device | Runs |
|---|---|---|
| `chromium` | Desktop Chrome | every test |
| `webkit` | Desktop Safari | every test |
| `chromium-phone` | Pixel 7, touch | the tests tagged `@phone` in their name |
| `webkit-phone` | iPhone 15, touch | the tests tagged `@phone` in their name |

## Writing a test

- **People start signed in.** The `ada` fixture ([src/fixtures.ts](src/fixtures.ts)) is a person with an account of their own, written straight to the database with a session, in the test's page; `someoneElse(name)` adds another, in a browser of their own. No test signs up through the API, so the API's limit on sign-ups from one address is never reached; only `auth.spec.ts` uses the forms. Every test has its own accounts, so tests run side by side and need no cleaning between them.
- **What a test sets up goes through the API** (`createBoard`, `addCard`, `addMember` in the fixtures, as each person); what it tests goes through the page.
- **Locators read the page as a screen reader does**: `getByRole` with the accessible name, `getByLabel`. A test that cannot find a control by its name has found a gap in the app's accessibility.
- **Wait for what the page shows, never for time.** A checkbox that shows what the API last returned is checked once the save is done, so a test clicks it and waits for `toBeChecked`. A keyboard drag waits for its grip to be pressed, then for the place announced to screen readers, before the next key.

## Screenshots

`pnpm screenshots` (or `make screenshots`) takes the README's pictures again, in `docs/images/`: [screenshots.config.ts](screenshots.config.ts) runs [screenshots/readme.spec.ts](screenshots/readme.spec.ts) on the same servers and database, prepared by [src/seed-setup.ts](src/seed-setup.ts): the tests' setup, then the seed's sample board and demo account, so the pictures always show the same board, its dates counted from the day they are taken. Marco Bianchi, a member of the board with no account in the seed, is given one and opens the board and a card, so the pictures show presence. In the dark theme, on a desktop (1360 × 820) and on an iPhone 15's screen, both at twice the pixels. Run it after a change that alters what they show.

## Known noise

`[Web] [vite] ws proxy error: read ECONNRESET` can appear in the output: a page reloaded or closed by a test cut its live connection before closing it, and Vite's proxy logs it. The app closes the connection itself when a page is left (`pagehide`), which keeps it rare; it fails nothing.
