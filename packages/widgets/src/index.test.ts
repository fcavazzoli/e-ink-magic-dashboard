import { describe, expect, it } from 'vitest';
import { testWidgetRegistry } from '@magicdashboard/plugin-testing';
import { registry, widgets } from './index.js';

describe('the widget registry', () => {
  it('finds the price widget by its id', () => {
    expect(registry.get('price')?.name.en).toBe('Asset price');
  });

  it('finds the system widgets of card 1.26 by their ids', () => {
    expect(registry.get('device-status')?.name.en).toBe('Device status');
    expect(registry.get('welcome')?.name.en).toBe('Welcome');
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

describe('the plugin check (card 1.35)', () => {
  it('has no widget removed, no version decreased, each migration and fixture, and a snapshot equal to the registry', async () => {
    expect(await testWidgetRegistry(widgets)).toEqual([]);
  });
});
