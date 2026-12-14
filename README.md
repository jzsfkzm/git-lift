# git-lift

An interactive terminal UI for everyday Git operations, inspired by [GitUp](https://gitup.co/). Browse branches and their history, stage changes and make commits, and manage stashes without leaving the terminal.

## Getting started

You'll need Git and Node.js 22 or newer. Clone this repository, then install and build it:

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

Use the left and right arrows to move between the branch list, commit graph, and diff. In the graph, up and down select individual commits and the Diff pane shows the selected commit's patch. The graph expands while navigating commits. In the Diff pane, up and down scroll the patch; `J`/`K` and Page Down/Page Up also scroll it when the graph or Diff pane is focused. Merge commits are compared with their first parent.

When you have **Uncommitted changes**, they appear above the commits in the graph. Select that row to review staged, unstaged, and untracked changes together in the Diff pane.

The graph normally collapses runs of commits and stops below the oldest branch fork. The checked-out branch's own commits remain visible. Branch rows show their distance from the remote's default branch, or from `main` or `master` when there is no remote. Remote checks use `git ls-remote`; they do not fetch or prune.

**Staging** shows unstaged and staged files with the selected diff. Use Left and Right to move between Unstaged, Staged, and Diff. Empty lists are skipped. Tab switches file lists. Space or Enter stages or unstages a file. In Diff, Up and Down scroll the patch. `a` stages all changes, `u` unstages all, `x` discards the selected unstaged change, `c` commits staged changes, and `A` adds them to the last commit.

**Stashes** lists stashes and shows their changes. Use `s` to save tracked changes, `S` to include untracked files, `a` to apply the selected stash, `p` to pop it, or `d` to drop it.

## Development

Run `npm run check` for type checking, linting, formatting checks, and tests. Run `npm test` to run the test suite on its own.
