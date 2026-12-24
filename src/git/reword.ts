import { access } from 'node:fs/promises';
import path from 'node:path';
import { GitError, runGit, type Git } from './run-git.js';

export type RewordOperations = {
  /** Whether the repository state permits editing commit messages. */
  canRewordCommits: () => Promise<boolean>;
  getCommitMessage: (oid: string) => Promise<string>;
  rewordCommit: (oid: string, message: string) => Promise<string>;
  moveCommit: (oid: string, direction: 'up' | 'down') => Promise<string>;
  squashCommit: (oid: string, message: string) => Promise<string>;
};

type Ref = { name: string; oid: string };

/** Recreates commit objects without changing their trees or checking them out. */
export function createRewordOperations(
  root: string,
  git: Git,
): RewordOperations {
  const rawGit: Git = (...args) => git('--no-replace-objects', ...args);
  const inputGit = (args: string[], input: string) =>
    runGit(['--no-replace-objects', ...args], { cwd: root, input });

  async function commit(oid: string) {
    const object = await rawGit('cat-file', 'commit', oid);
    if (object.includes('\ufffd') || object.includes('\0'))
      throw new Error('Cannot rewrite a commit with non-UTF-8 or NUL content');
    const separator = object.indexOf('\n\n');
    if (separator < 0) throw new Error('Invalid commit object');
    return {
      headers: object.slice(0, separator),
      message: object.slice(separator + 2),
    };
  }

  async function branches(): Promise<Ref[]> {
    const output = await git(
      'for-each-ref',
      '--format=%(refname)%00%(objectname)%00%(symref)',
      'refs/heads/',
    );
    return output
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [name = '', oid = '', symbolic = ''] = line.split('\0');
        if (symbolic) throw new Error(`Cannot rewrite symbolic branch ${name}`);
        return { name, oid };
      });
  }

  async function checkWorktrees(affected: Set<string>) {
    const output = await git('worktree', 'list', '--porcelain', '-z');
    let worktree = '';
    for (const field of output.split('\0')) {
      if (field.startsWith('worktree ')) worktree = field.slice(9);
      if (
        field.startsWith('branch ') &&
        affected.has(field.slice(7)) &&
        path.resolve(worktree) !== path.resolve(root)
      )
        throw new Error(
          `Branch ${field.slice(7)} is checked out in another worktree: ${worktree}`,
        );
    }
  }

  async function checkInProgress() {
    if ((await git('rev-parse', '--is-shallow-repository')).trim() === 'true')
      throw new Error('Cannot rewrite commits in a shallow repository');
    for (const name of [
      'info/grafts',
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'rebase-merge',
      'rebase-apply',
      'sequencer',
      'BISECT_LOG',
    ]) {
      const location = (await git('rev-parse', '--git-path', name)).trim();
      try {
        await access(path.resolve(root, location));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        throw error;
      }
      throw new Error(`Cannot edit a commit while ${name} is present`);
    }
  }

  type CommitObject = Awaited<ReturnType<typeof commit>>;
  const parentsOf = (object: CommitObject) =>
    [...object.headers.matchAll(/^parent ([0-9a-f]+)$/gm)].map(
      (match) => match[1]!,
    );
  function unsigned(object: CommitObject, oid: string) {
    if (/^(gpgsig(?:-sha256)?|mergetag) /m.test(object.headers))
      throw new Error(
        `Cannot rewrite signed commit or merge tag ${oid.slice(0, 12)}`,
      );
  }
  async function writeCommit(
    object: CommitObject,
    parents: string[],
    tree?: string,
    message = object.message,
  ) {
    let headers = object.headers.replace(/^parent [0-9a-f]+\n/gm, '');
    if (tree) headers = headers.replace(/^tree [0-9a-f]+$/m, `tree ${tree}`);
    headers = headers.replace(
      /^(tree [0-9a-f]+)\n/m,
      `$1\n${parents.map((parent) => `parent ${parent}\n`).join('')}`,
    );
    return (
      await inputGit(
        ['hash-object', '-t', 'commit', '-w', '--stdin'],
        headers + '\n\n' + message,
      )
    ).trim();
  }
  const treeOf = (object: CommitObject) => {
    const tree = /^tree ([0-9a-f]+)$/m.exec(object.headers)?.[1];
    if (!tree) throw new Error('Invalid commit tree');
    return tree;
  };
  async function synthetic(tree: string, parent?: string) {
    const object = `tree ${tree}\n${parent ? `parent ${parent}\n` : ''}author Git Lift <git-lift@invalid> 0 +0000\ncommitter Git Lift <git-lift@invalid> 0 +0000\n\nTemporary merge\n`;
    return (
      await inputGit(['hash-object', '-t', 'commit', '-w', '--stdin'], object)
    ).trim();
  }
  async function applyTree(base: string, ours: string, theirs: string) {
    const ancestor = await synthetic(base);
    const left = await synthetic(ours, ancestor);
    const right = await synthetic(theirs, ancestor);
    try {
      return (
        await rawGit('merge-tree', '--write-tree', '--no-messages', left, right)
      ).trim();
    } catch (error) {
      if (error instanceof GitError && error.exitCode === 1)
        throw new Error('Cannot swap commits because their changes conflict', {
          cause: error,
        });
      throw error;
    }
  }

  /** A snapshot of local refs and the history reachable from them. */
  async function rewrite(
    start: string,
    action: (context: {
      before: Ref[];
      descendants: string[];
      rewritten: Map<string, string>;
    }) => Promise<string>,
    validate?: () => Promise<void>,
  ) {
    if (!/^[0-9a-f]{40,64}$/.test(start)) throw new Error('Invalid commit ID');
    await checkInProgress();
    const before = await branches();
    const contained = new Set(
      (
        await rawGit(
          'for-each-ref',
          '--contains',
          start,
          '--format=%(refname)',
          'refs/heads/',
        )
      )
        .split('\n')
        .filter(Boolean),
    );
    const affected = before.filter((ref) => contained.has(ref.name));
    if (!affected.length)
      throw new Error('No local branch contains this commit');
    await checkWorktrees(new Set(affected.map((ref) => ref.name)));
    const descendants = (
      await rawGit(
        'rev-list',
        '--reverse',
        '--topo-order',
        ...affected.map((ref) => ref.oid),
        '--not',
        start,
      )
    )
      .split('\n')
      .filter(Boolean);
    const rewritten = new Map<string, string>();
    await validate?.();
    const selected = await action({ before, descendants, rewritten });
    if (!rewritten.size) return selected;
    for (const current of descendants) {
      if (rewritten.has(current)) continue;
      const object = await commit(current);
      const parents = parentsOf(object);
      if (!parents.some((parent) => rewritten.has(parent))) continue;
      unsigned(object, current);
      rewritten.set(
        current,
        await writeCommit(
          object,
          parents.map((parent) => rewritten.get(parent) ?? parent),
        ),
      );
    }
    await checkInProgress();
    await checkWorktrees(new Set(affected.map((ref) => ref.name)));
    await validate?.();
    const after = await branches();
    if (JSON.stringify(before) !== JSON.stringify(after))
      throw new Error(
        'Local branches changed while preparing the rewrite; try again',
      );
    const commands = affected.map((ref) => {
      const replacement = rewritten.get(ref.oid);
      if (!replacement) throw new Error(`Cannot rewrite branch ${ref.name}`);
      return `update ${ref.name} ${replacement} ${ref.oid}`;
    });
    commands.push(
      ...before
        .filter((ref) => !contained.has(ref.name))
        .map((ref) => `verify ${ref.name} ${ref.oid}`),
    );
    await inputGit(
      ['update-ref', '--stdin', '-m', 'git-lift: rewrite commits'],
      ['start', ...commands, 'prepare', 'commit', ''].join('\n'),
    );
    return selected;
  }

  async function pair(oid: string, direction: 'up' | 'down') {
    if (!/^[0-9a-f]{40,64}$/.test(oid)) throw new Error('Invalid commit ID');
    const graph = (await rawGit('rev-list', '--all', '--children'))
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' '));
    const children = (id: string) =>
      graph.find((row) => row[0] === id)?.slice(1) ?? [];
    const selected = await commit(oid);
    let older: string;
    let newer: string;
    if (direction === 'down') {
      if (parentsOf(selected).length !== 1)
        throw new Error('Cannot rewrite a root or merge commit');
      older = parentsOf(selected)[0]!;
      newer = oid;
    } else {
      const next = children(oid);
      if (next.length !== 1)
        throw new Error(
          'Cannot move a commit across a fork or without a child',
        );
      older = oid;
      newer = next[0]!;
    }
    const first = await commit(older);
    const second = await commit(newer);
    if (
      parentsOf(second).length !== 1 ||
      parentsOf(second)[0] !== older ||
      parentsOf(first).length > 1 ||
      children(older).length !== 1 ||
      children(older)[0] !== newer
    )
      throw new Error('Cannot rewrite across a fork or merge');
    // Reject forks and merges in the affected descendants as well.
    let current = newer;
    for (;;) {
      const next = children(current);
      if (next.length > 1) throw new Error('Cannot rewrite across a fork');
      if (!next.length) break;
      current = next[0]!;
      if (parentsOf(await commit(current)).length !== 1)
        throw new Error('Cannot rewrite across a merge');
    }
    unsigned(first, older);
    unsigned(second, newer);
    return { older, newer, first, second };
  }

  return {
    async canRewordCommits() {
      await checkInProgress();
      return true;
    },
    async getCommitMessage(oid) {
      return (await commit(oid)).message.replace(/\n$/, '');
    },
    async rewordCommit(oid, message) {
      if (!message.trim() || message.includes('\0'))
        throw new Error('Commit message cannot be empty or contain NUL');
      return rewrite(oid, async ({ rewritten }) => {
        const original = await commit(oid);
        const newMessage = message.endsWith('\n') ? message : message + '\n';
        if (newMessage === original.message) return oid;
        unsigned(original, oid);
        const replacement = await writeCommit(
          original,
          parentsOf(original),
          undefined,
          newMessage,
        );
        rewritten.set(oid, replacement);
        return replacement;
      });
    },
    async moveCommit(oid, direction) {
      const { older, newer, first, second } = await pair(oid, direction);
      const previous = parentsOf(first)[0];
      if (!previous) throw new Error('Cannot move a root commit');
      const validate = async () => {
        const current = await pair(oid, direction);
        if (current.older !== older || current.newer !== newer)
          throw new Error(
            'Commit history changed while preparing the rewrite; try again',
          );
      };
      return rewrite(
        older,
        async ({ before, rewritten }) => {
          if (before.some((ref) => ref.oid === older))
            throw new Error('Cannot move a commit at a branch tip');
          const baseTree = treeOf(await commit(previous));
          const firstTree = treeOf(first);
          const secondTree = treeOf(second);
          const movedTree = await applyTree(firstTree, baseTree, secondTree);
          const finalTree = await applyTree(baseTree, movedTree, firstTree);
          if (finalTree !== secondTree)
            throw new Error(
              'Cannot swap commits without changing the final tree',
            );
          const movedNewer = await writeCommit(second, [previous], movedTree);
          const movedOlder = await writeCommit(first, [movedNewer], finalTree);
          rewritten.set(older, movedOlder);
          rewritten.set(newer, movedOlder);
          return oid === older ? movedOlder : movedNewer;
        },
        validate,
      );
    },
    async squashCommit(oid, message) {
      if (!message.trim() || message.includes('\0'))
        throw new Error('Commit message cannot be empty or contain NUL');
      const { older, newer, first, second } = await pair(oid, 'down');
      const validate = async () => {
        const current = await pair(oid, 'down');
        if (current.older !== older || current.newer !== newer)
          throw new Error(
            'Commit history changed while preparing the rewrite; try again',
          );
      };
      return rewrite(
        older,
        async ({ before, rewritten }) => {
          if (before.some((ref) => ref.oid === older))
            throw new Error('Cannot squash a commit at a branch tip');
          const combined = await writeCommit(
            first,
            parentsOf(first),
            treeOf(second),
            message.endsWith('\n') ? message : message + '\n',
          );
          rewritten.set(older, combined);
          rewritten.set(newer, combined);
          return combined;
        },
        validate,
      );
    },
  };
}
