import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { createTempRepo, type TempRepo } from '../test/temp-repo.js';
import { resolveRef } from './refs.js';

describe('resolveRef', () => {
  let repo: TempRepo;

  beforeEach(async () => {
    repo = await createTempRepo();
  });

  afterEach(async () => {
    await repo.remove();
  });

  it('resolves a ref to the commit it points at', async () => {
    await repo.write('file.txt', '');
    await repo.commitAll('first commit');

    const oid = await resolveRef(repo.git, 'refs/heads/main');

    expect(oid).toMatch(/^[0-9a-f]{40}$/);
    await expect(resolveRef(repo.git, 'HEAD')).resolves.toBe(oid);
  });

  it('is undefined for a ref that does not exist', async () => {
    await repo.write('file.txt', '');
    await repo.commitAll('first commit');

    await expect(
      resolveRef(repo.git, 'refs/heads/nope'),
    ).resolves.toBeUndefined();
  });

  it('is undefined for HEAD before the first commit', async () => {
    await expect(resolveRef(repo.git, 'HEAD')).resolves.toBeUndefined();
  });

  it('rejects when git fails for another reason', async () => {
    await repo.remove();

    await expect(resolveRef(repo.git, 'HEAD')).rejects.toThrow(
      'could not run git',
    );
  });
});
