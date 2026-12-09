import { describe, expect, it } from 'vitest';
import { matchesKeywords, mergeNewest, parseFeed, plainText } from './feed.js';

// The feed reader of ADR-0028 reads untrusted text from the network. These tests give it the
// forms of real feeds (CDATA, entities encoded two times, Atom links, the `<source>` of Google
// News) and broken input.

const rss = (items: string) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title><link>https://example.com</link>${items}</channel></rss>`;

describe('parseFeed', () => {
  it('reads the title, the link, the time and the source of RSS items, in the order of the feed', () => {
    const items = parseFeed(
      rss(`
        <item><title>First &amp; best</title><link>https://example.com/1</link><pubDate>Wed, 09 Dec 2026 22:14:25 GMT</pubDate>
          <source url="https://www.clarin.com">Clarín</source></item>
        <item><title><![CDATA[Second <b>bold</b> one]]></title><link>https://example.com/2</link><pubDate>Wed, 09 Dec 2026 19:00:00 -0300</pubDate></item>`),
    );
    expect(items).toEqual([
      { title: 'First & best', link: 'https://example.com/1', publishedAt: '2026-12-09T22:14:25.000Z', source: { name: 'Clarín', url: 'https://www.clarin.com' } },
      { title: 'Second bold one', link: 'https://example.com/2', publishedAt: '2026-12-09T22:00:00.000Z' },
    ]);
  });

  it('decodes entities encoded two times and numeric entities, also in a description with HTML', () => {
    const [item] = parseFeed(
      rss(`<item><title>Milei: &amp;quot;No&amp;quot; &#8212; dijo &#x41;</title><pubDate>Wed, 09 Dec 2026 22:14:25 GMT</pubDate>
        <description>&lt;ol&gt;&lt;li&gt;&lt;a href="x"&gt;One&lt;/a&gt;&lt;/li&gt;&lt;li&gt;Two&lt;/li&gt;&lt;li&gt;Three&lt;/li&gt;&lt;/ol&gt;</description></item>`),
    );
    expect(item?.title).toBe('Milei: "No" — dijo A');
    expect(item?.description).toBe('One Two Three');
  });

  it('reads Atom entries: the alternate link and the published or updated time', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Feed</title>
      <entry><title type="html">Atom &lt;i&gt;one&lt;/i&gt;</title><link rel="self" href="https://example.com/self"/><link rel="alternate" href="https://example.com/a1"/>
        <updated>2026-12-09T20:00:00Z</updated></entry>
      <entry><title>Atom two</title><link href="https://example.com/a2"/><published>2026-12-09T19:00:00+01:00</published></entry></feed>`;
    expect(parseFeed(atom)).toEqual([
      { title: 'Atom one', link: 'https://example.com/a1', publishedAt: '2026-12-09T20:00:00.000Z' },
      { title: 'Atom two', link: 'https://example.com/a2', publishedAt: '2026-12-09T18:00:00.000Z' },
    ]);
  });

  it('leaves out an item with no title, gives no time for a date that does not parse, and stops at maxItems', () => {
    const items = parseFeed(rss(`<item><title></title></item><item><title>A</title><pubDate>yesterday</pubDate></item><item><title>B</title></item><item><title>C</title></item>`), 2);
    expect(items).toEqual([{ title: 'A' }, { title: 'B' }]);
  });

  it('gives an empty list for text that is not a feed, and does not fail on a cut feed', () => {
    expect(parseFeed('<html><body>Not found</body></html>')).toEqual([]);
    expect(parseFeed('')).toEqual([]);
    expect(parseFeed(rss('<item><title>Whole</title></item><item><title>Cut in the mid'))).toEqual([{ title: 'Whole' }]);
  });

  it('does not expand entity declarations of a DTD', () => {
    const xml = `<!DOCTYPE rss [<!ENTITY x "EXPANDED">]>${rss('<item><title>&x; stays</title></item>')}`;
    expect(parseFeed(xml)).toEqual([{ title: '&x; stays' }]);
  });

  it('reads a large feed quickly (a feed of 2 MiB is the most that the server reads)', () => {
    const big = rss(Array.from({ length: 4000 }, (_, k) => `<item><title>Item ${k} ${'x'.repeat(400)}</title></item>`).join(''));
    const items = parseFeed(big, 30);
    expect(items).toHaveLength(30);
    expect(parseFeed(`<item><title>${'<'.repeat(200_000)}`)).toEqual([]);
  });
});

describe('plainText', () => {
  it('removes tags and spaces at the ends, and makes each run of spaces one space', () => {
    expect(plainText('  <p>Hello\n  <b>world</b></p> ')).toBe('Hello world');
  });
});

describe('matchesKeywords', () => {
  it('matches at the start of a word, with no difference for capital letters and accents', () => {
    expect(matchesKeywords('La INFLACIÓN de noviembre', ['inflacion'])).toBe(true);
    expect(matchesKeywords('AI chips sell out', ['ai'])).toBe(true);
    expect(matchesKeywords('He said no', ['ai'])).toBe(false);
    expect(matchesKeywords('Dólar blue hoy', ['dólar blue'])).toBe(true);
    expect(matchesKeywords('Anything', [])).toBe(true);
  });
});

describe('mergeNewest', () => {
  const item = (title: string, source: string, minute: number) => ({ title, source, publishedAt: `2026-12-09T20:${String(minute).padStart(2, '0')}:00Z` });

  it('orders the items of all lists newest first, leaves out a repeated title, and caps each outlet', () => {
    const a = [item('A1', 'A', 50), item('A2', 'A', 49), item('A3', 'A', 48)];
    const b = [item('B1', 'B', 10), item('a1!', 'B', 5)];
    expect(mergeNewest([a, b], 10, 2).map((i) => i.title)).toEqual(['A1', 'A2', 'B1']);
    expect(mergeNewest([a, b], 2, 5).map((i) => i.title)).toEqual(['A1', 'A2']);
  });
});
