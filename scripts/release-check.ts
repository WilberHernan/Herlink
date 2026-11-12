import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';

import { checkRelease } from '../src/lib/release.js';

function flag(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((argument) => argument.startsWith(prefix));
  if (inline) {
    return inline.slice(prefix.length);
  }

  const index = process.argv.indexOf(`--${name}`);
  if (index !== -1 && index + 1 < process.argv.length) {
    return process.argv[index + 1];
  }

  return undefined;
}

function readTag(): string | null {
  const explicit = flag('tag');
  if (explicit !== undefined) {
    return explicit.trim() || null;
  }

  try {
    return (
      execFileSync('git', ['describe', '--tags', '--exact-match', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

const packageJson = JSON.parse(await readFile('package.json', 'utf8')) as { version?: string };
if (!packageJson.version) {
  console.error('release-check: package.json has no version');
  process.exit(1);
}

const changelog = await readFile('CHANGELOG.md', 'utf8');
const tag = readTag();
const problems = checkRelease({ version: packageJson.version, changelog, tag });

if (problems.length > 0) {
  for (const problem of problems) {
    console.error(`release-check: ${problem.message}`);
  }
  process.exit(1);
}

console.log(
  `release-check: ${packageJson.version} is consistent${tag ? ` with tag ${tag}` : ' (no tag at HEAD)'}.`,
);
