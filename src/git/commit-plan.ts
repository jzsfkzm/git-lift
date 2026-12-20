import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { partialPatch, patchTargets } from './partial-patch.js';
import { runGit, type Git } from './run-git.js';
import type { StagingOperations } from './staging.js';
import { hasStagedChanges, type BranchInfo } from './status.js';

export type Selection = { path: string; hunk?: number };
export type Group<T = Selection> = { message: string; changes: T[] };
type Change = Selection & {
  staged: boolean;
  paths: string[];
  patch: string;
  wholeDiff: string;
  worktreeHash?: string;
};
export type Plan = {
  branch: BranchInfo;
  index: string;
  groups: Group<Change>[];
};
export type CommitPlans = {
  reviewPlan: (groups: Group[]) => Promise<Plan>;
  commitPlan: (
    plan: Plan,
    progress: (completed: number) => void,
  ) => Promise<void>;
};

function changed(): never {
  throw new Error('Checkout, index or files changed. Review the plan again.');
}

export function createCommitPlans(
  root: string,
  git: Git,
  staging: StagingOperations,
): CommitPlans {
  const index = () => git('ls-files', '--stage', '-z');
  const worktreeHash = async (path: string) =>
    createHash('sha256')
      .update(await readFile(join(root, path)))
      .digest('hex');
  async function checkout() {
    const { branch, files } = await staging.getStatus();
    if (files.some((file) => file.conflicted))
      throw new Error('Resolve conflicts before splitting commits');
    for (const name of [
      'MERGE_HEAD',
      'CHERRY_PICK_HEAD',
      'REVERT_HEAD',
      'rebase-merge',
      'rebase-apply',
      'sequencer',
    ]) {
      const path = (
        await git('rev-parse', '--path-format=absolute', '--git-path', name)
      ).trimEnd();
      if (
        await stat(path).then(
          () => true,
          (error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return false;
            throw error;
          },
        )
      )
        throw new Error('Finish the current Git operation first');
    }
    return { branch, files };
  }

  return {
    async reviewPlan(request) {
      const { branch, files } = await checkout();
      const original = await index();
      const groups: Plan['groups'] = [];
      const seen = new Map<string, Set<number>>();
      for (const group of request) {
        const changes: Change[] = [];
        for (const { path, hunk } of group.changes) {
          const file = files.find((item) => item.path === path);
          if (!file || path.endsWith('/') || path.includes('\uFFFD'))
            throw new Error('No eligible change for ' + path);
          const staged = hasStagedChanges(file);
          const paths =
            file.index === 'R' && file.origPath
              ? [file.origPath, path]
              : [path];
          for (const name of paths) {
            const used = seen.get(name) ?? new Set<number>();
            if (used.size && (!hunk || used.has(0) || used.has(hunk)))
              throw new Error('Overlapping selections for ' + name);
            used.add(hunk ?? 0);
            seen.set(name, used);
          }
          const wholeDiff = await staging.getDiff(file, { staged });
          if (
            !wholeDiff ||
            /^Binary files .* differ$/m.test(wholeDiff) ||
            /^(?:index .* |(?:new|deleted) file mode )160000$/m.test(wholeDiff)
          )
            throw new Error('Unsupported file: ' + path);
          let patch = wholeDiff;
          let hash: string | undefined;
          if (hunk !== undefined) {
            const target = patchTargets(wholeDiff).filter(
              (t) => t.row === t.hunk,
            )[hunk - 1];
            if (staged || file.worktree !== 'M' || !target)
              throw new Error('Expected an unstaged text hunk in ' + path);
            patch = partialPatch(wholeDiff, target.row, false);
            hash = await worktreeHash(path);
            if ((await staging.getDiff(file, { staged })) !== wholeDiff)
              changed();
          }
          changes.push({
            path,
            hunk,
            paths,
            staged,
            patch,
            wholeDiff,
            worktreeHash: hash,
          });
        }
        groups.push({ message: group.message, changes });
      }
      return { branch, index: original, groups };
    },

    async commitPlan(plan, progress) {
      const dir = await mkdtemp(join(tmpdir(), 'git-lift-'));
      try {
        const options = { cwd: root, indexFile: join(dir, 'index') };
        const isolated: Git = (...args) => runGit(args, options);
        let { branch, index: expected } = plan;
        async function verify() {
          const current = await checkout();
          if (
            current.branch.head !== branch.head ||
            current.branch.oid !== branch.oid ||
            (await index()) !== expected
          )
            changed();
          return current.files;
        }
        await verify();
        const stagedTree = (await git('write-tree')).trim();
        if (branch.oid) await isolated('read-tree', branch.oid);
        else await isolated('read-tree', '--empty');
        const hunks = new Map<string, Change[]>();
        for (const [i, group] of plan.groups.entries()) {
          const files = await verify();
          const sync: string[] = [];
          for (const change of group.changes) {
            const { path, paths, staged, hunk, wholeDiff } = change;
            if (staged) {
              await isolated(
                '--literal-pathspecs',
                'reset',
                '--quiet',
                stagedTree,
                '--',
                ...paths,
              );
              continue;
            }
            const file = files.find((f) => f.path === path);
            if (!file || hasStagedChanges(file)) changed();
            sync.push(path);
            if (hunk) {
              if ((await worktreeHash(path)) !== change.worktreeHash) changed();
              // Rebuild this file from its original index version. Applying
              // bottom-up keeps the original line numbers valid after inserts.
              const selected = hunks.get(path) ?? [];
              if (
                !selected.length &&
                (await staging.getDiff(file, { staged: false })) !== wholeDiff
              )
                changed();
              selected.push(change);
              hunks.set(path, selected);
              await isolated(
                '--literal-pathspecs',
                'reset',
                '--quiet',
                stagedTree,
                '--',
                path,
              );
              for (const part of selected.sort((a, b) => b.hunk! - a.hunk!)) {
                await runGit(
                  ['apply', '--cached', '--whitespace=nowarn', '-'],
                  { ...options, input: part.patch },
                );
              }
            } else {
              if (
                (await staging.getDiff(file, { staged: false })) !== wholeDiff
              )
                changed();
              await isolated('--literal-pathspecs', 'add', '--', path);
            }
          }
          const tree = (await isolated('write-tree')).trim();
          await verify();
          await isolated('commit', '--quiet', '--message', group.message);
          progress(i + 1);
          const [oid, actual, ...parents] = (
            await git('log', '-1', '--format=%H %T %P')
          )
            .trim()
            .split(' ');
          if (actual !== tree || parents.join(' ') !== (branch.oid ?? ''))
            changed();
          branch = { ...branch, oid };
          await verify();
          // Only advance the real index for worktree paths just committed.
          // Already-staged entries (including partial files) stay untouched.
          if (sync.length)
            await git(
              '--literal-pathspecs',
              'reset',
              '--quiet',
              tree,
              '--',
              ...new Set(sync),
            );
          expected = await index();
          await isolated('read-tree', tree);
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
