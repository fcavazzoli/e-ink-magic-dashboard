import { deviceInfo } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, slot, z, type Size } from '@magicdashboard/sdk/widget';
import type { Ctx, Theme } from '@magicdashboard/types';
import { el, type BoxElement } from './element.js';

// `device-status` system widget (architecture §6, "System screens"; card 1.26): the state of the
// device from `device.info`. Layout [PROPOSED, ADR-0018]: a title, then one row for each field
// (name, address of the editor, IP addresses, network, clock, version), and `StaleBadge` when the
// data is stale. The network and the clock rows use `positive`/`negative`/`warning`; an unsynced
// clock shows "Time not synced" (the same text as the indicator of the SDK). No time and no
// uptime: the frame must not change at each refresh.

type Language = 'es' | 'en';

const texts = {
  es: {
    title: 'Estado del dispositivo',
    name: 'Nombre',
    address: 'Dirección',
    ips: 'IP',
    noIps: 'Sin dirección IP',
    network: 'Red',
    online: 'Con conexión',
    offline: 'Sin conexión',
    clock: 'Reloj',
    synced: 'Sincronizado',
    unsynced: 'Hora no sincronizada',
    version: 'Versión',
  },
  en: {
    title: 'Device status',
    name: 'Name',
    address: 'Address',
    ips: 'IP',
    noIps: 'No IP address',
    network: 'Network',
    online: 'Online',
    offline: 'Offline',
    clock: 'Clock',
    synced: 'Synced',
    unsynced: 'Time not synced',
    version: 'Version',
  },
} as const;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

/** The most IP addresses in the row; the others become "+N" [PROPOSED, ADR-0018]. */
const MAX_IPS = 3;

const lineHeight = 1.25;

/** Width of a character in em, a little wide on purpose: a value is never cut. Punctuation of addresses is narrow. */
const narrowChars = new Set([...'.,:;!|\'il']);
const charWidthEm = (char: string): number => (char === ' ' ? 0.3 : narrowChars.has(char) ? 0.32 : 0.6);
/** The estimated width of a text in em. */
const widthEm = (text: string): number => [...text].reduce((sum, char) => sum + charWidthEm(char), 0);
const fits = (text: string, width: number, size: number): boolean => widthEm(text) * size <= width;

/** The IP addresses that fit `width` (at most `MAX_IPS`), and "+N" for the others. The first address always shows. */
const ipsText = (ips: readonly string[], none: string, width: number, size: number): string => {
  if (ips.length === 0) return none;
  let count = Math.min(ips.length, MAX_IPS);
  const textOf = (n: number) => (n < ips.length ? `${ips.slice(0, n).join(', ')} +${ips.length - n}` : ips.join(', '));
  while (count > 1 && !fits(textOf(count), width, size)) count -= 1;
  return textOf(count);
};

type Layout = { readonly padding: number; readonly text: number; readonly title: number; readonly labelWidth: number };

const layoutAt = (size: Size, text: number): Layout => ({
  padding: Math.max(6, Math.round(Math.min(size.w / 800, size.h / 480) * 32)),
  text,
  title: Math.max(14, Math.round(text * 1.4)),
  labelWidth: Math.round(text * 5.6),
});

/** The lines of a value that wraps (the name and the address of the editor): 1 or more. */
const linesOf = (value: string, width: number, text: number): number => Math.max(1, Math.ceil((widthEm(value) * text) / Math.max(1, width)));

/**
 * The largest text size (28 px down to 12 px) at which the title and each one-line value fit the width,
 * and all the rows fit the height. The name and the address wrap; they add lines.
 * At 12 px the layout is used also if it does not fit: that is the smallest readable text.
 */
