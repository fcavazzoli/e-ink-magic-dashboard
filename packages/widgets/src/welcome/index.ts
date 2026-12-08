import { deviceInfo } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, slot, z, type Size } from '@magicdashboard/sdk/widget';
import type { Ctx } from '@magicdashboard/types';
import { el } from './element.js';

// `welcome` system widget (architecture §6, "First boot"; card 1.26): how to get to the editor.
// Layout [PROPOSED, ADR-0018]: a title, one line of instructions, the address of the editor as
// text (no QR code until ADR-0007), the host name and the first IP address, then a line for each
// problem (no network, time not synced) and `StaleBadge` when the data is stale. No time: the
// frame must not change at each refresh.

type Language = 'es' | 'en';

const texts = {
  es: {
    title: 'Te damos la bienvenida',
    instructions: 'Para configurar la pantalla, abrir esta dirección en una computadora de la misma red:',
    offline: 'Sin conexión de red',
    unsynced: 'Hora no sincronizada',
  },
  en: {
    title: 'Welcome',
    instructions: 'To set up the display, open this address on a computer on the same network:',
    offline: 'No network connection',
    unsynced: 'Time not synced',
  },
} as const;

/** Spanish for an `es` locale, English for any other locale (the rule of the SDK texts, ADR-0018). */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

const lineHeight = 1.25;
/** Average advance of a character of Inter Bold, in em, with a margin. */
const charWidthEm = 0.62;

/** The font sizes for a tile: they scale with the tile, from 12 px at the minimum size; the address fits in the width. */
const layoutOf = (size: Size, url: string) => {
  const scale = Math.min(size.w / 800, size.h / 480);
  const padding = Math.max(6, Math.round(32 * scale));
  const text = Math.max(12, Math.round(22 * scale));
  const title = Math.max(16, Math.round(40 * scale));
  const byWidth = (size.w - 2 * padding) / (Math.max(1, [...url].length) * charWidthEm);
  const address = Math.max(12, Math.floor(Math.min(byWidth, 44 * Math.max(scale, 0.5))));
  return { padding, text, title, address };
};

export default defineWidget({
  id: 'welcome',
  version: 1,
  name: { es: 'Bienvenida', en: 'Welcome' },
  data: { device: slot(deviceInfo) },
  config: z.object({}),
  size: { min: { w: 320, h: 200 }, default: { w: 800, h: 480 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 10 * 60_000 },
  render: ({ data, size, theme, ctx }) => {
    const state = data.device;
    const { hostname, ips, adminUrl, network, clock } = state.value;
    const t = texts[languageOf(ctx)];
    const layout = layoutOf(size, adminUrl);
    const oneLine = { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as const;
    const first = ips[0];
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
      el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: layout.title, lineHeight, color: theme.colors.fg, ...oneLine }, t.title),
      el('div', { display: 'flex', fontSize: layout.text, lineHeight, color: theme.colors.muted, marginTop: Math.round(layout.text / 2) }, t.instructions),
      el(
        'div',
        { display: 'flex', fontFamily: theme.fonts.display, fontSize: layout.address, lineHeight, color: theme.colors.accent, marginTop: Math.round(layout.text / 2), ...oneLine },
        adminUrl,
      ),
      el('div', { display: 'flex', fontSize: layout.text, lineHeight, color: theme.colors.fg, ...oneLine }, first === undefined ? hostname : `${hostname} · ${first}`),
      network.online ? null : el('div', { display: 'flex', fontSize: layout.text, lineHeight, color: theme.colors.negative, marginTop: Math.round(layout.text / 2), ...oneLine }, t.offline),
      clock.synced ? null : el('div', { display: 'flex', fontSize: layout.text, lineHeight, color: theme.colors.warning, ...oneLine }, t.unsynced),
      StaleBadge({ state, theme, ctx, width: size.w - 2 * layout.padding }),
    );
  },
});
