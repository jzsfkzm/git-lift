import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { partialPatch, patchTargets } from './partial-patch.js';
import { runGit, type Git } from './run-git.js';
import type { StagingOperations } from './staging.js';
import { hasStagedChanges, type BranchInfo } from './status.js';

export type Selection = {
  path: string;
  hunk?: number;
  block?: number;
  ranges?: [number, number][];
};
export type Group<T = Selection> = { message: string; changes: T[] };
type Change = Selection & {
  staged: boolean;
  paths: string[];
  patch: string;
  wholeDiff: string;
  worktreeHash?: string;
  lineRows?: number[];
};

function partialsFor(changes: Change[]): { patch: string; zero: boolean }[] {
  const first = changes[0]!;
  if (!first.ranges) {
    return [...changes]
      .sort((a, b) => (b.block ?? b.hunk!) - (a.block ?? a.hunk!))
      .map((change) => ({ patch: change.patch, zero: Boolean(change.block) }));
  }
  const targets = new Map(
    patchTargets(first.wholeDiff).map((item) => [item.row, item]),
  );
  const byHunk = new Map<number, number[]>();
  for (const change of changes) {
    for (const row of change.lineRows ?? []) {
      const target = targets.get(row);
      if (!target || target.row === target.hunk)
        throw new Error('Invalid diff line selection');
      const selected = byHunk.get(target.hunk) ?? [];
      selected.push(row);
      byHunk.set(target.hunk, selected);
    }
  }
  return [...byHunk.entries()]
    .sort(([a], [b]) => b - a)
    .map(([, rows]) => ({
      patch: partialPatch(first.wholeDiff, rows, false),
      zero: false,
    }));
}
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
      const seen = new Map<string, { kind: string; numbers: Set<number> }>();
      for (const group of request) {
        const changes: Change[] = [];
        for (const { path, hunk, block, ranges } of group.changes) {
          if (
            Number(hunk !== undefined) +
              Number(block !== undefined) +
              Number(ranges !== undefined) >
            1
          )
            throw new Error('Overlapping selections for ' + path);
          const file = files.find((item) => item.path === path);
          if (!file || path.endsWith('/') || path.includes('\uFFFD'))
            throw new Error('No eligible change for ' + path);
          const staged = hasStagedChanges(file);
          const paths =
            file.index === 'R' && file.origPath
              ? [file.origPath, path]
              : [path];
          const wholeDiff = await staging.getDiff(file, { staged });
          if (
            !wholeDiff ||
            /^Binary files .* differ$/m.test(wholeDiff) ||
            /^(?:index .* |(?:new|deleted) file mode )160000$/m.test(wholeDiff)
          )
            throw new Error('Unsupported file: ' + path);
          let patch = wholeDiff;
          let hash: string | undefined;
          let lineRows: number[] | undefined;
          if (ranges) {
            if (staged || file.worktree !== 'M' || !ranges.length)
              throw new Error('Expected unstaged text lines in ' + path);
            const targets = patchTargets(wholeDiff).filter(
              (t) => t.row !== t.hunk,
            );
            const rows = new Set<number>();
            for (const [start, end] of ranges) {
              if (
                !Number.isSafeInteger(start) ||
                !Number.isSafeInteger(end) ||
                start < 1 ||
                start > end ||
                end > wholeDiff.split('\n').length
              )
                throw new Error('Invalid diff line range in ' + path);
              const matching = targets.filter(
                (t) => t.row + 1 >= start && t.row + 1 <= end,
              );
              if (!matching.length)
                throw new Error('No changed lines in range for ' + path);
              for (const target of matching) {
                if (rows.has(target.row))
                  throw new Error('Overlapping selections for ' + path);
                rows.add(target.row);
              }
            }
            lineRows = [...rows];
            const change: Change = {
              path,
              ranges,
              lineRows,
              staged,
              paths,
              patch: '',
              wholeDiff,
            };
            patch = partialsFor([change])
              .map((part) => part.patch)
              .join('\n');
            hash = await worktreeHash(path);
            if ((await staging.getDiff(file, { staged })) !== wholeDiff)
              changed();
          }
          for (const name of paths) {
            const kind = ranges
              ? 'lines'
              : block
                ? 'block'
                : hunk
                  ? 'hunk'
                  : 'file';
            const numbers = lineRows ?? [block ?? hunk ?? 0];
            const used = seen.get(name) ?? { kind, numbers: new Set<number>() };
            if (
              used.kind !== kind ||
              (kind === 'file' && used.numbers.size) ||
              numbers.some((n) => used.numbers.has(n))
            )
              throw new Error('Overlapping selections for ' + name);
            for (const number of numbers) used.numbers.add(number);
            seen.set(name, used);
          }
          if (hunk !== undefined || block !== undefined) {
            const source =
              block === undefined
                ? wholeDiff
                : await git(
                    '--literal-pathspecs',
                    'diff',
                    '--no-color',
                    '--no-ext-diff',
                    '--no-textconv',
                    '--src-prefix=a/',
                    '--dst-prefix=b/',
                    '--unified=0',
                    '--',
                    path,
                  );
            const target = patchTargets(source).filter((t) => t.row === t.hunk)[
              (block ?? hunk)! - 1
            ];
            if (staged || file.worktree !== 'M' || !target)
              throw new Error('Expected an unstaged text hunk in ' + path);
            patch = partialPatch(source, target.row, false);
            hash = await worktreeHash(path);
            if ((await staging.getDiff(file, { staged })) !== wholeDiff)
              changed();
          }
          changes.push({
            path,
            hunk,
            block,
            ranges,
            lineRows,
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
        // Validate every selected file and partial patch before the first
        // commit, so a later invalid block cannot leave a partial series.
        const files = await verify();
        const partials = new Map<string, Change[]>();
        const checked = new Map<string, { diff: string; hash?: string }>();
        for (const group of plan.groups) {
          for (const change of group.changes) {
            if (change.staged) continue;
            const file = files.find((item) => item.path === change.path);
            if (!file || hasStagedChanges(file)) changed();
            let snapshot = checked.get(change.path);
            if (!snapshot) {
              snapshot = {
                diff: await staging.getDiff(file, { staged: false }),
                hash: change.worktreeHash
                  ? await worktreeHash(change.path)
                  : undefined,
              };
              checked.set(change.path, snapshot);
            }
            if (
              snapshot.diff !== change.wholeDiff ||
              (change.worktreeHash && snapshot.hash !== change.worktreeHash)
            )
              changed();
            if (change.hunk || change.block || change.ranges) {
              const parts = partials.get(change.path) ?? [];
              parts.push(change);
              partials.set(change.path, parts);
            }
          }
        }
        for (const parts of partials.values()) {
          for (let count = 1; count <= parts.length; count++) {
            await isolated('read-tree', stagedTree);
            for (const part of partialsFor(parts.slice(0, count))) {
              await runGit(
                [
                  'apply',
                  '--cached',
                  '--whitespace=nowarn',
                  ...(part.zero ? ['--unidiff-zero'] : []),
                  '-',
                ],
                { ...options, input: part.patch },
              );
            }
          }
        }
        if (branch.oid) await isolated('read-tree', branch.oid);
        else await isolated('read-tree', '--empty');
        const hunks = new Map<string, Change[]>();
        for (const [i, group] of plan.groups.entries()) {
          const files = await verify();
          const sync: string[] = [];
          for (const change of group.changes) {
            const { path, paths, staged, hunk, block, ranges, wholeDiff } =
              change;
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
            if (hunk || block || ranges) {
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
              for (const part of partialsFor(selected)) {
                await runGit(
                  [
                    'apply',
                    '--cached',
                    '--whitespace=nowarn',
                    ...(part.zero ? ['--unidiff-zero'] : []),
                    '-',
                  ],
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