const layoutOf = (size: Size, title: string, oneLine: readonly string[], wrapping: readonly string[], badge: boolean): { layout: Layout; lines: number[] } => {
  for (let text = 28; ; text -= 1) {
    const layout = layoutAt(size, text);
    const valueWidth = size.w - 2 * layout.padding - layout.labelWidth;
    const lines = wrapping.map((value) => linesOf(value, valueWidth, text));
    const rows = oneLine.length + lines.reduce((sum, n) => sum + n, 0);
    // The title takes 1.5 rows; the badge takes 16 px.
    const height = (rows + 1.5) * lineHeight * 1.15 * text + (badge ? 16 : 0);
    const wide = widthEm(title) * layout.title <= size.w - 2 * layout.padding && oneLine.every((value) => widthEm(value) * text <= valueWidth);
    if (text === 12 || (wide && height <= size.h - 2 * layout.padding)) return { layout, lines };
  }
};

export default defineWidget({
  id: 'device-status',
  version: 1,
  name: { es: 'Estado del dispositivo', en: 'Device status' },
  data: { device: slot(deviceInfo) },
  config: z.object({}),
  size: { min: { w: 320, h: 200 }, default: { w: 800, h: 480 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 10 * 60_000 },
  render: ({ data, size, theme, ctx }) => {
    const state = data.device;
    const { hostname, ips, adminUrl, version, network, clock } = state.value;
    const t = texts[languageOf(ctx)];
    const badge = StaleBadge({ state, theme, ctx, width: size.w - 2 * layoutAt(size, 12).padding });
    const networkText = network.online ? t.online : t.offline;
    const clockText = clock.synced ? t.synced : t.unsynced;
    // The shortest form of the IP addresses: the first one and "+N".
    const fewestIps = ips.length === 0 ? t.noIps : ips.length === 1 ? ips[0]! : `${ips[0]} +${ips.length - 1}`;
    const { layout, lines } = layoutOf(size, t.title, [fewestIps, networkText, clockText, version], [hostname, adminUrl], badge !== null);
    const valueWidth = size.w - 2 * layout.padding - layout.labelWidth;
    const [nameLines, urlLines] = lines as [number, number];
    const rows: [label: string, value: string, color: string][] = [
      [t.name, hostname, theme.colors.fg],
      [t.address, adminUrl, theme.colors.accent],
      [t.ips, ipsText(ips, t.noIps, valueWidth, layout.text), ips.length === 0 ? theme.colors.muted : theme.colors.fg],
      [t.network, networkText, network.online ? theme.colors.positive : theme.colors.negative],
      [t.clock, clockText, clock.synced ? theme.colors.positive : theme.colors.warning],
      [t.version, version, theme.colors.fg],
    ];
    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        width: size.w,
        height: size.h,
        padding: layout.padding,
        // The renderer puts the tile in a root box of its own: without `border-box`, Satori makes it 2 × padding higher.
        boxSizing: 'border-box',
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      el(
        'div',
        { display: 'flex', fontFamily: theme.fonts.display, fontSize: layout.title, lineHeight, color: theme.colors.fg, marginBottom: Math.round(layout.text / 2), whiteSpace: 'nowrap', overflow: 'hidden' },
        t.title,
      ),
      ...rows.map(([label, value, color]) => row(theme, layout, label, value, color, (label === t.name && nameLines > 1) || (label === t.address && urlLines > 1))),
      badge,
    );
  },
});

/** One row: the label in `muted` and the value, on one line (a long value ends in "…"). */
function row(theme: Theme, layout: { text: number; labelWidth: number }, label: string, value: string, color: string, wrap = false): BoxElement {
  return el(
    'div',
    { display: 'flex', alignItems: wrap ? 'flex-start' : 'baseline', flexShrink: 0, fontSize: layout.text, lineHeight, whiteSpace: wrap ? 'normal' : 'nowrap', overflow: 'hidden' },
    el('span', { color: theme.colors.muted, width: layout.labelWidth, flexShrink: 0 }, label),
    wrap
      ? el('span', { color, wordBreak: 'break-all', minWidth: 0 }, value)
      : el('span', { color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, value),
  );
}

