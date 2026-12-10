import type { Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import { editorReducer, initialEditorState, isDirty, type EditorAction, type EditorState } from './editor-state';
import { HISTORY_LIMIT } from './history';

const price = registry.get('price')!;

const dashboard: Dashboard = {
  schemaVersion: 1,
  id: 'd-1' as Dashboard['id'],
  name: 'Prices',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-06T10:00:00.000Z',
};

const run = (...actions: EditorAction[]): EditorState => actions.reduce(editorReducer, initialEditorState(dashboard));
const layoutOf = (state: EditorState) => state.history.present.widgets[0]?.layout;

describe('undo and redo', () => {
  it('undo of a move puts the widget back; redo moves it again', () => {
    const moved = run({ type: 'add', widget: price }, { type: 'move', key: 'new-1', x: 240, y: 80 });
    expect(layoutOf(moved)).toMatchObject({ x: 240, y: 80 });
    const undone = editorReducer(moved, { type: 'undo' });
    expect(layoutOf(undone)).toMatchObject({ x: 0, y: 0 });
    expect(layoutOf(editorReducer(undone, { type: 'redo' }))).toMatchObject({ x: 240, y: 80 });
  });

  it('a new change after an undo removes the redo', () => {
    const state = run({ type: 'add', widget: price }, { type: 'move', key: 'new-1', x: 200, y: 100 }, { type: 'undo' }, { type: 'layer', key: 'new-1', zIndex: 4 });
    expect(editorReducer(state, { type: 'redo' })).toBe(state);
  });

  it('undo of an add removes the widget and its selection', () => {
    const state = run({ type: 'add', widget: price }, { type: 'undo' });
    expect(state.history.present.widgets).toEqual([]);
    expect(state.selected).toBeNull();
  });

  it(`keeps at most ${HISTORY_LIMIT} steps`, () => {
    // Each move goes to a different cell than the move before it (x 80, 160, ... 400, 0, 80, ...).
    const moves = Array.from({ length: HISTORY_LIMIT + 20 }, (_, index): EditorAction => ({ type: 'move', key: 'new-1', x: ((index + 1) % 6) * 80, y: 0 }));
    let state = run({ type: 'add', widget: price }, ...moves);
    for (let step = 0; step < HISTORY_LIMIT + 20; step += 1) state = editorReducer(state, { type: 'undo' });
    expect(layoutOf(state)?.x).toBe((20 % 6) * 80);
  });
});

describe('save', () => {
  it('the document is unsaved after a change and saved again after an undo to the saved state', () => {
    const changed = run({ type: 'add', widget: price });
    expect(isDirty(changed)).toBe(true);
    expect(isDirty(editorReducer(changed, { type: 'undo' }))).toBe(false);
  });

  it('after a save, the instance has the instanceId of the server and stays selected', () => {
    const changed = run({ type: 'add', widget: price });
    const body = changed.history.present.widgets[0]!;
    const saved = editorReducer(changed, {
      type: 'saved',
      dashboard: { ...dashboard, widgets: [{ ...body, instanceId: 'server-id' } as unknown as Dashboard['widgets'][number]] },
    });
    expect(saved.history.present.widgets[0]?.key).toBe('server-id');
    expect(saved.selected).toBe('server-id');
    expect(isDirty(saved)).toBe(false);
  });
});

describe('the keys of new widgets', () => {
  it('a new widget never gets the key of a saved widget, also of one that an undo brings back', () => {
    const saved: Dashboard = {
      ...dashboard,
      widgets: [
        {
          instanceId: 'new-1' as Dashboard['widgets'][number]['instanceId'],
          widgetType: 'price',
          widgetVersion: 1,
          layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
          config: {},
          bindings: {},
        },
      ],
    };
    const removed = editorReducer(initialEditorState(saved), { type: 'remove', key: 'new-1' });
    const added = editorReducer(removed, { type: 'add', widget: price });
    expect(added.selected).not.toBe('new-1');
    const keys = editorReducer(editorReducer(added, { type: 'undo' }), { type: 'undo' }).history.present.widgets.map((instance) => instance.key);
    expect(keys).toEqual(['new-1']);
    const again = editorReducer(editorReducer(initialEditorState(saved), { type: 'add', widget: price }), { type: 'add', widget: price });
    const allKeys = again.history.present.widgets.map((instance) => instance.key);
    expect(new Set(allKeys).size).toBe(3);
  });
});

describe('form changes (card 1.30)', () => {
  const configOf = (state: EditorState) => state.history.present.widgets[0]?.config;
  const queryOf = (state: EditorState) => (state.history.present.widgets[0]?.bindings['quote'] as { query: unknown } | undefined)?.query;

  it('undo and redo cover a change of the configuration and of the query', () => {
    const state = run(
      { type: 'add', widget: price },
      { type: 'config', key: 'new-1', config: { changeWindow: '7d' } },
      { type: 'query', key: 'new-1', slot: 'quote', index: null, query: { symbol: 'BTC', currency: 'EUR' } },
    );
    expect(configOf(state)).toEqual({ changeWindow: '7d' });
    expect(queryOf(state)).toEqual({ symbol: 'BTC', currency: 'EUR' });
    const undone = editorReducer(state, { type: 'undo' });
    expect(queryOf(undone)).toEqual({ symbol: 'BTC', currency: 'USD' });
    expect(configOf(undone)).toEqual({ changeWindow: '7d' });
    const twice = editorReducer(undone, { type: 'undo' });
    expect(configOf(twice)).toEqual({ layout: 'simple', changeWindow: '24h', frame: 'rule' });
    expect(queryOf(editorReducer(editorReducer(twice, { type: 'redo' }), { type: 'redo' }))).toEqual({ symbol: 'BTC', currency: 'EUR' });
  });

  it('the value that the instance already has makes no history entry and does not make the document dirty', () => {
    const saved = run({ type: 'add', widget: price });
    const state = editorReducer(saved, { type: 'config', key: 'new-1', config: { layout: 'simple', changeWindow: '24h', frame: 'rule' } });
    expect(state).toBe(saved);
  });
});

describe('the provider of a slot (card 1.31)', () => {
  const bindingOf = (state: EditorState) => state.history.present.widgets[0]?.bindings['quote'];
  const toMinimal: EditorAction = { type: 'provider', key: 'new-1', slot: 'quote', index: null, providerId: 'mock:market.quote:minimal' };

  it('changes with the query kept, and undo and redo reverse and repeat it', () => {
    const changed = run({ type: 'add', widget: price }, { type: 'query', key: 'new-1', slot: 'quote', index: null, query: { symbol: 'ETH', currency: 'EUR' } }, toMinimal);
    expect(bindingOf(changed)).toEqual({ providerId: 'mock:market.quote:minimal', query: { symbol: 'ETH', currency: 'EUR' } });
    const undone = editorReducer(changed, { type: 'undo' });
    expect(bindingOf(undone)).toEqual({ providerId: 'mock:market.quote', query: { symbol: 'ETH', currency: 'EUR' } });
    expect(bindingOf(editorReducer(undone, { type: 'redo' }))).toEqual(bindingOf(changed));
  });

  it('the same provider again makes no history entry', () => {
    const added = run({ type: 'add', widget: price });
    expect(editorReducer(added, { type: 'provider', key: 'new-1', slot: 'quote', index: null, providerId: 'mock:market.quote' })).toBe(added);
  });

  it('drops the connection of the old provider, and the document becomes dirty', () => {
    const saved: Dashboard = {
      ...dashboard,
      widgets: [
        {
          instanceId: 'i-1' as never,
          widgetType: 'price',
          widgetVersion: 1,
          layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
          config: {},
          bindings: { quote: { providerId: 'coinbase' as never, connectionId: 'c-1' as never, query: { symbol: 'BTC' } } },
        },
      ],
    };
    const state = editorReducer(initialEditorState(saved), { type: 'provider', key: 'i-1', slot: 'quote', index: null, providerId: 'mock:market.quote' });
    expect(state.history.present.widgets[0]?.bindings['quote']).toEqual({ providerId: 'mock:market.quote', query: { symbol: 'BTC' } });
    expect(isDirty(state)).toBe(true);
  });

  it('changes only the selected item of a list of bindings (a `many` slot)', () => {
    const listed: Dashboard = {
      ...dashboard,
      widgets: [
        {
          instanceId: 'i-1' as never,
          widgetType: 'price',
          widgetVersion: 1,
          layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 },
          config: {},
          bindings: { quote: [{ providerId: 'mock:market.quote' as never, query: { symbol: 'BTC' } }, { providerId: 'mock:market.quote' as never, query: { symbol: 'ETH' } }] },
        },
      ],
    };
    const start = initialEditorState(listed);
    const state = editorReducer(start, { type: 'provider', key: 'i-1', slot: 'quote', index: 1, providerId: 'mock:market.quote:error' });
    expect(state.history.present.widgets[0]?.bindings['quote']).toEqual([
      { providerId: 'mock:market.quote', query: { symbol: 'BTC' } },
      { providerId: 'mock:market.quote:error', query: { symbol: 'ETH' } },
    ]);
    // No such item, or no index for a list: nothing changes.
    expect(editorReducer(start, { type: 'provider', key: 'i-1', slot: 'quote', index: 5, providerId: 'mock:market.quote:error' })).toBe(start);
    expect(editorReducer(start, { type: 'provider', key: 'i-1', slot: 'quote', index: null, providerId: 'mock:market.quote:error' })).toBe(start);
  });

  it('an unbound slot stays unbound', () => {
    const unbound: Dashboard = {
      ...dashboard,
      widgets: [{ instanceId: 'i-1' as never, widgetType: 'price', widgetVersion: 1, layout: { x: 0, y: 0, w: 320, h: 160, zIndex: 0 }, config: {}, bindings: { quote: null } }],
    };
    const start = initialEditorState(unbound);
    expect(editorReducer(start, { type: 'provider', key: 'i-1', slot: 'quote', index: null, providerId: 'mock:market.quote' })).toBe(start);
  });
});

