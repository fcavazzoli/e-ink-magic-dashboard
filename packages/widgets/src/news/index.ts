import { newsHeadlines } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, frameConfig, slot, tileFrame, z, type TileFrame } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState, Theme } from '@magicdashboard/types';
import { el, type BoxElement, type Child } from './element.js';

// `news` widget [PROPOSED, ADR-0028]: the top headlines of several news feeds, as the `watchlist`
// shows the quotes of several assets. Each binding of its `many` slot of `news.headlines` is one
// feed (for example Google News of Argentina, the feed of Clarín, the BBC on Bluesky), and the
// widget shows one section for each feed: a heading with the name of the feed, then its first
// `count` headlines (1 to 5), in the order of the feed. Two layouts, each a function of the same
// props (P-0001):
// - `list` (the default): each headline with its outlet (when the feed has several outlets) and
//   its time under it;
// - `titles`: only the headlines.
// Text is never cut (ADR-0024). The widget estimates the lines of each headline and looks for the
// largest size (to 12 px) at which all the sections fit, first with 3 lines for each headline,
// then 2; then it shows fewer headlines for each feed; then it leaves out the last feeds ("+N
// more"). A headline that is longer than its lines ends with "…" after a whole word. Times are
// absolute (a time of an earlier day also has the short weekday). A feed that is loading, in error
// or unbound has a section that says so. A character that the fonts do not have becomes a near
// character or a space.

type Feed = z.output<typeof newsHeadlines.data>;
type Item = Feed['items'][number];
type Language = 'es' | 'en';

/** The most feeds: 6 sections of 1 headline fill an 800 × 480 tile at a readable size. */
const MAX_FEEDS = 6;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
const minText = 12;
/**
 * The advance of a character in em, by class, for the bold display font as the server renderer
 * draws it; a little wide on purpose, so a text is never cut. The editor canvas draws with the
 * fonts of the browser, which are narrower: there a tile can show some free space at its end.
 */
const NARROW = new Set([...'ijlI.,:;!|\'`·']);
const SEMI = new Set([...'frt()[]-"/ ']);
const WIDE = new Set([...'mwMW@%']);
const charEm = (char: string): number => {
  if (char === ' ') return 0.27;
  if (NARROW.has(char)) return 0.3;
  if (SEMI.has(char)) return 0.42;
  if (WIDE.has(char)) return 0.92;
  if (char >= '0' && char <= '9') return 0.63;
  if (char !== char.toLowerCase()) return 0.74;
  return 0.6;
};
/** The width of a text in em: the bold font, or the regular font (about 6 % narrower). */
const widthEm = (text: string, bold: boolean): number => {
  let sum = 0;
  for (const char of text) sum += charEm(char);
  return bold ? sum : sum * 0.94;
};

const layouts = ['list', 'titles'] as const;
type LayoutName = (typeof layouts)[number];
const counts = ['1', '2', '3', '4', '5'] as const;

const texts = {
  es: { name: 'Noticias', loading: 'Cargando…', error: 'Sin datos: error', unbound: 'Sin proveedor', more: (n: number) => `+${n} más` },
  en: { name: 'News', loading: 'Loading…', error: 'No data: error', unbound: 'No provider', more: (n: number) => `+${n} more` },
} as const;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

const config = z.object({
  layout: z.enum(layouts).default('list').meta({
    picker: 'preview',
    title: 'Layout',
    description: 'List: each headline with its outlet and time. Titles: only the headlines.',
  }),
  count: z.enum(counts).default('3').meta({
    title: 'Headlines per feed',
    description: 'The top headlines of each feed. When they do not fit the tile, the widget shows fewer.',
  }),
  label: z.string().max(40).default('').meta({ title: 'Label', description: 'The text of the header line. Empty: the name of the widget.' }),
  showSource: z.boolean().default(true).meta({ title: 'Outlet', description: 'Show the outlet of each headline, when the feed has several outlets.' }),
  showTime: z.boolean().default(true).meta({ title: 'Time', description: 'Show the time of each headline.' }),
  frame: frameConfig,
});
type Config = z.output<typeof config>;

// The characters of the fonts (packages/fonts, ADR-0016): Basic Latin, Latin-1 (no soft hyphen),
// Latin Extended-A (no U+0149) and some symbols. A widget cannot import the fonts package, so the
// ranges are here; the kit checks the glyphs of the examples.
const SYMBOLS = '₿°▲▼·…';
const inFonts = (code: number): boolean =>
  (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff && code !== 0xad) || (code >= 0x100 && code <= 0x17f && code !== 0x149);
