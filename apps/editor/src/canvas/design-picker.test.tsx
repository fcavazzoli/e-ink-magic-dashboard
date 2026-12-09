import type { Dashboard } from '@magicdashboard/types';
import { registry } from '@magicdashboard/widgets';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { formOf } from '../forms/form-schema';
import { SchemaFormView } from '../forms/schema-form-view';
import { instanceDataView, serverDataOf } from './data-states';
import { DesignPicker } from './design-picker';
import { addInstance, fromDashboard } from './document';

const empty: Dashboard = {
  schemaVersion: 1,
  id: 'd-1' as Dashboard['id'],
  name: 'Home',
  canvas: { width: 800, height: 480, background: 'bg' },
  widgets: [],
  updatedAt: '2026-12-06T10:00:00.000Z',
};
const ctx = { now: new Date('2026-12-04T12:00:00.000Z'), locale: 'en-US', timeZone: 'UTC' };
const weather = registry.get('weather')!;

/** The parts of the HTML of each option of the picker: its radio button and its preview. */
const optionsOf = (html: string): string[] => html.split('<label class="design-option').slice(1);

describe('the design picker of a widget', () => {
  const instance = addInstance(fromDashboard(empty), weather, 'new-1').widgets[0]!;
  const { data } = instanceDataView(instance, undefined, weather, serverDataOf(null), ctx);
  const layout = formOf(weather.config).pickers.find((field) => field.name === 'layout')!;
  const render = (config: Record<string, unknown>) =>
    renderToStaticMarkup(
      <DesignPicker instance={{ ...instance, config }} widget={weather} field={layout} data={data} ctx={ctx} disabled={false} onSelect={() => undefined} />,
    );

  it('reads the fields that the widget marks for a picker: the layout and the border of the weather', () => {
    expect(formOf(weather.config).pickers.map((field) => [field.name, field.values])).toEqual([
      ['layout', ['current', 'forecast', 'days', 'overview']],
      ['frame', ['rule', 'outline', 'rounded', 'inverted', 'none']],
    ]);
  });

  it('shows one radio button for each layout, each with a drawing of the widget in that layout', () => {
    const options = optionsOf(render({}));
    expect(options).toHaveLength(4);
    expect(options.map((option) => /<span class="design-option-name">([^<]*)</.exec(option)?.[1])).toEqual(['Current', 'Forecast', 'Days', 'Overview']);
    // The current layout (the default) is selected; the forecast preview shows the next days, the current one does not.
    expect(options[0]).toMatch(/^ design-option-checked/);
    expect(options[0]).not.toContain('Sat');
    expect(options[1]).toContain('Sat');
    expect(options[3]).toContain('Rain, next 24 h');
  });

  it('selects the layout of the configuration', () => {
    const options = optionsOf(render({ layout: 'overview' }));
    expect(options.findIndex((option) => option.startsWith(' design-option-checked'))).toBe(3);
  });

  it('leaves the fields of the picker out of the form', () => {
    const html = renderToStaticMarkup(
      <SchemaFormView idPrefix="config" schema={weather.config} value={{}} disabled={false} onCommit={() => undefined} onValidity={() => undefined} />,
    );
    expect(html).toContain('Place name');
    expect(html).not.toContain('aria-label="Layout"');
    expect(html).not.toContain('aria-label="Border"');
  });
});