describe('use real data', () => {
  it('is one change: the dashboard has unsaved changes, and one undo gives the example data back', () => {
    const coinbase = { id: 'coinbase', name: { es: 'Coinbase', en: 'Coinbase' }, auth: { kind: 'none' }, capabilities: ['market.quote'] } as const;
    const added = run({ type: 'add', widget: price }, { type: 'saved', dashboard: { ...dashboard, widgets: [] } }, { type: 'add', widget: price });
    const real = editorReducer(added, { type: 'realData', providers: [coinbase] });
    expect(real.history.present.widgets[0]?.bindings['quote']).toMatchObject({ providerId: 'coinbase' });
    expect(isDirty(real)).toBe(true);
    expect(editorReducer(real, { type: 'undo' }).history.present.widgets[0]?.bindings['quote']).toMatchObject({ providerId: 'mock:market.quote' });
  });
});

describe('duplicate (ADR-0029)', () => {
  it('puts a copy with the same size, configuration and bindings right of the widget, and selects it', () => {
    const state = run({ type: 'add', widget: price }, { type: 'config', key: 'new-1', config: { frame: 'outline' } }, { type: 'duplicate', key: 'new-1' });
    const [source, copy] = state.history.present.widgets;
    expect(copy).toMatchObject({ key: 'new-2', widgetType: 'price', config: source!.config, bindings: source!.bindings });
    expect(copy!.layout).toMatchObject({ x: source!.layout.x + source!.layout.w, y: source!.layout.y, w: source!.layout.w, h: source!.layout.h });
    expect(state.selected).toBe('new-2');
  });

  it('a change of the copy does not change the original', () => {
    const state = run({ type: 'add', widget: price }, { type: 'duplicate', key: 'new-1' }, { type: 'config', key: 'new-2', config: { frame: 'none' } });
    expect(state.history.present.widgets[0]!.config).not.toEqual(state.history.present.widgets[1]!.config);
  });

  it('never covers a different widget on the panel, and one undo removes the copy', () => {
    let state = run({ type: 'add', widget: price });
    for (let copy = 0; copy < 12; copy += 1) state = editorReducer(state, { type: 'duplicate', key: 'new-1' });
    const onPanel = state.history.present.widgets.filter(({ layout }) => layout.x + layout.w <= 800 && layout.y + layout.h <= 480 && layout.x >= 0 && layout.y >= 0);
    for (const a of onPanel) for (const b of onPanel) if (a !== b) expect(a.layout.x + a.layout.w <= b.layout.x || b.layout.x + b.layout.w <= a.layout.x || a.layout.y + a.layout.h <= b.layout.y || b.layout.y + b.layout.h <= a.layout.y).toBe(true);
    const undone = editorReducer(state, { type: 'undo' });
    expect(undone.history.present.widgets).toHaveLength(state.history.present.widgets.length - 1);
  });

  it('a key that is not in the document changes nothing', () => {
    const state = run({ type: 'add', widget: price });
    expect(editorReducer(state, { type: 'duplicate', key: 'missing' })).toBe(state);
  });
});

describe('rename', () => {
  it('changes the name without the spaces at the ends, as one change that one undo removes', () => {
    const renamed = run({ type: 'rename', name: '  Kitchen  ' });
    expect(renamed.history.present.name).toBe('Kitchen');
    expect(isDirty(renamed)).toBe(true);
    const undone = editorReducer(renamed, { type: 'undo' });
    expect(undone.history.present.name).toBe('Prices');
    expect(isDirty(undone)).toBe(false);
  });

  it('an empty name, a name of more than 80 characters or the same name changes nothing', () => {
    const start = initialEditorState(dashboard);
    for (const name of ['', '   ', 'x'.repeat(81), 'Prices', ' Prices ']) expect(editorReducer(start, { type: 'rename', name })).toBe(start);
  });
});
