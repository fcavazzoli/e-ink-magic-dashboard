import { describe, expect, it } from 'vitest';
import { deviceInfo, marketQuote } from '@magicdashboard/capabilities';
import { defineProviderManifest, noAuth } from '@magicdashboard/sdk/manifest';
import { defineWidget, slot, z, type AnyWidget } from '@magicdashboard/sdk/widget';
import { checkProviderRegistry, checkWidgetRegistry, providerSnapshotOf, widgetSnapshotOf } from './registry-check.js';

// Card 1.35: the plugin check fails a change that removes a widget or a provider, removes a
// capability from `provides`, or increases `version` without a migration and a fixture of the
// previous version. The base is the committed snapshot of the registry.

const widget = (id: string, version = 1, migrations?: AnyWidget['migrations']): AnyWidget =>
  defineWidget({
    id,
    version,
    name: { es: id, en: id },
    data: { quote: slot(marketQuote) },
    config: z.object({}),
    size: { min: { w: 100, h: 100 }, default: { w: 100, h: 100 }, max: { w: 100, h: 100 } },
    freshness: { maxAgeMs: 60_000 },
    ...(migrations === undefined ? {} : { migrations }),
    render: () => null,
  }) as unknown as AnyWidget;

const provider = (id: string, provides = [marketQuote, deviceInfo]) => ({
  manifest: defineProviderManifest({ id, name: { es: id, en: id }, auth: noAuth(), configSchema: z.object({}), hosts: [], quota: {}, provides }),
});

const noFixtures = () => new Set<number>();
const kinds = (problems: readonly { kind: string }[]) => problems.map((problem) => problem.kind);

describe('plugin check of the widgets', () => {
  const base = widgetSnapshotOf([widget('clock'), widget('price')]);

  it('passes a registry equal to its snapshot', () => {
    expect(checkWidgetRegistry(base, [widget('clock'), widget('price')], noFixtures)).toEqual([]);
  });

  it('fails a change that removes a widget, also when the snapshot is not changed', () => {
    const problems = checkWidgetRegistry(base, [widget('price')], noFixtures);
    expect(problems[0]).toEqual({ kind: 'widget-removed', case: 'clock', detail: 'the widget clock (version 1) is not in the registry' });
    expect(kinds(problems)).toEqual(['widget-removed', 'snapshot-outdated']);
    // The message does not give a snapshot without the widget: a maintainer approves the removal.
    expect(problems[1]?.detail).toContain('a maintainer must approve the removal');
    expect(problems[1]?.detail).not.toContain('{"widgets"');
  });

  it('fails a version increase without a migration and a fixture of the previous version', () => {
    expect(kinds(checkWidgetRegistry(base, [widget('clock'), widget('price', 2)], noFixtures))).toEqual(['missing-migration', 'missing-fixture', 'snapshot-outdated']);
    // With a migration but no fixture.
    expect(kinds(checkWidgetRegistry(base, [widget('clock'), widget('price', 2, { 2: (old) => old })], noFixtures))).toEqual(['missing-fixture', 'snapshot-outdated']);
  });

  it('passes a version increase with its migration, its fixture and the new snapshot', () => {
    const v2 = [widget('clock'), widget('price', 2, { 2: (old) => old })];
    expect(checkWidgetRegistry(widgetSnapshotOf(v2), v2, (item) => new Set(item.id === 'price' ? [1] : []))).toEqual([]);
  });

  it('fails a version that goes down', () => {
    const v2 = widgetSnapshotOf([widget('clock'), widget('price', 2, { 2: (old) => old })]);
    expect(kinds(checkWidgetRegistry(v2, [widget('clock'), widget('price')], noFixtures))).toEqual(['version-decreased', 'snapshot-outdated']);
  });

  it('asks for the snapshot of a new widget, with the content to write', () => {
    const problems = checkWidgetRegistry(base, [widget('clock'), widget('price'), widget('weather')], noFixtures);
    expect(kinds(problems)).toEqual(['snapshot-outdated']);
    expect(problems[0]?.detail).toContain('{"widgets":[{"id":"clock","version":1},{"id":"price","version":1},{"id":"weather","version":1}]}');
  });

  it('accepts a removal when the snapshot removes the widget too (the approval of the maintainer in the diff)', () => {
    const after = [widget('price')];
    expect(checkWidgetRegistry(widgetSnapshotOf(after), after, noFixtures)).toEqual([]);
  });
});

describe('plugin check of the providers', () => {
  const base = providerSnapshotOf([provider('coingecko'), provider('system')]);

  it('passes a registry equal to its snapshot', () => {
    expect(checkProviderRegistry(base, [provider('coingecko'), provider('system')])).toEqual([]);
  });

  it('fails a change that removes a provider', () => {
    expect(kinds(checkProviderRegistry(base, [provider('system')]))).toEqual(['provider-removed', 'snapshot-outdated']);
  });

  it('fails a change that removes a capability from provides', () => {
    const problems = checkProviderRegistry(base, [provider('coingecko', [marketQuote]), provider('system')]);
    expect(problems[0]).toEqual({ kind: 'capability-removed', case: 'coingecko', detail: 'coingecko does not provide device.info any more' });
    expect(kinds(problems)).toEqual(['capability-removed', 'snapshot-outdated']);
  });

  it('asks for the snapshot of a new provider or a new capability', () => {
    expect(kinds(checkProviderRegistry(providerSnapshotOf([provider('coingecko', [marketQuote])]), [provider('coingecko')]))).toEqual(['snapshot-outdated']);
  });
});
