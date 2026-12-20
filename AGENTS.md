# AGENTS.md

Guidance for AI agents (and humans) working in this repository.

## Project

`git-shed` is an interactive terminal UI for everyday git operations, built with
[Ink](https://github.com/vadimdemedes/ink) (React for the terminal) and
TypeScript. It is modelled on [GitUp](https://gitup.co): the same three views,
reworked for a terminal and a keyboard.

| View     | Key | What it shows                                               |
| -------- | --- | ----------------------------------------------------------- |
| Branches | `1` | Local and remote branches, and the graph of how they relate |
| Staging  | `2` | Unstaged files, staged files, and the diff of the selected  |
| Stashes  | `3` | Stashes, and the changes held by the selected one           |

Each view fills the terminal and is made of panes: lists on the left, the
detail of the selected item on the right. Only one view is on screen at a time.

The Branches view is about the branches one works on, not about every branch
that anybody ever pushed (`branch-visibility.ts`). The list on the left has the
local branches only, the ones there is something to do with, in the order of
the graph. The graph draws the remote branches too. What is in view:

- Every local branch, always. One whose remote branch was deleted is marked
  `(remote gone)`, in yellow: those are the ones to clean up, so they are
  never hidden, whatever they are.
- The remote branches that a local branch tracks. The default branch of a
  remote is in view also without a local branch for it. A remote branch that
  was deleted on the remote, and only lingers until it is pruned, is left out.

`h` draws every remote branch in the graph. The title of the list counts what is
out of view. A remote branch cannot be selected, so it cannot be
checked out from here: check out a local branch for it with git.

The graph shows only the commits that give it its shape (`graph-collapse.ts`):
where a branch or HEAD points, where lines fork or merge. A run of commits in
between is one row that counts them. It ends where the oldest of the branches
fork (`graph-trim.ts`): below that there is only history they all share. The
commits of the checked-out branch, the work done on it since it forked
(`own-commits.ts`), are all listed. `c` shows every commit, all the way down.

Each branch says at the end of its row how far it is from the default branch of
the remote (`↑5 ↓3`: five commits it has, three it lacks; `=` for a branch that
is level), and the title of the graph says it in words for the selected one
(`distance.ts`). Without a remote the base is `main` or `master`. The numbers
come in on their own, and are left out where git cannot count them.

To know what is gone the app asks the remotes when it starts and on `r`
(`git ls-remote`: nothing is fetched or pruned). Until they answer, and when
they cannot be asked, the view goes by what git knows.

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
  app.tsx            The frame around the views: tabs, messages, prompts, keys
  error-message.ts
  git/               Everything that talks to git. No React or Ink in here
    run-git.ts         The only place that spawns `git`
    repository.ts      `Repository`: every operation on one repo, composed
                       from the groups below
    status.ts          Parser and types for `git status --porcelain=v2`
    staging.ts         Status, stage, unstage, discard, diff, commit
    branches.ts        List, check out, create, rename, delete, merge
    history.ts         Commit log with its graph: of one ref, of chosen
                       branches, or of all of them
    stashes.ts         List, save, apply, pop, drop, show
    refs.ts            Resolves a ref to a commit
    remotes.ts         Finds the remote branches that a remote no longer has
  ui/                Ink components and hooks
    views.ts           The list of views. Register a new view here
    view.ts            `ViewProps`: what the app hands to a view
    *-view.tsx         One file per view
    pane.tsx, select-list.tsx, diff-view.tsx, prompt.tsx
                       Building blocks shared by the views
    graph.tsx          Rows of the branch graph: lines, commits, ref labels
    graph-collapse.ts, graph-trim.ts
                       Reduce the graph to the commits that give it its shape,
                       and cut it off below the oldest fork
    own-commits.ts     The commits that belong to one branch and to no other
    distance.ts        The branch the others are measured against, and how a
                       distance from it is written
    ancestry.ts        Which commits of the graph lead up to which
    branch-visibility.ts, branch-order.ts
                       Which branches the branches view lists, and in what order
    use-loader.ts      Loads data, again when the repository changes
    use-operations.ts  Runs operations one at a time, tracks their outcome
    use-stale-branches.ts
                       Asks the remotes what is gone: at the start, and on `r`
    navigation.ts, use-scroll.ts, scroll-window.ts, format-age.ts
  test/              Helpers for tests, excluded from the build
```

Tests live next to the code they cover, as `*.test.ts` or `*.test.tsx`.

## Working with git from the code

- Spawn git only through `runGit`. It takes an argument array and never goes
  through a shell, so nothing needs quoting or escaping.
- Git runs behind a full-screen UI and must never wait for the user. `runGit`
  disables terminal prompts and makes the editor a no-op, so a command that
  wants a message keeps the one git proposes. It also runs git in a session
  that has no terminal, with nothing on its standard input: ssh, gpg or a hook
  cannot ask either, and fail with the reason instead. Do not add a command
  that needs an answer on the terminal.
- A command that talks to a remote can take forever. Run it with a `signal`
  (`gitUntil` in `repository.ts`) that carries a time limit and aborts when the
  app goes away, as `getStaleBranches` does. Never make a view wait for one,
  and do not tie it to `revision`, or it runs after every operation: see
  `use-stale-branches.ts`.
- Parse machine formats (`--porcelain`, `-z`, `--format=...`), never the text
  git prints for people. That text changes with the git version and locale.
- UI code does not call `runGit`. It receives a `Repository` and uses that. To
  add an operation: add it to the type and the factory of the group it belongs
  to (`staging.ts`, `branches.ts`, `history.ts`, `stashes.ts`), cover it with a
  test against a real repository, then use it from the UI.
- Paths in a `Repository` are relative to the repository root, where every
  command runs. Commands that take paths go through `gitWithPaths` in
  `staging.ts`, which passes them literally: a file called `*.ts` is a file,
  not a pattern. Do not set `--literal-pathspecs` for other commands: some use
  patterns internally and break under it (`git stash --include-untracked`
  saves new files but leaves them in the working tree).
- A stash is addressed by its position (`stash@{1}`), which shifts when the
  list changes. Operations that can lose data check that the position still
  holds the commit that was listed before they act.

## UI

- A view is a component that takes `ViewProps` and fills `width` × `height`.
  It reads through `repository`, changes things through `run`, and asks before
  acting through `ask`. It never keeps a prompt or a message of its own: the
  app owns the bottom lines.
- Change the repository only inside `run(operation, done)`. It runs one
  operation at a time, shows `done` or the reason it failed, and bumps
  `revision`, which makes every `useLoader` load again.
- Anything that loses work (discard, delete, drop) asks first with
  `ask({ kind: 'confirm', ... })` and names what will be lost.
- Listen for keys with `useInput(handler, { isActive })`, with the `isActive`
  the view was given. It is `false` while a prompt is open and when there is no
  TTY. `1`, `2`, `3`, `r` and `q` belong to the app; lowercase `j`/`k` and the
  arrows move the selection, `J`/`K` and Page Up/Down scroll the detail pane.
- The app must keep working without a TTY: with piped input it renders the
  first view once and exits.
- Components get what they need through props. This is what makes them
  testable: Jest cannot mock ES modules the way `jest.mock` does for CommonJS,
  so do not reach for module mocks.
- Keep one row of output per list item (`wrap="truncate-end"`); the scrolling
  math in `scroll-window.ts` counts rows. Panes cut what does not fit, so text
  for a narrow pane has to be short.

## Testing

- Import `describe`, `it`, `expect` and `jest` from `@jest/globals`. In ESM mode
  there is no global `jest` object.
- Git behavior is tested against real repositories created with
  `createTempRepo()` and `cloneTempRepo()` (`src/test/temp-repo.ts`), not
  against mocked output. `jest.global-setup.js` makes git ignore the
  developer's own configuration and language during tests and provides a
  commit identity.
- Views are tested through the whole app on a real repository:
  `renderApp(repo, 'staging')` (`src/test/render-app.tsx`). Send keys with
  `press()` and `type()`, read the result with `screen()` and
  `pane('Unstaged')`, and check what git says afterwards.
- Wrap assertions on output in `waitFor()`: data loads and frames update
  asynchronously. A key that depends on the result of the previous one has to
  wait for that result to be on screen first.
- To make one operation fail or hang, pass it in `overrides` of `renderApp`.
  There is no fake repository.
- A remote is another temporary repository. Point its URL at a path that does
  not exist to make it fail. To make it hang, give it an `ssh://` URL and set
  `core.sshCommand` to `sleep 30 #`.
- The graph and the list of branches follow history. Commits made by one test
  usually share a second, and then git decides which of two unrelated commits
  comes first. Only expect an order between commits where one is built on top
  of the other.
- The tests feed keys to a fake stdin. After changing how keys or the screen
  are handled, also run the built CLI in a real terminal. When a script drives
  it through a pty, the script must keep reading the output: an app that cannot
  write its frame blocks, and the keys sent meanwhile arrive as one chunk.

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
