# AGENTS.md

Guidance for AI agents (and humans) working in this repository.

## Project

`git-cli` is an interactive terminal UI for everyday git operations, built with
[Ink](https://github.com/vadimdemedes/ink) (React for the terminal) and
TypeScript.

Today it opens on a status view: the changed files of the current repository,
with keys to move through them and stage or unstage the selected one. New git
operations are added as further views and actions on top of the same layers.

## Commands

| Command                | What it does                                        |
| ---------------------- | --------------------------------------------------- |
| `npm run dev`          | Run the CLI from source (`tsx`), in the current dir |
| `npm run build`        | Compile `src/` to `dist/` (tests excluded)          |
| `npm run check`        | Everything below, in order. Run before each commit  |
| `npm run typecheck`    | `tsc --noEmit` over sources and tests               |
| `npm run lint`         | ESLint, with type-aware rules for `src/`            |
| `npm run format:check` | Prettier check (`npm run format` to fix)            |
| `npm test`             | Jest                                                |

Run one test file with `npm test -- src/git/status.test.ts`, or filter by name
with `npm test -- -t 'stages the selected file'`.

Jest only transpiles TypeScript, it does not type-check it. A green test run
says nothing about types: run `npm run typecheck` as well.

## Stack

- Node.js 22 or newer, ESM only. Relative imports carry a `.js` extension, also
  from `.ts` and `.tsx` files (`import { App } from './app.js'`).
- TypeScript is pinned to 6.0.x. `typescript-eslint` and `ts-jest` do not
  support TypeScript 7 yet, so do not bump it until both do.
- Ink 8 with React 19.
- ESLint 10 flat config (`eslint.config.js`). `eslint-plugin-react` is absent
  on purpose, it does not support ESLint 10; `eslint-plugin-react-hooks` is on.
- Jest 30 in ESM mode with `ts-jest`, and `ink-testing-library` for components.

## Layout

```
src/
  cli.tsx            Entry point: flags, opens the repository, renders <App>
  app.tsx            Root component: global keys, picks the view
  error-message.ts
  git/               Everything that talks to git. No React or Ink in here
    run-git.ts         The only place that spawns `git`
    status.ts          Parser and types for `git status --porcelain=v2`
    repository.ts      `Repository`: the operations available on one repo
  ui/                Ink components and hooks
    status-view.tsx
    use-status.ts
    scroll-window.ts
  test/              Helpers for tests, excluded from the build
```

Tests live next to the code they cover, as `*.test.ts` or `*.test.tsx`.

## Working with git from the code

- Spawn git only through `runGit`. It takes an argument array and never goes
  through a shell, so nothing needs quoting or escaping.
- Parse machine formats (`--porcelain`, `-z`, `--format=...`), never the text
  git prints for people. That text changes with the git version and locale.
- UI code does not call `runGit`. It receives a `Repository` and uses that. To
  add an operation: add it to the `Repository` type and to `openRepository`,
  cover it with a test against a real repository, then use it from the UI.
- Paths in a `Repository` are relative to the repository root, and every
  command runs there with `--literal-pathspecs`. A file called `*.ts` is a file,
  not a pattern.

## UI

- Components get what they need through props (`repository`, `interactive`).
  This is what makes them testable: Jest cannot mock ES modules the way
  `jest.mock` does for CommonJS, so do not reach for module mocks.
- The app must keep working without a TTY. With piped input there are no key
  presses, `interactive` is `false`, and views render a plain read-only listing.
  Pass `{ isActive: interactive }` to every `useInput`.
- Keep one row of output per list item (`wrap="truncate-..."`); the scrolling
  math in `scroll-window.ts` counts rows.

## Testing

- Import `describe`, `it`, `expect` and `jest` from `@jest/globals`. In ESM mode
  there is no global `jest` object.
- Git behavior is tested against real repositories created with
  `createTempRepo()` (`src/test/temp-repo.ts`), not against mocked output.
  `jest.global-setup.js` makes git ignore the developer's own configuration
  during tests and provides a commit identity.
- Render components with `renderUi()` (`src/test/render-ui.ts`), which fixes the
  terminal height, send keys with `press()`, and wrap assertions on output in
  `waitFor()`: frames update asynchronously.
- Use `createFakeRepository()` for rendering states that are awkward to produce
  with real git (ahead/behind, detached HEAD, conflicts) and for asserting on
  calls. It does not simulate git, so behavior that depends on git's answer
  belongs in a temp-repo test.

## Commits

Commit messages follow the
[Angular convention](https://github.com/angular/angular/blob/main/contributing-docs/commit-message-guidelines.md).
commitlint enforces it from the husky `commit-msg` hook. Do not bypass the hook
with `--no-verify`.

```
<type>(<scope>): <subject>
```

- Types: `build`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`,
  `style`, `test`. There is no `chore`: tooling and dependency changes are
  `build`.
- Scope is optional and lowercase. In use so far: `cli`, `git`, `ui`.
- Subject: imperative mood, no capital first letter, no trailing period. The
  whole header is at most 72 characters.

Make atomic commits:

- One logical change per commit. If the message needs an "and", split it.
- Every commit leaves `npm run check` passing.
- A change and its tests go in the same commit. So does a dependency and the
  first code or configuration that needs it.
- Keep refactoring, formatting and behavior changes in separate commits.
