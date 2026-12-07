import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { DEFAULT_CONFIG_PATH, loadServerConfig } from '../apps/server/src/config/server-config.ts';

// Card 2.15: a reader installs a device with only `docs/install.md`. A `pnpm` command that is not
// a script, a link to a file that does not exist, a config that the server rejects or a path that
// `update.sh` does not use is a place where the reader gets stuck.

const repoRoot = join(import.meta.dirname, '..');
const guidePath = 'docs/install.md';
const guide = readFileSync(join(repoRoot, guidePath), 'utf8');
const updateScript = readFileSync(join(repoRoot, 'infra/update/update.sh'), 'utf8');
const dockerfile = readFileSync(join(repoRoot, 'infra/armv7/Dockerfile'), 'utf8');

const scriptVariable = (text: string, name: string): string => {
  const value = new RegExp(`^(?:ARG )?${name}=(\\S+)$`, 'm').exec(text)?.[1];
  if (value === undefined) throw new Error(`no ${name}=`);
  return value;
};

/** The text of a document without its fenced code blocks (a `#` comment in a code block is not a heading). */
const proseOf = (markdown: string): string => markdown.replace(/^```[\s\S]*?^```/gm, '');

/** The anchors that GitHub gives the headings: lowercase, no punctuation, a `-` for each space. */
const anchorsOf = (markdown: string): Set<string> =>
  new Set(
    [...proseOf(markdown).matchAll(/^#{1,6} (.+)$/gm)].map((match) =>
      (match[1] ?? '')
        .replaceAll('`', '')
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replaceAll(' ', '-'),
    ),
  );

/** The JSON config blocks of the heredocs (`<<'JSON'` ... `JSON`). */
const configBlocks = [...guide.matchAll(/<<'JSON'\n([\s\S]*?)\nJSON\n/g)].map((match) => match[1] ?? '');

describe('docs/install.md', () => {
  it('names only pnpm commands that exist', () => {
    const scripts = Object.keys((JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts);
    const builtIns = ['install'];
    const unknown = [...guide.matchAll(/\bpnpm ([a-z][a-z0-9:-]*)/g)].map((match) => match[1] ?? '').filter((command) => !scripts.includes(command) && !builtIns.includes(command));
    expect(unknown).toEqual([]);
  });

  it('each relative link names a file and a heading that exist', () => {
    const broken = [...proseOf(guide).matchAll(/\]\(([^)\s]+)\)/g)]
      .map((match) => match[1] ?? '')
      .filter((target) => !/^[a-z]+:/i.test(target))
      .filter((target) => {
        const [path = '', anchor] = target.split('#');
        const file = path === '' ? join(repoRoot, guidePath) : join(repoRoot, dirname(guidePath), path);
        if (!existsSync(file)) return true;
        return anchor !== undefined && !(statSync(file).isFile() && anchorsOf(readFileSync(file, 'utf8')).has(anchor));
      });
    expect(broken).toEqual([]);
  });

  it('the config of the guide is valid for the server in production, and its health URL host is allowed', async () => {
    expect(configBlocks.length).toBeGreaterThan(0);
    for (const block of configBlocks) {
      const text = block.replaceAll('<pi>', 'magicdashboard');
      const config = await loadServerConfig({
        env: { NODE_ENV: 'production' },
        readFile: (path) => (path === DEFAULT_CONFIG_PATH ? Promise.resolve(text) : Promise.reject(new Error(`unexpected ${path}`))),
      });
      // update.sh polls /api/health on 127.0.0.1 when bindHost is 0.0.0.0.
      expect(config.bindHost).toBe('0.0.0.0');
      expect(config.allowedHosts).toContain('127.0.0.1');
      expect(config.allowedHosts).toContain('magicdashboard.local');
    }
  });

  it('uses the paths, the user and the Node of update.sh', () => {
    expect(scriptVariable(updateScript, 'CONFIG_PATH')).toBe(DEFAULT_CONFIG_PATH);
    expect(guide).toContain(DEFAULT_CONFIG_PATH);
    expect(guide).toContain(`${scriptVariable(updateScript, 'PREFIX')}/current`);
    expect(guide).toContain(`sudo -u ${scriptVariable(updateScript, 'SERVICE_USER')} `);
    expect(guide).toContain(`sudo ${scriptVariable(updateScript, 'NODE')} `);
  });

  it('installs the Node version and SHA-256 that the armv7 container pins', () => {
    const version = scriptVariable(dockerfile, 'NODE_VERSION');
    const sha256 = scriptVariable(dockerfile, 'NODE_SHA256');
    expect(guide).toContain(`https://nodejs.org/dist/v${version}/node-v${version}-linux-armv7l.tar.gz`);
    expect(guide).toContain(`${sha256}  node-v${version}-linux-armv7l.tar.gz`);
    expect(guide).toContain(`# v${version}`);
  });
});
