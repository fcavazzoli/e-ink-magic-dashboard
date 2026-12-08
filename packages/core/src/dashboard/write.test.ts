import { describe, expect, it } from 'vitest';
import type { WidgetInstance } from '@magicdashboard/types';
import { btc, dashboardOf, quoteInstance, registry } from '../test-support.js';
import { validateDashboardWrite, type DashboardIssue } from './write.js';

const deps = { registry };

/** The issues of a write, without the message text. */
const issuesOf = (next: WidgetInstance[], saved: WidgetInstance[] | null = null): Omit<DashboardIssue, 'message'>[] => {
  const result = validateDashboardWrite(dashboardOf(...next), saved === null ? null : dashboardOf(...saved), deps);
  return result.ok ? [] : result.issues.map(({ code, instanceId, widgetType, path }) => ({ code, instanceId, widgetType, path }));
};

const issue = (code: DashboardIssue['code'], path: (string | number)[], instanceId = 'q1', widgetType = 'quote') => ({
  code,
  instanceId,
  widgetType,
  path: ['widgets', 0, ...path],
});

describe('validateDashboardWrite', () => {
  it('accepts a valid dashboard', () => {
    expect(validateDashboardWrite(dashboardOf(quoteInstance()), null, deps)).toEqual({ ok: true });
  });

  it('names the widget and the field in the message', () => {
    const result = validateDashboardWrite(dashboardOf(quoteInstance({ config: { decimals: 9 } })), null, deps);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]?.message).toMatch(/^quote \(q1\): config/);
  });

  describe('unknown widget', () => {
    const removed = quoteInstance({ instanceId: 'r1' as WidgetInstance['instanceId'], widgetType: 'removed' });

    it('keeps an unknown instance that did not change from the saved instance', () => {
      expect(issuesOf([removed], [removed])).toEqual([]);
    });

    it('keeps it also when the keys are in a different order', () => {
      const reordered = { ...removed, config: { ...removed.config }, layout: { zIndex: 0, h: 100, w: 200, y: 0, x: 0 } };
      expect(issuesOf([reordered], [removed])).toEqual([]);
    });

    it('rejects a changed unknown instance', () => {
      const moved = { ...removed, layout: { ...removed.layout, x: 10 } };
      expect(issuesOf([moved], [removed])).toEqual([issue('unknown-widget', ['widgetType'], 'r1', 'removed')]);
    });

    it('rejects a new unknown instance', () => {
      expect(issuesOf([removed], [])).toEqual([issue('unknown-widget', ['widgetType'], 'r1', 'removed')]);
      expect(issuesOf([removed], null)).toEqual([issue('unknown-widget', ['widgetType'], 'r1', 'removed')]);
    });

    it('rejects an instance that has the id of a saved instance but a different widget', () => {
      expect(issuesOf([removed], [quoteInstance({ instanceId: 'r1' as WidgetInstance['instanceId'] })])).toHaveLength(1);
    });

    it('keeps an unchanged instance with a widgetVersion newer than the code and rejects a changed one', () => {
      const newer = quoteInstance({ widgetVersion: 3, config: { future: true } });
      expect(issuesOf([newer], [newer])).toEqual([]);
      expect(issuesOf([{ ...newer, config: { future: false } }], [newer])).toEqual([issue('version-mismatch', ['widgetVersion'])]);
    });

    it('rejects a new instance with a widgetVersion older than the code', () => {
      expect(issuesOf([quoteInstance({ widgetVersion: 1 })])).toEqual([issue('version-mismatch', ['widgetVersion'])]);
    });
  });

  describe('size and canvas', () => {
    it('rejects a size smaller than size.min or larger than size.max', () => {
      expect(issuesOf([quoteInstance({ layout: { x: 0, y: 0, w: 99, h: 241, zIndex: 0 } })])).toEqual([
        issue('size', ['layout', 'w']),
        issue('size', ['layout', 'h']),
      ]);
    });

    it('accepts the limits of size.min and size.max', () => {
      expect(issuesOf([quoteInstance({ layout: { x: 0, y: 0, w: 100, h: 240, zIndex: 0 } })])).toEqual([]);
    });

    it('accepts a box on the pasteboard, outside or across the frame of the panel (ADR-0026)', () => {
      expect(issuesOf([quoteInstance({ layout: { x: 601, y: 380, w: 200, h: 101, zIndex: 0 } })])).toEqual([]);
      expect(issuesOf([quoteInstance({ layout: { x: -800, y: -480, w: 200, h: 100, zIndex: 0 } })])).toEqual([]);
      expect(issuesOf([quoteInstance({ layout: { x: 1400, y: 860, w: 200, h: 100, zIndex: 0 } })])).toEqual([]);
    });

    it('rejects a box that goes outside the pasteboard', () => {
      expect(issuesOf([quoteInstance({ layout: { x: 1401, y: 861, w: 200, h: 100, zIndex: 0 } })])).toEqual([
        issue('canvas', ['layout', 'x']),
        issue('canvas', ['layout', 'y']),
      ]);
    });
  });

  describe('bindings', () => {
    it('accepts an unbound slot (null)', () => {
      expect(issuesOf([quoteInstance({ bindings: { quote: null } })])).toEqual([]);
    });

    it('rejects a binding of a slot that the widget does not have', () => {
      expect(issuesOf([quoteInstance({ bindings: { quote: btc, other: btc } })])).toEqual([issue('binding-slot', ['bindings', 'other'])]);
    });

    it('rejects a slot with no entry', () => {
      expect(issuesOf([quoteInstance({ bindings: {} })])).toEqual([issue('binding-slot', ['bindings', 'quote'])]);
    });

    it('rejects a list in a simple slot', () => {
      expect(issuesOf([quoteInstance({ bindings: { quote: [btc] } })])).toEqual([issue('binding-shape', ['bindings', 'quote'])]);
    });

    it('rejects a many slot with more than max bindings, and one binding that is not a list', () => {
      const list = (quotes: WidgetInstance['bindings'][string]) =>
        quoteInstance({ instanceId: 'w1' as WidgetInstance['instanceId'], widgetType: 'watchlist', widgetVersion: 1, config: {}, bindings: { quotes } });
      expect(issuesOf([list([btc, btc])])).toEqual([]);
      expect(issuesOf([list([btc, btc, btc])])).toEqual([issue('binding-shape', ['bindings', 'quotes'], 'w1', 'watchlist')]);
      expect(issuesOf([list(btc)])).toEqual([issue('binding-shape', ['bindings', 'quotes'], 'w1', 'watchlist')]);
    });

    it('rejects a query that does not validate, with the field of the query', () => {
      expect(issuesOf([quoteInstance({ bindings: { quote: { ...btc, query: { symbol: 'btc' } } } })])).toEqual([
        issue('query', ['bindings', 'quote', 'query', 'symbol']),
      ]);
    });

    it('rejects a query of a many slot with the index of the binding', () => {
      const watchlist = quoteInstance({
        instanceId: 'w1' as WidgetInstance['instanceId'],
        widgetType: 'watchlist',
        widgetVersion: 1,
        config: {},
        bindings: { quotes: [btc, { ...btc, query: {} }] },
      });
      expect(issuesOf([watchlist])).toEqual([issue('query', ['bindings', 'quotes', 1, 'query', 'symbol'], 'w1', 'watchlist')]);
    });

    it('rejects a misspelled key of a query, with the field of the key', () => {
      const typo = quoteInstance({ bindings: { quote: { ...btc, query: { symbol: 'BTC', currncy: 'EUR' } } } });
      expect(issuesOf([typo])).toEqual([issue('query', ['bindings', 'quote', 'query', 'currncy'])]);
    });

    it('does not reject a binding because of its provider (it is unbound on read)', () => {
      expect(issuesOf([quoteInstance({ bindings: { quote: { ...btc, providerId: 'gone' as typeof btc.providerId } } })])).toEqual([]);
    });
  });

  it('rejects a config that does not validate against the schema of the widget, with the field', () => {
    expect(issuesOf([quoteInstance({ config: { decimals: 9 } })])).toEqual([issue('config', ['config', 'decimals'])]);
  });

  it('rejects a misspelled key of a config, with the field of the key', () => {
    expect(issuesOf([quoteInstance({ config: { decimal: 3 } })])).toEqual([issue('config', ['config', 'decimal'])]);
  });

  it('accepts a config that only uses the defaults of the schema', () => {
    expect(issuesOf([quoteInstance({ config: {} })])).toEqual([]);
  });
});
