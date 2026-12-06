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

const ipsText = (ips: readonly string[], none: string): string => {
  if (ips.length === 0) return none;
  const shown = ips.slice(0, MAX_IPS).join(', ');
  return ips.length > MAX_IPS ? `${shown} +${ips.length - MAX_IPS}` : shown;
};

/** The font sizes for a tile: they scale with the tile, from 12 px at the minimum size. */
const layoutOf = (size: Size, rows: number, badge: boolean) => {
  const padding = Math.max(6, Math.round(Math.min(size.w / 800, size.h / 480) * 32));
  // The title counts as 1.5 rows; the badge takes 16 px.
  const byHeight = (size.h - 2 * padding - (badge ? 16 : 0)) / ((rows + 1.5) * lineHeight * 1.15);
  const text = Math.max(12, Math.floor(Math.min(byHeight, 28)));
  return { padding, text, title: Math.max(14, Math.round(text * 1.4)), labelWidth: Math.round(text * 5.6) };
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
    const badge = StaleBadge({ state, theme, ctx });
    const rows: [label: string, value: string, color: string][] = [
      [t.name, hostname, theme.colors.fg],
      [t.address, adminUrl, theme.colors.accent],
      [t.ips, ipsText(ips, t.noIps), ips.length === 0 ? theme.colors.muted : theme.colors.fg],
      [t.network, network.online ? t.online : t.offline, network.online ? theme.colors.positive : theme.colors.negative],
      [t.clock, clock.synced ? t.synced : t.unsynced, clock.synced ? theme.colors.positive : theme.colors.warning],
      [t.version, version, theme.colors.fg],
    ];
    const layout = layoutOf(size, rows.length, badge !== null);
    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        width: size.w,
        height: size.h,
        padding: layout.padding,
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      el(
        'div',
        { display: 'flex', fontFamily: theme.fonts.display, fontSize: layout.title, lineHeight, color: theme.colors.fg, marginBottom: Math.round(layout.text / 2), whiteSpace: 'nowrap', overflow: 'hidden' },
        t.title,
      ),
      ...rows.map(([label, value, color]) => row(theme, layout, label, value, color)),
      badge,
    );
  },
});

/** One row: the label in `muted` and the value, on one line (a long value ends in "…"). */
function row(theme: Theme, layout: { text: number; labelWidth: number }, label: string, value: string, color: string): BoxElement {
  return el(
    'div',
    { display: 'flex', alignItems: 'baseline', fontSize: layout.text, lineHeight, whiteSpace: 'nowrap', overflow: 'hidden' },
    el('span', { color: theme.colors.muted, width: layout.labelWidth, flexShrink: 0 }, label),
    el('span', { color, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, value),
  );
}

