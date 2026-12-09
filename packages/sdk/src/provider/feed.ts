// A small reader of RSS 2.0 and Atom feeds for providers (ADR-0028) [PROPOSED]. A feed comes from
// the network, so it is untrusted input of up to `HTTP_MAX_RESPONSE_BYTES` (2 MiB): the reader
// scans with `indexOf` (no regular expression that can backtrack on the whole text), stops after
// `maxItems` items, and never follows a DTD, an entity declaration or an external reference. It
// reads only the elements that a headline needs. A text is always plain text: the reader removes
// tags and decodes the entities, and a provider never gives markup to a widget (ADR-0011).

/** One item of a feed. A field that the feed does not have is absent. */
export type FeedItem = {
  readonly title: string;
  /** The address of the article (`<link>` of RSS, `<link href>` of Atom). */
  readonly link?: string;
  /** The time of publication in ISO 8601 (UTC), when the feed gives a time that parses. */
  readonly publishedAt?: string;
  /** The description as plain text, at most 1,000 characters. */
  readonly description?: string;
  /** `<source>` of RSS: the outlet of an aggregator item. */
  readonly source?: { readonly name: string; readonly url?: string };
};

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  ndash: '–', mdash: '—', hellip: '…', middot: '·', deg: '°', euro: '€', copy: '©', reg: '®',
  iexcl: '¡', iquest: '¿', ordf: 'ª', ordm: 'º',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', uuml: 'ü',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', Uuml: 'Ü',
  agrave: 'à', egrave: 'è', ograve: 'ò', ccedil: 'ç', ouml: 'ö', auml: 'ä',
};

/** The longest entity name that the decoder reads (`&` to `;`). */
const MAX_ENTITY = 10;

/** Decodes the named entities of the list and the numeric entities. An unknown entity stays as it is. */
export const decodeEntities = (text: string): string => {
  if (!text.includes('&')) return text;
  let out = '';
  let at = 0;
  for (;;) {
    const amp = text.indexOf('&', at);
    if (amp < 0) return out + text.slice(at);
    out += text.slice(at, amp);
    const semi = text.indexOf(';', amp + 1);
    const name = semi < 0 || semi - amp - 1 > MAX_ENTITY ? null : text.slice(amp + 1, semi);
    let decoded: string | undefined;
    if (name !== null && name.startsWith('#')) {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      if (Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) decoded = String.fromCodePoint(code);
    } else if (name !== null) {
      decoded = NAMED_ENTITIES[name];
    }
    if (decoded === undefined) {
      out += '&';
      at = amp + 1;
    } else {
      out += decoded;
      at = semi + 1;
    }
  }
};

/** The text without the tags `<...>`. A `<` with no `>` ends the text. */
const stripTags = (text: string): string => {
  let out = '';
  let at = 0;
  for (;;) {
    const open = text.indexOf('<', at);
    if (open < 0) return out + text.slice(at);
    out += text.slice(at, open);
    const close = text.indexOf('>', open + 1);
    if (close < 0) return out;
    out += ' ';
    at = close + 1;
  }
};

/** The CDATA sections as their raw text; the rest with its entities decoded. */
const unwrapCdata = (raw: string): string => {
  let out = '';
  let at = 0;
  for (;;) {
    const start = raw.indexOf('<![CDATA[', at);
    if (start < 0) return out + decodeEntities(raw.slice(at));
    out += decodeEntities(raw.slice(at, start));
    const end = raw.indexOf(']]>', start + 9);
    if (end < 0) return out + raw.slice(start + 9);
    out += raw.slice(start + 9, end);
    at = end + 3;
  }
};

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Plain text of an element: the CDATA unwrapped, the tags removed and the entities decoded. Some
 * feeds encode their HTML two times (`&lt;b&gt;` or `&amp;quot;`), so the tags and the entities
 * go a second time.
 */
export const plainText = (raw: string): string => collapse(decodeEntities(stripTags(decodeEntities(stripTags(unwrapCdata(raw))))));

/** `true` when the character at `index` ends a tag name: `>`, `/` or a space. */
const endsName = (text: string, index: number): boolean => {
  const c = text[index];
  return c === '>' || c === '/' || c === ' ' || c === '\t' || c === '\n' || c === '\r';
};

/** One element: its attribute text and its content (`null` for `<name/>`). */
type Element = { readonly attributes: string; readonly content: string | null; readonly end: number };

/** The first element `<name ...>` of `text` from `from`, or `null`. */
const elementOf = (text: string, name: string, from = 0): Element | null => {
  let at = from;
  for (;;) {
    const open = text.indexOf(`<${name}`, at);
    if (open < 0) return null;
    const afterName = open + 1 + name.length;
    if (!endsName(text, afterName)) {
      at = afterName;
      continue;
    }
    const close = text.indexOf('>', afterName);
    if (close < 0) return null;
    const selfClosing = text[close - 1] === '/';
    const attributes = text.slice(afterName, selfClosing ? close - 1 : close);
    if (selfClosing) return { attributes, content: null, end: close + 1 };
    const endTag = text.indexOf(`</${name}`, close + 1);
    if (endTag < 0) return null;
    return { attributes, content: text.slice(close + 1, endTag), end: endTag + name.length + 3 };
  }
};

