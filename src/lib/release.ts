export type ReleaseProblemCode =
  | 'missing-entry'
  | 'unreleased-top'
  | 'version-mismatch'
  | 'tag-mismatch'
  | 'empty-entry';

export type ReleaseProblem = {
  code: ReleaseProblemCode;
  message: string;
};

export type ReleaseFacts = {
  version: string;
  changelog: string;
  tag?: string | null;
};

export type ChangelogEntry = {
  version: string;
  body: string;
};

const VERSION_HEADING = /^##\s+\[([^\]]+)\](?:\s+-\s+.*)?\s*$/;
const PLAIN_HEADING = /^##\s+([^\s[\]]+)(?:\s+-\s+.*)?\s*$/;
const NEXT_HEADING = /^##\s+/;
const USER_FACING_LINE = /^\s*[-*]\s+\S/m;

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

export function isUnreleased(version: string): boolean {
  return version.trim().toLowerCase() === 'unreleased';
}

export function parseTopEntry(changelog: string): ChangelogEntry | null {
  const lines = changelog.split(/\r?\n/);
  let start = -1;
  let version = '';

  for (let index = 0; index < lines.length; index += 1) {
    const match = VERSION_HEADING.exec(lines[index]) ?? PLAIN_HEADING.exec(lines[index]);
    if (match) {
      start = index;
      version = match[1].trim();
      break;
    }
  }

  if (start === -1) {
    return null;
  }

  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (NEXT_HEADING.test(lines[index])) {
      end = index;
      break;
    }
  }

  return { version, body: lines.slice(start + 1, end).join('\n') };
}

export function hasUserFacingLine(entry: ChangelogEntry): boolean {
  return USER_FACING_LINE.test(entry.body);
}

export function checkRelease(facts: ReleaseFacts): ReleaseProblem[] {
  const entry = parseTopEntry(facts.changelog);
  if (!entry) {
    return [
      {
        code: 'missing-entry',
        message: 'CHANGELOG.md has no "## [version]" entry',
      },
    ];
  }

  const problems: ReleaseProblem[] = [];
  const expected = normalizeVersion(facts.version);

  if (isUnreleased(entry.version)) {
    problems.push({
      code: 'unreleased-top',
      message: 'the top CHANGELOG.md entry is Unreleased; publish a versioned entry',
    });
  } else if (normalizeVersion(entry.version) !== expected) {
    problems.push({
      code: 'version-mismatch',
      message: `package.json is ${expected}, but the top CHANGELOG.md entry is ${normalizeVersion(entry.version)}`,
    });
  }

  const tag = facts.tag?.trim();
  if (tag) {
    const tagVersion = normalizeVersion(tag);
    if (tagVersion !== expected) {
      problems.push({
        code: 'tag-mismatch',
        message: `tag ${tag} is ${tagVersion}, but package.json is ${expected}`,
      });
    }
  }

  if (!hasUserFacingLine(entry)) {
    problems.push({
      code: 'empty-entry',
      message: `the ${normalizeVersion(entry.version)} changelog entry has no user-facing line`,
    });
  }

  return problems;
}