const NEAR: Readonly<Record<string, string>> = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"',
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '―': '-', '−': '-',
  '•': '·', '­': '', '…': '…', '€': 'EUR',
};

/** The text with only the characters of the fonts: a near character for quotes and dashes, else a space. */
export const printable = (text: string): string =>
  [...text.normalize('NFC')]
    .map((char) => {
      const near = NEAR[char];
      if (near !== undefined) return near;
      const code = char.codePointAt(0) ?? 0;
      return inFonts(code) || SYMBOLS.includes(char) ? char : ' ';
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The lines of `words` in boxes of `w` px at `size`, in the bold or the regular font: greedy, as
 * the renderer wraps. A word longer than a line takes the lines that it needs (`wordBreak`).
 */
const wrap = (words: readonly string[], w: number, size: number, bold: boolean): string[][] => {
  const perLine = w / size;
  const space = widthEm(' ', bold);
  const lines: string[][] = [];
  let line: string[] = [];
  let used = 0;
  for (const word of words) {
    const length = widthEm(word, bold);
    const need = line.length === 0 ? length : used + space + length;
    if (need <= perLine) {
      line.push(word);
      used = need;
      continue;
    }
    if (line.length > 0) lines.push(line);
    line = [word];
    used = length;
    while (used > perLine) {
      lines.push([]);
      used -= perLine;
    }
  }
  if (line.length > 0) lines.push(line);
  return lines;
};

/** The title in at most `maxLines` lines: the whole title, or the words that fit and "…". */
const fitTitle = (title: string, w: number, size: number, bold: boolean, maxLines: number): { text: string; lines: number } => {
  const words = title.split(' ').filter((word) => word !== '');
  const lines = wrap(words, w, size, bold);
  if (lines.length <= maxLines) return { text: title, lines: Math.max(1, lines.length) };
  let kept = lines.slice(0, maxLines).flat();
  while (kept.length > 1 && wrap([...kept.slice(0, -1), `${kept[kept.length - 1]}…`], w, size, bold).length > maxLines) kept = kept.slice(0, -1);
  const text = `${kept.join(' ')}…`;
  return { text, lines: Math.min(maxLines, wrap(text.split(' '), w, size, bold).length) };
};

/** A text in one line of `w` px: the whole text, or its first characters and "…". */
const oneLine = (text: string, w: number, size: number, bold: boolean): string => {
  if (widthEm(text, bold) * size <= w) return text;
  let chars = [...text];
  while (chars.length > 1 && widthEm(`${chars.join('').trimEnd()}…`, bold) * size > w) chars = chars.slice(0, -1);
  return `${chars.join('').trimEnd()}…`;
};

/** The time of a headline: "14:05", or "Thu 22:10" for an earlier day. */
const timeOf = (ctx: Ctx, iso: string): string | null => {
  if (ctx.now === null) return null;
  const time = fmt.time(ctx, iso);
  return fmt.date(ctx, iso) === fmt.date(ctx, ctx.now.toISOString()) ? time : `${fmt.weekday(ctx, iso, 'short')} ${time}`;
};

/** One section as the data gives it: a feed with its name and its headlines, or the state of a feed. */
type Section =
  | { readonly kind: 'feed'; readonly heading: string | null; readonly items: readonly Item[]; readonly oneOutlet: boolean }
  | { readonly kind: 'state'; readonly text: string; readonly color: string };

const sectionOf = (state: SlotState<Feed>, language: Language, theme: Theme): Section => {
  if (state.status === 'ok' || state.status === 'stale') {
    const items = state.value.items;
    const outlets = new Set(items.map((item) => item.source));
    const only = outlets.size === 1 ? printable(items[0]!.source) : null;
    // The name of a feed of one outlet is the outlet; else the name that the provider gives.
    const heading = only ?? (state.value.feed === undefined ? null : printable(state.value.feed));
    return { kind: 'feed', heading: heading === '' ? null : heading, items, oneOutlet: only !== null };
  }
  const t = texts[language];
  if (state.status === 'loading') return { kind: 'state', text: t.loading, color: theme.colors.muted };
  if (state.status === 'error') return { kind: 'state', text: t.error, color: theme.colors.negative };
  return { kind: 'state', text: t.unbound, color: theme.colors.muted };
};

/** One headline as the widget draws it. */
type Row = { readonly title: string; readonly lines: number; readonly meta: string | null };
/** One section as the widget draws it, at the sizes of `Plan`. */
type Drawn =
  | { readonly kind: 'feed'; readonly heading: string | null; readonly rows: readonly Row[] }
  | { readonly kind: 'state'; readonly text: string; readonly color: string };
/** The sizes and the sections that fit the tile. */
type Plan = { readonly size: number; readonly metaSize: number; readonly headingSize: number; readonly sections: readonly Drawn[]; readonly more: number };

/** The px sizes of a plan at the title size `size`. */
const sizesOf = (size: number) => {
  const metaSize = Math.max(minText, Math.round(size * 0.8));
  const headingSize = Math.max(minText, Math.round(size * 0.8));
  return {
    metaSize,
    headingSize,
    line: Math.ceil(size * lineHeight),
    metaLine: Math.ceil(metaSize * lineHeight),
    headingLine: Math.ceil(headingSize * lineHeight) + 2,
    rowGap: Math.max(3, Math.round(size * 0.4)),
    sectionGap: Math.max(6, Math.round(size * 0.8)),
  };
};

/**
 * The sections at the title size `size`, with at most `count` headlines of at most `maxLines`
 * lines each, and their height in px.
 */
const drawAt = (sections: readonly Section[], layout: LayoutName, config: Config, ctx: Ctx, w: number, size: number, count: number, maxLines: number) => {
  const s = sizesOf(size);
  const display = layout === 'list';
  let height = 0;
  const drawn: Drawn[] = sections.map((section, index) => {
    if (index > 0) height += s.sectionGap;
    if (section.kind === 'state') {
      height += Math.ceil(minText * lineHeight);
      return section;
    }
    // A heading only when there is more than one section, or the feed has a name.
    const heading = section.heading === null ? null : oneLine(section.heading, w, s.headingSize, true);
    if (heading !== null) height += s.headingLine;
    const rows = section.items.slice(0, count).map((item, rowIndex): Row => {
      const fitted = fitTitle(printable(item.title), w, size, display, maxLines);
      const parts: string[] = [];
      if (layout === 'list' && config.showSource && !section.oneOutlet) parts.push(printable(item.source));
      const time = layout === 'list' && config.showTime ? timeOf(ctx, item.publishedAt) : null;
      if (time !== null) parts.push(time);
      const meta = parts.length === 0 ? null : oneLine(parts.join(' · '), w, s.metaSize, false);
      height += (rowIndex > 0 ? s.rowGap : 0) + fitted.lines * s.line + (meta === null ? 0 : s.metaLine);
      return { title: fitted.text, lines: fitted.lines, meta };
    });
    return { kind: 'feed', heading, rows };
  });
  return { drawn, height, s };
};

/**
 * The plan of the tile: the largest title size (from `start` down to 12 px) at which all the
 * sections fit with `count` headlines, first with 3 lines for each headline, then 2 (list) or 2
 * then 1 (titles); then the same with fewer headlines; then the sections that fit at 12 px with 1
 * headline, and "+N more" for the others.
 */
const planOf = (sections: readonly Section[], layout: LayoutName, config: Config, ctx: Ctx, w: number, body: number, start: number): Plan => {
  const count = Number(config.count);
  const lineSteps = layout === 'list' ? [3, 2] : [2, 1];
  for (let n = count; n >= 1; n -= 1) {
    for (const maxLines of lineSteps) {
      for (let size = Math.max(minText, start); size >= minText; size -= 1) {
        const { drawn, height, s } = drawAt(sections, layout, config, ctx, w, size, n, maxLines);
        if (height <= body) return { size, metaSize: s.metaSize, headingSize: s.headingSize, sections: drawn, more: 0 };
      }
    }
  }
  // The first sections that fit, with room for the line "+N more".
  const moreLine = Math.ceil(minText * lineHeight) + sizesOf(minText).sectionGap;
  for (let shown = sections.length - 1; shown >= 1; shown -= 1) {
    const { drawn, height, s } = drawAt(sections.slice(0, shown), layout, config, ctx, w, minText, 1, lineSteps[lineSteps.length - 1]!);
    if (height + moreLine <= body) return { size: minText, metaSize: s.metaSize, headingSize: s.headingSize, sections: drawn, more: sections.length - shown };
  }
  const { drawn, s } = drawAt(sections.slice(0, 1), layout, config, ctx, w, minText, 1, 1);
  return { size: minText, metaSize: s.metaSize, headingSize: s.headingSize, sections: drawn, more: sections.length - 1 };
};

const titleStyle = (theme: Theme, size: number, display: boolean) =>
  ({
    display: 'flex',
    fontSize: size,
    lineHeight,
    color: theme.colors.fg,
    fontFamily: display ? theme.fonts.display : theme.fonts.body,
    wordBreak: 'break-word',
  }) as const;

const metaStyle = (theme: Theme, size: number) => ({ display: 'flex', fontSize: size, lineHeight, color: theme.colors.muted, whiteSpace: 'nowrap' }) as const;

/** The start size of the titles: the label size of the row, larger in a large tile (at most 26 px). */
const startOf = (frame: TileFrame): number => Math.max(minText, Math.min(26, Math.round(15 * frame.scale)));

/** The elements of a plan: each section, its heading and its headlines. */
const sectionsOf = (plan: Plan, layout: LayoutName, theme: Theme, language: Language): Child[] => {
  const s = sizesOf(plan.size);
  const display = layout === 'list';
  const children: Child[] = plan.sections.map((section, index) => {
    const top = index === 0 ? 0 : s.sectionGap;
    if (section.kind === 'state') {
      return el('div', { display: 'flex', flexShrink: 0, marginTop: top, fontSize: minText, lineHeight, color: section.color, whiteSpace: 'nowrap' }, section.text);
    }
    return el(
      'div',
      { display: 'flex', flexDirection: 'column', flexShrink: 0, marginTop: top },
      section.heading === null
        ? null
        : el(
            'div',
            { display: 'flex', fontSize: plan.headingSize, lineHeight, marginBottom: 2, color: theme.colors.muted, fontFamily: theme.fonts.display, whiteSpace: 'nowrap' },
            section.heading,
          ),
      ...section.rows.map((row, rowIndex) =>
        el(
          'div',
          { display: 'flex', flexDirection: 'column', flexShrink: 0, marginTop: rowIndex === 0 ? 0 : s.rowGap },
          el('div', titleStyle(theme, plan.size, display), row.title),
          row.meta === null ? null : el('div', metaStyle(theme, plan.metaSize), row.meta),
        ),
      ),
    );
  });
  if (plan.more > 0) {
    children.push(
      el('div', { display: 'flex', flexShrink: 0, marginTop: sizesOf(minText).sectionGap, fontSize: minText, lineHeight, color: theme.colors.muted }, texts[language].more(plan.more)),
    );
  }
  return children;
};

/** The header line: the label. */
const headerLine = (frame: TileFrame, theme: Theme, label: string): BoxElement =>
  el(
    'div',
    { display: 'flex', flexShrink: 0, fontSize: frame.label, lineHeight, whiteSpace: 'nowrap', marginBottom: Math.max(2, Math.round(frame.label / 3)) },
    el('span', { fontFamily: theme.fonts.display, color: theme.colors.fg }, label),
  );

export default defineWidget({
  id: 'news',
  version: 1,
  name: { es: 'Noticias', en: 'News' },
  data: { feeds: slot(newsHeadlines, { many: true, max: MAX_FEEDS }) },
  config,
  size: { min: { w: 160, h: 100 }, default: { w: 400, h: 240 }, max: { w: 800, h: 480 } },
  // A new set of headlines is a full refresh of the panel: 30 min keeps the panel calm.
  freshness: { maxAgeMs: 30 * 60_000 },
  // The headlines stay on the panel for at least 30 min (ADR-0031 [PROPOSED]).
  redraw: { holdMs: 30 * 60_000 },
  render: ({ data, config, size, theme: profileTheme, ctx }) => {
    const frame = tileFrame({ frame: config.frame, size, theme: profileTheme });
    const theme = frame.theme;
    const language = languageOf(ctx);
    const stale = data.feeds.find((state) => state.status === 'stale');
    const badge = stale === undefined ? null : StaleBadge({ state: stale, theme, ctx, width: frame.content.w });
    const label = printable(config.label) === '' ? texts[language].name : printable(config.label);
    const header = headerLine(frame, theme, oneLine(label, frame.content.w, frame.label, true));
    const headerH = Math.ceil(frame.label * lineHeight) + Math.max(2, Math.round(frame.label / 3));
    // 2 px of reserve: the renderer rounds the boxes, and a text is never cut.
    const body = frame.content.h - headerH - (badge !== null ? badgeHeight : 0) - 2;
    const sections = data.feeds.map((state) => sectionOf(state, language, theme));
    const plan = planOf(sections, config.layout, config, ctx, frame.content.w, body, startOf(frame));
    const card = el(
      'div',
      frame.style,
      frame.rule === null ? null : el('div', frame.rule),
      header,
      el('div', { display: 'flex', flexDirection: 'column', flexGrow: 1, minHeight: 0 }, ...sectionsOf(plan, config.layout, theme, language)),
      badge,
    );
    return frame.outer === null ? card : el('div', frame.outer, card);
  },
});
