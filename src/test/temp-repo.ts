import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runGit } from '../git/run-git.js';

export type TempRepo = {
  /** Absolute, symlink-free path of the repository root. */
  dir: string;
  /** Runs git inside the repository. */
  git(...args: string[]): Promise<string>;
  /** Writes a file, creating parent directories. `file` is relative to `dir`. */
  write(file: string, content: string): Promise<void>;
  /** Stages everything and commits it. */
  commitAll(message: string): Promise<void>;
  remove(): Promise<void>;
};

/** Creates an empty directory under the system temp directory. */
export async function createTempDir(): Promise<string> {
  // macOS temp paths go through a symlink, while git reports resolved paths.
  return realpath(await mkdtemp(path.join(os.tmpdir(), 'git-cli-test-')));
}

/** Creates a real, empty git repository on branch `main`. */
export async function createTempRepo(): Promise<TempRepo> {
  const dir = await createTempDir();
  await runGit(['init', '--quiet', '--initial-branch=main'], { cwd: dir });
  return tempRepoAt(dir);
}

/** Clones `origin` into a new directory, with `origin` as its remote. */
export async function cloneTempRepo(origin: TempRepo): Promise<TempRepo> {
  const dir = await createTempDir();
  await runGit(['clone', '--quiet', origin.dir, '.'], { cwd: dir });
  return tempRepoAt(dir);
}

function tempRepoAt(dir: string): TempRepo {
  const git = (...args: string[]) => runGit(args, { cwd: dir });

  return {
    dir,
    git,

    async write(file, content) {
      const target = path.join(dir, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
    },

    async commitAll(message) {
      await git('add', '--all');
      await git('commit', '--quiet', '--message', message);
    },

    async remove() {
      await rm(dir, { recursive: true, force: true });
    },
  };
}
