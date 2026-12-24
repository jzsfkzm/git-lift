#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { render } from 'ink';
import { preferencePath } from './models.js';
import { App } from './app.js';
import { errorMessage } from './error-message.js';
import { openRepository } from './git/repository.js';

const USAGE = `Usage: git-lift [options]

Interactive terminal UI for everyday git operations. Run it inside a git
repository to work with its branches, its staging area and its stashes.

Options:
  -h, --help     Show this help
  -v, --version  Show the version number
`;

function readVersion(): string {
  // Resolves to the package root from both `src/` and `dist/`.
  const manifestUrl = new URL('../package.json', import.meta.url);
  const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8')) as {
    version: string;
  };
  return manifest.version;
}

async function main(argv: string[]): Promise<number> {
  let flags;
  try {
    flags = parseArgs({
      args: argv,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    }).values;
  } catch (error) {
    process.stderr.write(`git-lift: ${errorMessage(error)}\n\n${USAGE}`);
    return 2;
  }

  if (flags.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  if (flags.version) {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }

  let repository;
  try {
    repository = await openRepository(process.cwd());
  } catch (error) {
    process.stderr.write(`git-lift: ${errorMessage(error)}\n`);
    return 1;
  }

  // The views fill the terminal, so they get a screen of their own and leave
  // the scrollback as it was. Ink ignores this without a TTY.
  const app = render(
    <App repository={repository} modelPreferences={preferencePath()} />,
    {
      alternateScreen: true,
      kittyKeyboard: {
        mode: 'auto',
        flags: ['reportAllKeysAsEscapeCodes', 'reportAssociatedText'],
      },
    },
  );
  await app.waitUntilExit();
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
