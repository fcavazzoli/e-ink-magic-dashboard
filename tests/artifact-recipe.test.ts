import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Card 1.39: the armv7 container of `infra/armv7/` uses the same Node as the development
// computers and the Pi, and each download of the recipe is pinned [PROPOSED, ADR-0018, row
// "armv7 container"]. Without this check, a change of `.nvmrc` leaves the artifact on the old
// Node, and a base image tag or a tarball can change under the same name.

const repoRoot = join(import.meta.dirname, '..');
const dockerfile = readFileSync(join(repoRoot, 'infra/armv7/Dockerfile'), 'utf8');
const arg = (name: string): string | undefined => new RegExp(`^ARG ${name}=(\\S+)$`, 'm').exec(dockerfile)?.[1];

describe('armv7 container recipe', () => {
  it('installs the Node version of .nvmrc', () => {
    expect(arg('NODE_VERSION')).toBe(readFileSync(join(repoRoot, '.nvmrc'), 'utf8').trim());
  });

  it('pins each base image by digest', () => {
    const bases = [...dockerfile.matchAll(/^FROM (\S+)/gm)].map((match) => match[1] ?? '');
    const external = bases.filter((base) => base !== 'runtime');
    expect(external.length).toBeGreaterThan(0);
    expect(external.filter((base) => !/@sha256:[0-9a-f]{64}$/.test(base))).toEqual([]);
  });

  it('pins the Dockerfile frontend by digest', () => {
    expect(dockerfile).toMatch(/^# syntax=docker\/dockerfile:[\d.]+@sha256:[0-9a-f]{64}\n/);
  });

  it('installs the pnpm version of packageManager from a tarball with a SHA-256', () => {
    const packageManager = (JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as { packageManager: string }).packageManager;
    expect(`pnpm@${arg('PNPM_VERSION') ?? ''}`).toBe(packageManager);
    expect(arg('PNPM_SHA256')).toMatch(/^[0-9a-f]{64}$/);
    expect(dockerfile).toMatch(/^ADD --checksum=sha256:\$\{PNPM_SHA256\} https:\/\/registry\.npmjs\.org\/pnpm\/-\/pnpm-\$\{PNPM_VERSION\}\.tgz /m);
    expect(dockerfile).not.toMatch(/corepack/);
  });

  it('verifies the Node tarball with a SHA-256 before it uses it', () => {
    expect(arg('NODE_SHA256')).toMatch(/^[0-9a-f]{64}$/);
    expect(dockerfile).toMatch(/^ADD --checksum=sha256:\$\{NODE_SHA256\} https:\/\/nodejs\.org\/dist\/v\$\{NODE_VERSION\}\/node-v\$\{NODE_VERSION\}-linux-armv7l\.tar\.gz /m);
  });
});
