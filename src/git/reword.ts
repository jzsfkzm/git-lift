import { access } from 'node:fs/promises';
import path from 'node:path';
import { runGit, type Git } from './run-git.js';

export type RewordOperations = {
  /** Whether the repository state permits editing commit messages. */
  canRewordCommits: () => Promise<boolean>;
  getCommitMessage: (oid: string) => Promise<string>;
  rewordCommit: (oid: string, message: string) => Promise<string>;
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

  return {
    async canRewordCommits() {
      await checkInProgress();
      return true;
    },
    async getCommitMessage(oid) {
      return (await commit(oid)).message.replace(/\n$/, '');
    },
    async rewordCommit(oid, message) {
      if (!/^[0-9a-f]{40,64}$/.test(oid)) throw new Error('Invalid commit ID');
      if (!message.trim() || message.includes('\0'))
        throw new Error('Commit message cannot be empty or contain NUL');
      await checkInProgress();
      const before = await branches();
      const contained = new Set(
        (
          await rawGit(
            'for-each-ref',
            '--contains',
            oid,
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
      const original = await commit(oid);
      const newMessage = message.endsWith('\n') ? message : message + '\n';
      if (newMessage === original.message) return oid;
      const descendants = (
        await rawGit(
          'rev-list',
          '--reverse',
          '--topo-order',
          ...affected.map((ref) => ref.oid),
          '--not',
          oid,
        )
      )
        .split('\n')
        .filter(Boolean);
      const rewritten = new Map<string, string>();
      for (const current of [oid, ...descendants]) {
        const object = current === oid ? original : await commit(current);
        const parents = [
          ...object.headers.matchAll(/^parent ([0-9a-f]+)$/gm),
        ].map((match) => match[1]!);
        if (current !== oid && !parents.some((parent) => rewritten.has(parent)))
          continue;
        if (/^(gpgsig(?:-sha256)?|mergetag) /m.test(object.headers))
          throw new Error(
            `Cannot rewrite signed commit or merge tag ${current.slice(0, 12)}`,
          );
        const headers = object.headers.replace(
          /^parent ([0-9a-f]+)$/gm,
          (_, parent: string) => `parent ${rewritten.get(parent) ?? parent}`,
        );
        const replacement = await inputGit(
          ['hash-object', '-t', 'commit', '-w', '--stdin'],
          headers + '\n\n' + (current === oid ? newMessage : object.message),
        );
        rewritten.set(current, replacement.trim());
      }
      await checkInProgress();
      await checkWorktrees(new Set(affected.map((ref) => ref.name)));
      const after = await branches();
      if (JSON.stringify(before) !== JSON.stringify(after))
        throw new Error(
          'Local branches changed while preparing the rewrite; try again',
        );
      const commands = affected.map(
        (ref) => `update ${ref.name} ${rewritten.get(ref.oid)!} ${ref.oid}`,
      );
      // Verify every observed branch, including those outside the rewritten history.
      commands.push(
        ...before
          .filter((ref) => !contained.has(ref.name))
          .map((ref) => `verify ${ref.name} ${ref.oid}`),
      );
      await inputGit(
        ['update-ref', '--stdin', '-m', 'git-lift: edit commit message'],
        ['start', ...commands, 'prepare', 'commit', ''].join('\n'),
      );
      return rewritten.get(oid)!;
    },
  };
}
