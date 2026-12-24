# git-lift

An interactive terminal UI for everyday Git operations, inspired by [GitUp](https://gitup.co/). Browse branches and their history, stage changes and make commits, and manage stashes without leaving the terminal.

## Getting started

You'll need Git and Node.js 22 or newer. Install the CLI globally and run it inside a Git repository:

```sh
npm i -g @joco/git-lift
git-lift
```

For development, clone this repository, then install and build it:

```sh
npm ci
npm run build
```

From the Git repository you want to work in, run the built CLI (replace the path with the location of your clone):

```sh
node /path/to/git-lift/dist/cli.js
```

For development, run `npm run dev` from the git-lift repository. Use `--help` or `--version` to see the CLI options or version.

## Navigation

| Key                              | Action                                    |
| -------------------------------- | ----------------------------------------- |
| `1`, `2`, `3`                    | Switch to Branches, Staging, or Stashes   |
| `j` / `k` or up / down           | Select an item                            |
| `J` / `K` or Page Down / Page Up | Scroll the detail pane                    |
| `r`                              | Refresh repository data and check remotes |
| `q`                              | Quit                                      |

The bottom of the screen shows the available actions for the current view. Destructive actions ask for confirmation.

## Views

**Branches** shows local branches alongside a graph of their history. The graph includes tracked remote branches and remote default branches; `h` toggles all remote branches, and `c` toggles the full commit history. Select a local branch and press Enter to check it out, `n` to create a branch from it, `R` to rename it, `d` to delete it, or `m` to merge it into the current branch. `D` forces deletion after confirmation. A branch whose upstream was deleted is marked `(remote gone)`.

Press `f` to fetch all configured remotes without pruning. Press `p` to pull the checked-out branch from its configured upstream. Pull only fast-forwards; it refuses divergent history. Press `P` in the branch list or graph to push the selected local branch without checking it out. The graph selection does not change which branch is pushed. Review the destination and press `P` again to push; any other key cancels. Git Lift uses the tracked remote branch. For a first push, choose a remote if there are several. Git Lift pushes to the same branch name and sets its upstream. Pushes never force updates.

The Branches shortcut line changes with the focused pane and selected branch. Remote shortcuts appear after the remote configuration loads.

An existing upstream can have a different name: if local `topic` tracks `origin/review`, pushing `topic` updates `review` on `origin`. A push publishes commits; it does not include staged or unstaged changes. If Git rejects the push because the remote has diverged, review and reconcile the histories before trying again.

Use the left and right arrows to move between the branch list, commit graph, and diff. In the graph, up and down select individual commits and the Diff pane shows the selected commit's patch. If exactly one local branch points to the selected commit, Enter checks out that branch. If none or several do, Enter checks out the commit with a detached HEAD. To return to a branch, select it in the branch list and press Enter. The graph expands while navigating commits. In the Diff pane, up and down scroll the patch; `J`/`K` and Page Down/Page Up also scroll it when the graph or Diff pane is focused. Merge commits are compared with their first parent.

In the graph, press `e` to edit the selected commit's message. Enter saves, Shift+Enter or Ctrl+J adds a line, and Esc cancels. Git Lift rewrites that commit and its descendants on all affected local branches, preserving merges and shared history. Remote branches are not changed or pushed. Working files and staged changes are left in place. The operation refuses affected branches checked out in another worktree, in-progress Git operations, shallow or grafted histories, and commits whose signatures cannot be preserved. It also checks branch refs for concurrent changes before updating them atomically. Avoid creating branches or changing worktree checkouts in another Git client during the operation: Git cannot lock the entire branch namespace and worktree list in the same transaction.

In the commit graph, `u` moves the selected commit toward newer history and `d` moves it toward older history by swapping it with its adjacent commit. `s` squashes the selected commit into its parent and opens an editor containing both messages. These operations support linear history and refuse forks, merges, conflicts, branches at the intermediate commit, and other unsafe cases. They keep working files and the index unchanged, update affected local branches together, and leave remote refs alone. Avoid concurrent branch creation or changes to worktree checkouts during the operation.

When you have **Uncommitted changes**, they appear above the commits in the graph. Select that row to review staged, unstaged, and untracked changes together in the Diff pane.

Select **Uncommitted changes** in the graph and press `c` to prepare commits with the Git assistant. Review and send the proposed request, then review and approve the resulting commit plan.

The graph normally collapses runs of commits and stops below the oldest branch fork. The checked-out topic branch's own commits and its unpushed commits remain visible; other history can collapse. Branch rows show their distance from the remote's default branch, or from `main` or `master` when there is no remote. Remote checks use `git ls-remote`; they do not fetch or prune.

Press `x` to open digital rain replaying the repository’s reachable commit history in chronological order. Each stream represents a commit reachable from any ref or HEAD, with longer streams for more lines added or removed. A stream for a commit changing at least 100 lines glows amber. Binary changes have no line count. The history replays forwards and backwards in a loop. The animation refreshes every five seconds. Press Esc to return to the same view.

**Staging** places Diff between Unstaged and Staged. Press Right from Unstaged or Left from Staged to focus the selected diff. Tab switches directly between the file lists. Space or Enter stages or unstages a file. Press `d` from either list to jump straight to its diff. `a` stages all changes, `u` unstages all, `X` discards the selected unstaged change, `c` commits staged changes, and `A` adds them to the last commit.

In **Diff**, use ↑/↓ or `j`/`k` to select a hunk header (`@@`) or an individual added or removed line. Space or Enter stages the selection from Unstaged and unstages it from Staged. Press `h` anywhere in a hunk to act on the whole hunk. Left moves to Unstaged and Right moves to Staged when that list has files. These actions leave the working file untouched. Use whole-file staging for binary files, renames, and mode changes.

**Stashes** lists stashes and shows their changes. Use `s` to save tracked changes, `S` to include untracked files, `a` to apply the selected stash, `p` to pop it, or `d` to drop it.

## Ask a model

Press `/` in Branches, Staging, or Stashes. Choose an installed CLI with ↑/↓ and press Enter. Type a question and press Enter to send it. Git Lift saves the last confirmed CLI and each CLI's model in `$XDG_CONFIG_HOME/git-lift/models.json` (normally `~/.config/git-lift/models.json`). Next time, `/` opens the prompt directly. Press Tab while typing to switch CLIs without losing your draft. In the picker, press `m` to change the version or enter an exact model ID. Git Lift reads versioned model IDs from Codex, Claude, and Gemini settings and passes the selected ID explicitly. When a built-in CLI has no known version, Enter opens the version picker first.

The version picker uses the CLI's catalog where available. Claude shows suggested versioned IDs. Your account may have access to only some versions. If a catalog is unavailable, choose **Enter model ID**.

Git Lift looks for `claude`, `codex`, `gemini`, `ollama`, and `llm` on your PATH. Set up authentication or download local models with the CLI first.

While Codex or Claude works, the model panel shows its latest reported command or tool activity alongside the elapsed time. Activity is temporary and is not included in the saved conversation or commit proposals.

Git Lift includes the active view, checkout, and selection with each question. For example, “rebase foo to bar” means replaying `foo` on top of `bar`. The assistant explains rebases and directs you to the Branches view for pushes.

Use branch names when asking about history. “Current branch” means the checked-out branch; “selected branch” means the highlighted local branch. Selecting a branch or commit only changes what you are reviewing. A rebase rewrites the branch being replayed and leaves the destination branch in place, so take care when its commits have already been shared.

The CLI receives your question and the patch shown in the current view, including lines outside the visible area. In Branches this is the selected commit or all uncommitted changes, including untracked files. In Staging it is just the selected file's staged or unstaged patch. In Stashes it is the selected stash. Git Lift includes up to 64,000 characters of the patch. A cloud CLI can send this content to its provider.

The selected patch can be only part of the repository's changes. For a focused review, select the file or commit first, then ask a question such as “explain this change” or “check this patch for bugs.” Follow-up questions keep the original selection snapshot; return to a view and start a new question to supply a different patch.

The question box grows as you type and wraps long text. Press Enter to send, or Alt+Enter or Ctrl+J to insert a newline. Pasted text keeps its line breaks. Long questions wrap in the conversation above and can be scrolled in full.

The question box stays open while a reply is running. Press Enter to queue a follow-up; queued messages are sent in order with the same patch and up to 32,000 characters of recent conversation. Press Ctrl+O to inspect the queue and `d` to remove a selected follow-up. Ctrl+Enter interrupts the current reply and sends the draft immediately. Ctrl+Enter requires a terminal that distinguishes it from Enter. Scroll the answer with Page Up/Down or, when the box is empty, ↑/↓. Esc closes the dialog and cancels any running request. Outside text fields, `q` does the same. From the main view, press Esc twice to quit Git Lift; any other key cancels the confirmation. Requests time out after three minutes.

The main window shows session and weekly usage above the help line at the bottom right for Codex and Claude when available. Usage is hidden while a prompt, message, or operation needs that space. Each pair is the percentage of time remaining in the window and the percentage of the usage allowance remaining. Claude reports usage during a request. Gemini shows when quota information is unavailable. A question mark means the provider has not reported a value or the window has expired.

### Edit files and commit

Ask the model to create commits from any view. When the CLI returns a commit plan, Git Lift shows it for review. Approve the plan to create the listed commits and run the usual Git hooks; only the selected changes are included.

For a large set of changes, ask it to split the work into logical commits. Review each proposed commit and its patch with ↑/↓ and J/K. Press `e` to edit its message, `m` to merge it into the previous commit, or `x` to leave it out. Enter creates the remaining commits in order; Esc cancels the plan. Unlisted changes stay in the working tree or index. Individual hunks can be split when they are unstaged text changes; staged files are included as their staged version.

For nearby unstaged edits within one diff hunk, the model can propose individual changed lines as well as smaller change blocks. Review each patch before approving the plan.

Every prompt runs in the repository root. CLIs with editing tools can modify files immediately. For example, ask it to fix a typo and commit the fix. A plan can include whole files or individual hunks. Closing the dialog leaves any edits on disk.

Git Lift enables editing for Claude Code, Codex, and Gemini. Text-only CLIs can still answer questions and propose commits. Each CLI enforces its own permissions. Git Lift asks the CLI to return a proposal instead of running Git directly. A custom command has your user permissions and can make changes outside this review flow.

### Other CLIs

Set `GIT_LIFT_MODEL` to a JSON array containing the executable and its arguments. The command appears first in the picker. It must run without a terminal and write its answer to stdout. For example, to use a specific model via a CLI that reads stdin, run:

```sh
GIT_LIFT_MODEL='["llm","-m","my-model"]' git-lift
```

Include a standalone `{model}` argument to enable model selection for a custom CLI, for example `["my-cli","--model","{model}"]`.

For a CLI that takes the prompt as an argument, use a standalone `{prompt}` placeholder:

```sh
GIT_LIFT_MODEL='["my-cli","--prompt","{prompt}"]' git-lift
```

Git Lift launches commands directly in the repository with your environment. Use an absolute path for local scripts. Custom commands run with your user permissions. Prefer stdin when possible because command arguments can appear in process listings.

## Development

Run `npm run check` for type checking, linting, formatting checks, and tests. Run `npm test` to run the test suite on its own.

## Publishing

Pushes to `main` run the checks, build the CLI and inspect the package before semantic-release publishes to npm. The first release is `1.0.0`. After that, `fix` and `perf` trigger a patch, `feat` triggers a minor release, and a `BREAKING CHANGE:` footer triggers a major release. The largest change since the last version tag wins. Documentation and tooling changes alone skip publication.

Each release gets a Git tag and a GitHub Release with notes generated from the commits. The workflow publishes the version to npm without committing a changelog or version bump back to `main`.

Before the first release, verify that npm accepts the package name and that you can publish it. The first publication requires an authenticated npm account with 2FA. For subsequent releases, configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for GitHub Actions, owner `jzsfkzm`, repository `git-lift`, workflow `release.yml`. Leave the environment blank. Trusted publishing uses the workflow's OIDC permission and avoids a long-lived npm token.
