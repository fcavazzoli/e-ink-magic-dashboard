import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';
import type { Command, DashboardId, RedactedCommand, WidgetInstanceId } from './index.js';
import { commandSchema, dashboardSchema, imageRefSchema } from './index.js';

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

describe('commandSchema', () => {
  it('accepts each command of the contract', () => {
    const commands: unknown[] = [
      { type: 'dashboard.next' },
      { type: 'dashboard.prev' },
      { type: 'dashboard.activate', id: 'a' },
      { type: 'display.refresh' },
      { type: 'device.showStatus' },
      { type: 'device.reboot', confirmed: false },
      { type: 'connection.delete', id: 'c', confirmed: true },
      { type: 'network.wifi.set', ssid: 'home', psk: 'secret-psk', confirmed: true },
    ];
    for (const command of commands) expect(commandSchema.safeParse(command).success).toBe(true);
  });

  it('rejects a destructive command without `confirmed` and an activation without an id', () => {
    expect(commandSchema.safeParse({ type: 'device.reboot' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'device.reboot', confirmed: 'yes' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'dashboard.activate' }).success).toBe(false);
    expect(commandSchema.safeParse({ type: 'dashboard.activate', id: '' }).success).toBe(false);
  });

  it('removes the keys that are not in the contract', () => {
    expect(commandSchema.parse({ type: 'display.refresh', psk: 'secret-psk' })).toEqual({ type: 'display.refresh' });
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

  it('the command schema gives exactly the Command type', () => {
    expectTypeOf<z.output<typeof commandSchema>>().toEqualTypeOf<Command>();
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
