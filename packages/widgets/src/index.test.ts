import { describe, expect, it } from 'vitest';
import { registry, widgets } from './index.js';

describe('the widget registry', () => {
  it('finds the price widget by its id', () => {
    expect(registry.get('price')?.name.en).toBe('Asset price');
  });

  it('gives nothing for an unknown widget type', () => {
    expect(registry.get('nope')).toBeUndefined();
  });

  it('lists the widgets in alphabetical order of the id, each id once', () => {
    const ids = registry.list().map((widget) => widget.id);
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(widgets.length);
  });
});
