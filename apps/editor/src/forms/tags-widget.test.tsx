import { newsHeadlines } from '@magicdashboard/capabilities';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { SchemaFormView } from './schema-form-view';

// The query form of `news.headlines` (ADR-0028): the region and the topic are selects with
// readable names, the outlets are tags with a grouped select, and the keywords are tags with a
// text field and ready values.

const render = (value: Record<string, unknown>) =>
  renderToStaticMarkup(
    <SchemaFormView idPrefix="q" schema={newsHeadlines.query} value={value} disabled={false} onCommit={() => undefined} onValidity={() => undefined} />,
  );

describe('the query form of the news', () => {
  it('shows the names of the regions and the topics, not their codes', () => {
    const html = render({});
    expect(html).toContain('>Argentina (Spanish)</option>');
    expect(html).toContain('>United States (English)</option>');
    expect(html).toContain('>Top stories</option>');
  });

  it('shows the selected outlets as tags with a button to remove each, and the others in a select by country', () => {
    const html = render({ sources: ['clarin', 'reuters'] });
    expect(html).toMatch(/<li class="tag"><span>Clarín<\/span><button[^>]*aria-label="Remove Clarín"/);
    expect(html).toContain('<span>Reuters</span>');
    expect(html).toContain('<optgroup label="Argentina">');
    expect(html).toContain('<optgroup label="United Kingdom">');
    expect(html).toContain('>The Guardian</option>');
    // A selected outlet is not offered again.
    expect(html).not.toContain('>Clarín</option>');
  });

  it('shows the keywords as tags, a text field to add one, and the suggestions that are not selected yet', () => {
    const html = render({ keywords: ['Milei'] });
    expect(html).toContain('<span>Milei</span>');
    expect(html).toContain('placeholder="Type and press Enter"');
    expect(html).toContain('>+ dólar</button>');
    expect(html).not.toContain('>+ Milei</button>');
  });

  it('disables the add control when the list has its most values', () => {
    const html = render({ keywords: ['aa', 'bb', 'cc', 'dd', 'ee'] });
    expect(html).toMatch(/<input[^>]*placeholder="At most 5"[^>]*disabled=""/);
    expect(html).not.toContain('tag-suggestion');
  });
});
