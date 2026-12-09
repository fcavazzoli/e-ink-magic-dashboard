import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';

import { formOf } from '../forms/form-schema';
import { choiceFieldsOf } from './selection-toolbar';

const fieldsOf = (id: string) => {
  const widget = registry.get(id)!;
  return choiceFieldsOf(widget, formOf(widget.config).pickers).map((field) => field.name);
};

describe('the quick settings of the selection toolbar', () => {
  it('show the short lists of text values that are not pickers: the headlines per feed of the news', () => {
    expect(fieldsOf('news')).toEqual(['count']);
  });

  it('do not repeat a picker field (it has its own menu with previews), nor show text or switch fields', () => {
    for (const widget of registry.list()) {
      const pickers = formOf(widget.config).pickers.map((field) => field.name);
      const names = fieldsOf(widget.id);
      expect(names.filter((name) => pickers.includes(name))).toEqual([]);
      const properties = formOf(widget.config).jsonSchema.properties ?? {};
      for (const name of names) expect((properties[name] as { enum?: unknown }).enum).toBeInstanceOf(Array);
    }
  });
});
