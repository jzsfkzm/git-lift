import os from 'node:os';

/**
 * Makes every `git` process spawned by tests ignore the developer's own
 * configuration (signing, hooks, aliases, default branch, language, ...), and
 * gives it an identity so tests can commit.
 *
 * This has to happen here rather than in a test file: Jest gives each test
 * file a copy of `process.env`, which child processes do not inherit.
 */
export default function globalSetup() {
  Object.assign(process.env, {
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_AUTHOR_EMAIL: 'author@example.com',
    GIT_COMMITTER_NAME: 'Test Committer',
    GIT_COMMITTER_EMAIL: 'committer@example.com',
    // Tests assert on messages git prints, which must not be translated.
    LC_ALL: 'C',
  });
}
