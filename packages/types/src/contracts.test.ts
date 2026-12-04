import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import type { Command, DashboardId, RedactedCommand, WidgetInstanceId } from './index.js';
import { dashboardSchema, imageRefSchema } from './index.js';

describe('imageRefSchema', () => {
  it('accepts an https image with an optional size', () => {
    expect(imageRefSchema.safeParse({ url: 'https://example.com/logo.png', w: 32, h: 32 }).success).toBe(true);
  });

  it('rejects an image that does not use https', () => {
    expect(imageRefSchema.safeParse({ url: 'http://example.com/logo.png' }).success).toBe(false);
    expect(imageRefSchema.safeParse({ url: 'file:///etc/passwd' }).success).toBe(false);
  });

  it.each(['https://user:token@cdn.example/x.png', 'https://user@cdn.example/x.png', 'https://:token@cdn.example/x.png'])(
    'rejects the URL %j that carries credentials',
    (url) => {
      expect(imageRefSchema.safeParse({ url }).success).toBe(false);
    },
  );

  it.each([
    ['HTTPS://CDN.Example/x.png', 'https://cdn.example/x.png'],
    ['https:cdn.example/x.png', 'https://cdn.example/x.png'],
    ['https://cdn.example', 'https://cdn.example/'],
  ])('stores %j in the normalized form %j', (url, normalized) => {
    expect(imageRefSchema.parse({ url }).url).toBe(normalized);
  });
});

// Type contracts. `pnpm turbo typecheck` fails if a contract loses one of these guarantees.
type WifiCommand = Extract<Command, { type: 'network.wifi.set' }>;

describe('type contracts', () => {
  it('a wifi command that holds the psk is not a RedactedCommand (INV-003)', () => {
    expectTypeOf<WifiCommand>().not.toExtend<RedactedCommand>();
    expectTypeOf<Command>().not.toExtend<RedactedCommand>();
    // The psk is the only difference: without it, the wifi command is a valid RedactedCommand.
    expectTypeOf<Omit<WifiCommand, 'psk'>>().toExtend<RedactedCommand>();
    expectTypeOf<Exclude<Command, WifiCommand>>().toExtend<RedactedCommand>();
  });

  it('a plain string is not a branded id; the schema makes it one', () => {
    expectTypeOf<string>().not.toExtend<DashboardId>();
    type DashboardInput = z.input<typeof dashboardSchema>;
    type DashboardOutput = z.output<typeof dashboardSchema>;
    expectTypeOf<DashboardInput['id']>().toEqualTypeOf<string>();
    expectTypeOf<DashboardInput['widgets'][number]['instanceId']>().toEqualTypeOf<string>();
    expectTypeOf<DashboardOutput['id']>().toEqualTypeOf<DashboardId>();
    expectTypeOf<DashboardOutput['widgets'][number]['instanceId']>().toEqualTypeOf<WidgetInstanceId>();
  });
});
