import { fileURLToPath } from 'node:url';

import { fileProfile } from '@magicdashboard/display';
import { compareImages, type RgbaImage } from '@magicdashboard/plugin-testing';
import { loadFonts, renderDashboard } from '@magicdashboard/renderer';
import { mockProviders, systemTimers } from '@magicdashboard/sdk/provider';
import type { Frame } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import { createDevelopmentNetworkStatus } from '../network/network-status.js';
import { capabilitiesOf } from '../providers/provider-set.js';
import { createSystemProvider } from '../providers/system-provider.js';
import { readBenchmarkDashboard, slotsOf } from './data.js';
import { loadRasterizer } from './rasterizers.js';

const benchmarkFile = fileURLToPath(new URL('../../../../docs/examples/benchmark.json', import.meta.url));

describe('the benchmark dashboard (card 1.40)', () => {
  it('is a valid dashboard with four price widgets and one welcome widget', async () => {
    const dashboard = await readBenchmarkDashboard(benchmarkFile, registry);
    expect(dashboard.widgets.map((widget) => widget.widgetType).sort()).toEqual(['price', 'price', 'price', 'price', 'welcome']);
  });

  it('gets fresh data for each widget from the mock providers and the system provider, without the network', async () => {
    const dashboard = await readBenchmarkDashboard(benchmarkFile, registry);
    const timers = systemTimers();
    const system = createSystemProvider({ network: createDevelopmentNetworkStatus(), timeSync: { isSynced: () => true }, version: '0.0.0', adminUrl: 'http://pi.local:8080/' });
    const slots = await slotsOf(dashboard, {
      registry,
      providers: [...mockProviders(capabilitiesOf(registry), { timers }), system],
      timers,
      ctx: { now: new Date('2026-12-04T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' },
    });
    const states = dashboard.widgets.map((widget) => Object.values(slots.get(widget.instanceId) ?? {}).map((slot) => (Array.isArray(slot) ? 'list' : slot.status)));
    expect(states).toEqual([['ok'], ['ok'], ['ok'], ['ok'], ['ok']]);
  });

  // The benchmark compares the cost of the rasterizers: it is valid only if each one draws the
  // same frame. resvg-wasm is the same engine as resvg-js: the same bytes. sharp (librsvg) draws
  // other anti-aliasing at the edges (measured on 2026-12-06: 2.8 % of the pixels are different,
  // 44 pixels by more than 32 in a channel, none by more than 64), so for it no channel can be
  // different by more than 64: a missing text or tile is different by much more.
  it('gives the same frame with each rasterizer (sharp: only anti-aliasing differences)', async () => {
    const dashboard = await readBenchmarkDashboard(benchmarkFile, registry);
    const timers = systemTimers();
    const host = { hostname: () => 'magicdashboard', networkInterfaces: () => ({}) };
    const system = createSystemProvider({ network: createDevelopmentNetworkStatus(), timeSync: { isSynced: () => true }, version: '0.0.0', adminUrl: 'http://pi.local:8080/', host });
    const ctx = { now: new Date('2026-12-04T12:00:00Z'), locale: 'en-US', timeZone: 'UTC' };
    const slots = await slotsOf(dashboard, { registry, providers: [...mockProviders(capabilitiesOf(registry), { timers }), system], timers, ctx });
    const fonts = await loadFonts();
    const frameOf = async (name: 'resvg-js' | 'resvg-wasm' | 'sharp'): Promise<RgbaImage> => {
      const { rasterize } = await loadRasterizer(name);
      const tileErrors: string[] = [];
      const frame: Frame = await renderDashboard(dashboard, slots, {
        registry,
        theme: fileProfile.theme,
        fonts,
        assetsFor: () => ({ resolve: () => null, local: () => '' }),
        ctx,
        rasterize,
        onTileError: (instanceId) => tileErrors.push(instanceId),
      });
      expect(tileErrors).toEqual([]);
      const rgba = new Uint8Array(frame.width * frame.height * 4);
      for (let pixel = 0; pixel < frame.width * frame.height; pixel++) rgba.set([...frame.pixels.subarray(pixel * 3, pixel * 3 + 3), 255], pixel * 4);
      return { width: frame.width, height: frame.height, rgba };
    };
    const reference = await frameOf('resvg-js');
    // The frame is not empty: the widgets draw more than the background.
    expect(new Set(Array.from({ length: 800 * 480 }, (_, pixel) => reference.rgba.subarray(pixel * 4, pixel * 4 + 3).join(','))).size).toBeGreaterThan(2);

    expect(compareImages(reference, await frameOf('resvg-wasm'), 0)).toMatchObject({ sameSize: true, differentPixels: 0 });

    const sharp = await frameOf('sharp');
    let largestDifference = 0;
    for (let index = 0; index < reference.rgba.length; index++) largestDifference = Math.max(largestDifference, Math.abs((reference.rgba[index] as number) - (sharp.rgba[index] as number)));
    expect(largestDifference).toBeLessThanOrEqual(64);
  });
});
