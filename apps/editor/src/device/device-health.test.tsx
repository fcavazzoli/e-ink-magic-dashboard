import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { HEALTH_PATH, pathsChangedBy } from '../api/resources';
import type { HealthResponse } from '../api/types';
import { DeviceHealthView, formatDuration } from './device-health';

const WALL = '2026-12-05T10:00:00.000Z';

const health = (overrides: Partial<HealthResponse> = {}): HealthResponse => ({
  status: 'ok',
  areas: {
    server: { status: 'ok', uptimeMs: 3_725_000 },
    network: { status: 'down', online: false },
    providers: { status: 'degraded', slots: 2, ok: 1, stale: 1, error: 0, loading: 0 },
    display: { status: 'degraded', state: 'RECOVERING', lastRefresh: { ok: false, ageMs: 90_000, reason: 'present_failed' } },
  },
  slots: [
    { key: 'k1', providerId: 'coinbase', capabilityId: 'market.quote', status: 'stale', lastUpdateAt: WALL, lastAttemptAt: WALL, errorCode: 'network' },
    { key: 'k2', providerId: 'system', capabilityId: 'system.status', status: 'loading', lastUpdateAt: null, lastAttemptAt: null, errorCode: null },
  ],
  metrics: {
    render: { count: 3, failures: 1, lastMs: 2400, maxMs: 4100, meanMs: 3300 },
    refresh: { count: 2, failures: 2, lastMs: null, maxMs: null, meanMs: null },
    displayFailures: { busy: 1, spi: 1, other: 0, sleep: 0 },
  },
  ...overrides,
});

/** The text of each cell of the row with this test id, without tags. */
const rowText = (html: string, testId: string) => (new RegExp(`<tr data-testid="${testId}">(.*?)</tr>`).exec(html)?.[1] ?? '').replace(/<[^>]+>/g, '|');

describe('the health of the device in the editor (card 2.14)', () => {
  it('shows a separate status as text for the server, the network, the providers and the display', () => {
    const html = renderToStaticMarkup(<DeviceHealthView health={health()} />);
    expect(rowText(html, 'health-server')).toContain('|OK|');
    expect(rowText(html, 'health-server')).toContain('Up for 1 h 2 min');
    expect(rowText(html, 'health-network')).toContain('|Down|');
    expect(rowText(html, 'health-network')).toContain('Offline');
    expect(rowText(html, 'health-providers')).toContain('|Degraded|');
    expect(rowText(html, 'health-providers')).toContain('2 slots: 1 ok, 1 stale, 0 error, 0 loading');
    expect(rowText(html, 'health-display')).toContain('RECOVERING · last refresh failed (present_failed), 1 min ago');
  });

  it('shows the render and refresh metrics and the BUSY and SPI failures', () => {
    const html = renderToStaticMarkup(<DeviceHealthView health={health()} />);
    const metrics = /<table data-testid="health-metrics">(.*?)<\/table>/.exec(html)?.[1] ?? '';
    expect(metrics).toContain('<th scope="row">Render</th><td>3</td><td>1</td><td>2.4 s</td><td>3.3 s</td><td>4.1 s</td>');
    expect(metrics).toContain('<th scope="row">Refresh</th><td>2</td><td>2</td><td>—</td><td>—</td><td>—</td>');
    expect(html).toContain('<dt>BUSY failures</dt><dd>1</dd><dt>SPI and GPIO failures</dt><dd>1</dd>');
  });

  it('shows the last update of each slot, "Never" for a slot with no data, and only the error code', () => {
    const html = renderToStaticMarkup(<DeviceHealthView health={health()} />);
    expect(html).toContain(`<time dateTime="${WALL}">`);
    expect(html).toContain('<td>Never</td>');
    expect(html).toContain('<code>network</code>');
    expect(renderToStaticMarkup(<DeviceHealthView health={health({ slots: [] })} />)).toContain('No data slots yet.');
  });

  it('requests the health again after the events that change it, and not after the others', () => {
    for (const type of ['refresh.completed', 'refresh.failed', 'render.finished', 'network.changed', 'snapshot.updated', 'snapshot.stale', 'state']) {
      expect(pathsChangedBy(type)(HEALTH_PATH), type).toBe(true);
    }
    for (const type of ['refresh.scheduled', 'dashboard.changed', 'command.issued']) expect(pathsChangedBy(type)(HEALTH_PATH), type).toBe(false);
  });

  it('formats durations for a person', () => {
    expect(formatDuration(850)).toBe('850 ms');
    expect(formatDuration(12_400)).toBe('12.4 s');
    expect(formatDuration(180_000)).toBe('3 min');
    // The unit is chosen after the rounding.
    expect(formatDuration(999.6)).toBe('1.0 s');
    expect(formatDuration(59_960)).toBe('1 min');
    expect(formatDuration(3_725_000)).toBe('1 h 2 min');
  });
});
