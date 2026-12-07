import { timeClock } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, slot, z, type Size } from '@magicdashboard/sdk/widget';
import { el } from './element.js';

// `clock` widget (card 2.19 [PROPOSED]): the time of its `time.clock` slot in large digits and,
// below it, the weekday and the date (ADR-0011). The time comes from the data of the slot, never
// from `Date` or `ctx.now`: the data changes one time in each step of the query, so the frame
// changes, and the panel refreshes, at most one time in each step. `fmt.time` and `fmt.weekday`
// use `ctx.locale` and `ctx.timeZone`, so the locale selects the 12-hour or the 24-hour form.
// Layout [PROPOSED, ADR-0018, ADR-0023 "Panel tiles"]: a rule in `fg` on top, the weekday,
// the time and the date, from the top left; the font sizes come from the size of the tile.
// With an unsynced clock (`ctx.now === null`) a widget shows no time (architecture §5,
// "Unsynced clock"): a value from before the boot would be wrong. The tile shows `--:--` and
// no date; the SDK adds the "time not synced" indicator [PROPOSED, ADR-0018].

/** The text of the time when the clock of the device is not synchronized. */
const UNSYNCED_TIME_TEXT = '--:--';

/** Average advance of a character of Inter Bold, in em, with a margin (as the `price` widget). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;
/** The rule on top of the tile: 2 px of `fg`, sharp on the panel (no dithering). */
const ruleHeight = 2;

type Layout = { padding: number; label: number; small: number; time: number; ruleGap: number };

/** The font sizes: `small` (weekday and date) scales with the tile; the time takes the space that is left. */
const layoutOf = (size: Size, timeText: string, rows: { date: boolean; badge: boolean }): Layout => {
  const scale = Math.min(size.w / 320, size.h / 160);
  // The chrome (ADR-0023): at most its size at the default tile, so tiles of one row line up.
  const chrome = Math.min(1, scale);
  const padding = Math.max(8, Math.round(16 * chrome));
  const label = Math.max(12, Math.round(16 * chrome));
  const ruleGap = Math.max(4, Math.round(label / 2));
  const small = Math.max(12, Math.round(18 * scale));
  const used = ruleHeight + ruleGap + (rows.date ? (label + small) * lineHeight : 0) + (rows.badge ? badgeHeight : 0);
  const byHeight = (size.h - 2 * padding - used) / lineHeight;
  const byWidth = (size.w - 2 * padding) / (Math.max(1, [...timeText].length) * charWidthEm);
  return { padding, label, small, time: Math.max(8, Math.floor(Math.min(byHeight, byWidth))), ruleGap };
};

export default defineWidget({
  id: 'clock',
  version: 1,
  name: { es: 'Reloj', en: 'Clock' },
  data: { main: slot(timeClock) },
  config: z.object({
    showDate: z.boolean().default(true).describe('Show the weekday and the date below the time.'),
  }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  // 3 min [PROPOSED, ADR-0018]: the scheduler requests the key each 60 s on the HAT (E)
  // (max(60 s, 180 s − 210 s)) and each 150 s with the file profile (180 s − 30 s). A value is
  // stale only after some failed requests, so a stale badge does not cost an extra refresh.
  freshness: { maxAgeMs: 3 * 60_000 },
  render: ({ data, config, size, theme, ctx }) => {
    const { time } = data.main.value;
    const synced = ctx.now !== null;
    const showDate = config.showDate && synced;
    const timeText = synced ? fmt.time(ctx, time) : UNSYNCED_TIME_TEXT;
    const badge = StaleBadge({ state: data.main, theme, ctx });
    const { padding, label, small, time: timeSize, ruleGap } = layoutOf(size, timeText, { date: showDate, badge: badge !== null });
    const smallLine = {
      display: 'flex',
      fontSize: small,
      lineHeight,
      color: theme.colors.muted,
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
    } as const;

    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-start',
        width: size.w,
        height: size.h,
        padding,
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      el('div', { display: 'flex', flexShrink: 0, height: ruleHeight, marginBottom: ruleGap, backgroundColor: theme.colors.fg }),
      showDate ? el('div', { ...smallLine, fontSize: label, fontFamily: theme.fonts.display, color: theme.colors.fg }, fmt.weekday(ctx, time)) : null,
      el('div', { display: 'flex', fontFamily: theme.fonts.display, fontSize: timeSize, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' }, timeText),
      showDate ? el('div', smallLine, fmt.date(ctx, time)) : null,
      badge,
    );
  },
});
