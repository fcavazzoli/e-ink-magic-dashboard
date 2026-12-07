import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Card 1.37: the documents for contributors stay true to the repository. A contributor follows
// only `docs/plugins.md` (and the files that it links), so a link to a file or a heading that
// does not exist, a `pnpm` command that is not a script, a code path that is not in the
// repository or a CODEOWNERS path that matches nothing is a place where the reader gets stuck,
// or a review rule that protects nothing [PROPOSED, ADR-0018, row "Contributor documents"].

const repoRoot = join(import.meta.dirname, '..');
const documents = ['docs/plugins.md', 'CONTRIBUTING.md', 'docs/security/threat-model.md', '.github/pull_request_template.md'];
const read = (path: string): string => readFileSync(join(repoRoot, path), 'utf8');

/** The anchor that GitHub gives a heading: lowercase, no punctuation, a `-` for each space. */
const slugOf = (heading: string): string =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replaceAll(' ', '-');

/** The text of a document without its fenced code blocks (a link or a `#` comment in a code block is not a link or a heading). */
const proseOf = (markdown: string): string => markdown.replace(/^```[\s\S]*?^```/gm, '');

/** The anchors of the headings outside code blocks. A repeated heading gets `-1`, `-2` and so on, as on GitHub. */
const anchorsOf = (markdown: string): Set<string> => {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const match of proseOf(markdown).matchAll(/^#{1,6} (.+)$/gm)) {
    const slug = slugOf((match[1] ?? '').replaceAll('`', ''));
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return anchors;
};

describe('contributor documents', () => {
  it('a comment in a code block is not a heading, and a repeated heading gets a suffix', () => {
    const anchors = anchorsOf('# Guide\n\n```bash\n# install\n```\n\n## Steps\n\n## Steps\n');
    expect([...anchors]).toEqual(['guide', 'steps', 'steps-1']);
  });

  it.each(documents)('%s: each relative link names a file and a heading that exist', (document) => {
    const markdown = read(document);
    const broken: string[] = [];
    for (const match of proseOf(markdown).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = match[1] ?? '';
      if (/^[a-z]+:/i.test(target)) continue;
      const [path = '', anchor] = target.split('#');
      const file = path === '' ? join(repoRoot, document) : join(repoRoot, dirname(document), path);
      if (!existsSync(file)) {
        broken.push(`${target}: no file`);
        continue;
      }
      if (anchor !== undefined && !(statSync(file).isFile() && anchorsOf(readFileSync(file, 'utf8')).has(anchor))) {
        broken.push(`${target}: no heading #${anchor}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it('docs/plugins.md and CONTRIBUTING.md name only pnpm commands that exist', () => {
    const scripts = Object.keys((JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts);
    const builtIns = ['install', 'add', 'turbo', '--filter', '--version'];
    const unknown = ['docs/plugins.md', 'CONTRIBUTING.md'].flatMap((document) =>
      [...read(document).matchAll(/\bpnpm ([a-z:-]+)/g)]
        .map((match) => match[1] ?? '')
        .filter((command) => !scripts.includes(command) && !builtIns.includes(command))
        .map((command) => `${document}: pnpm ${command}`),
    );
    expect(unknown).toEqual([]);
  });

  it.each(['docs/plugins.md', 'docs/security/threat-model.md'])('%s: each repository path in code text exists', (document) => {
    const paths = [...read(document).matchAll(/`((?:apps|packages|tools|docs|tests|\.github)\/[^`<>*\s]+|[a-z-]+\.(?:yaml|json|js))`/g)]
      .map((match) => match[1] ?? '')
      // A path of a plugin of the examples is made by the reader.
      .filter((path) => !/^packages\/(widgets|providers)\/src\/(price-changes|crypto-prices)\/|^packages\/capabilities\/src\/weather-forecast\.ts$/.test(path))
      .filter((path) => !['licenses.json', 'plugins.snapshot.json', 'package.json'].includes(path));
    expect(paths.length).toBeGreaterThan(0);
    expect([...new Set(paths)].filter((path) => !existsSync(join(repoRoot, path.replace(/\/$/, ''))))).toEqual([]);
  });

  it('each path of .github/CODEOWNERS matches a file of the repository', () => {
    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', 'dist', '.git', '.turbo'].includes(entry.name)) continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else files.push(relative(repoRoot, path).split(sep).join('/'));
      }
    };
    walk(repoRoot);
    const patterns = read('.github/CODEOWNERS')
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('#'))
      .map((line) => line.split(/\s+/));
    expect(patterns.length).toBeGreaterThan(0);
    const unmatched = patterns
      .filter(([pattern = '', ...owners]) => {
        expect(owners).toEqual(['@fcavazzoli']);
        // CODEOWNERS patterns of this file: `/path/` (a folder), `/path` (a file), `/path*` and `name` (anywhere).
        const regex = new RegExp(
          `^${pattern.startsWith('/') ? '' : '(?:.*/)?'}${pattern.replace(/^\//, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}${pattern.endsWith('/') ? '' : '$'}`,
        );
        return !files.some((file) => regex.test(file));
      })
      .map(([pattern]) => pattern);
    expect(unmatched).toEqual([]);
  });
});