/** The value of the attribute `name` in an attribute text, decoded, or `undefined`. */
const attributeOf = (attributes: string, name: string): string | undefined => {
  let at = 0;
  for (;;) {
    const found = attributes.indexOf(`${name}=`, at);
    if (found < 0) return undefined;
    const before = attributes[found - 1];
    if (found > 0 && before !== ' ' && before !== '\t' && before !== '\n' && before !== '\r') {
      at = found + name.length + 1;
      continue;
    }
    const quote = attributes[found + name.length + 1];
    if (quote !== '"' && quote !== "'") return undefined;
    const end = attributes.indexOf(quote, found + name.length + 2);
    if (end < 0) return undefined;
    return decodeEntities(attributes.slice(found + name.length + 2, end));
  }
};

/** The time in ISO 8601 (UTC), or `undefined` when the text is not a time. */
const isoOf = (text: string | undefined): string | undefined => {
  if (text === undefined) return undefined;
  const ms = Date.parse(text.trim());
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
};

const textOf = (block: string, name: string): string | undefined => {
  const element = elementOf(block, name);
  return element?.content === null || element === null ? undefined : element.content;
};

const itemOf = (block: string, atom: boolean): FeedItem | null => {
  const rawTitle = textOf(block, 'title');
  const title = rawTitle === undefined ? '' : plainText(rawTitle);
  if (title === '') return null;

  let link: string | undefined;
  if (atom) {
    for (let element = elementOf(block, 'link'); element !== null; element = elementOf(block, 'link', element.end)) {
      const rel = attributeOf(element.attributes, 'rel');
      if (rel === undefined || rel === 'alternate') {
        link = attributeOf(element.attributes, 'href');
        break;
      }
    }
  } else {
    const rawLink = textOf(block, 'link');
    link = rawLink === undefined ? undefined : plainText(rawLink);
  }

  const publishedAt = isoOf(
    [textOf(block, 'pubDate'), textOf(block, 'published'), textOf(block, 'updated'), textOf(block, 'dc:date')]
      .map((raw) => (raw === undefined ? undefined : plainText(raw)))
      .find((value) => value !== undefined && isoOf(value) !== undefined),
  );

  const rawDescription = textOf(block, 'description') ?? textOf(block, 'summary') ?? textOf(block, 'content');
  const description = rawDescription === undefined ? undefined : plainText(rawDescription).slice(0, 1000);

  const sourceElement = atom ? null : elementOf(block, 'source');
  const sourceName = sourceElement?.content == null ? '' : plainText(sourceElement.content);
  const sourceUrl = sourceElement === null ? undefined : attributeOf(sourceElement.attributes, 'url');

  return {
    title,
    ...(link === undefined || link === '' ? {} : { link }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(description === undefined || description === '' ? {} : { description }),
    ...(sourceName === '' ? {} : { source: { name: sourceName, ...(sourceUrl === undefined ? {} : { url: sourceUrl }) } }),
  };
};

/**
 * The items of an RSS 2.0 or an Atom feed, in the order of the feed, at most `maxItems`. An item
 * with no title is left out. A text that is not a feed gives an empty list: the provider decides
 * what that means.
 */
export const parseFeed = (xml: string, maxItems = 50): FeedItem[] => {
  const atom = elementOf(xml, 'item') === null && elementOf(xml, 'entry') !== null;
  const name = atom ? 'entry' : 'item';
  const items: FeedItem[] = [];
  let at = 0;
  while (items.length < maxItems) {
    const element = elementOf(xml, name, at);
    if (element === null) break;
    at = element.end;
    if (element.content === null) continue;
    const item = itemOf(element.content, atom);
    if (item !== null) items.push(item);
  }
  return items;
};

/** The text in lower case and without accents, for a comparison of words ("Inflación" → "inflacion"). */
const foldText = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * `true` when `text` has one of `keywords` (no difference for capital letters and accents), or
 * when `keywords` is empty. A keyword matches at the start of a word: "AI" matches "AI chips"
 * and not "said".
 */
export const matchesKeywords = (text: string, keywords: readonly string[]): boolean => {
  if (keywords.length === 0) return true;
  const folded = ` ${foldText(text).replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
  return keywords.some((keyword) => {
    const word = foldText(keyword).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return word !== '' && folded.includes(` ${word}`);
  });
};

/** An item that can be merged: a title, a time in ISO 8601 and the name of its outlet. */
type Mergeable = { readonly title: string; readonly publishedAt: string; readonly source: string };

/**
 * The items of several outlets in one list, newest first, at most `max`: an item with the same
 * title as a newer item is left out, and each outlet gives at most `perSource` items, so one
 * outlet that publishes much does not fill the list.
 */
export const mergeNewest = <T extends Mergeable>(lists: readonly (readonly T[])[], max: number, perSource: number): T[] => {
  const all = lists.flat().sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const seen = new Set<string>();
  const counts = new Map<string, number>();
  const out: T[] = [];
  for (const item of all) {
    if (out.length >= max) break;
    const key = foldText(item.title).replace(/[^\p{L}\p{N}]+/gu, '');
    const count = counts.get(item.source) ?? 0;
    if (seen.has(key) || count >= perSource) continue;
    seen.add(key);
    counts.set(item.source, count + 1);
    out.push(item);
  }
  return out;
};
