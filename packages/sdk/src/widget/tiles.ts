import type { Ctx, SlotError, SlotErrorCode, SlotState, Theme } from '@magicdashboard/types';
import { h, type WidgetElement } from './element.js';
import type { Size } from './define.js';
import { fmt } from './fmt.js';

// Standard tiles, `StaleBadge` and the unsynced clock indicator. Only theme colors and only
// characters of the font subset (ADR-0016). The renderer sets the font family.

type Language = 'es' | 'en';

/** Spanish for an `es` locale, English for any other locale [PROPOSED, ADR-0018]. */
const languageOf = (ctx: Ctx): Language => (ctx.locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en');

/** The text size and the height of the line of `StaleBadge` with a `width`. */
const BADGE_FONT_SIZE = 12;
const BADGE_HEIGHT = 16;

const texts = {
  es: {
    unbound: 'Sin fuente de datos',
    loading: 'Cargando…',
    stale: 'Desactualizado',
    unsynced: 'Hora no sincronizada',
    notAvailable: 'No disponible',
    errors: {
      auth: 'Error de autenticación',
      rate_limited: 'Límite de solicitudes',
      timeout: 'Tiempo de espera agotado',
      network: 'Sin conexión',
      schema: 'Datos no válidos',
      upstream: 'Error del servicio',
      not_supported: 'No disponible en el servicio',
      no_recent_data: 'Sin datos recientes',
      unknown: 'Error',
    },
  },
  en: {
    unbound: 'No data source',
    loading: 'Loading…',
    stale: 'Stale',
    unsynced: 'Time not synced',
    notAvailable: 'Not available',
    errors: {
      auth: 'Authentication error',
      rate_limited: 'Rate limited',
      timeout: 'Request timed out',
      network: 'No connection',
      schema: 'Invalid data',
      upstream: 'Service error',
      not_supported: 'Not offered by the service',
      no_recent_data: 'No recent data',
      unknown: 'Error',
    },
  },
} as const satisfies Record<Language, { errors: Record<SlotErrorCode, string> } & Record<string, unknown>>;

type TileProps = { size: Size; theme: Theme; ctx: Ctx };

const tile = ({ size, theme }: TileProps, color: string, text: string): WidgetElement =>
  h(
    'div',
    {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: size.w,
      height: size.h,
      padding: 8,
      // The renderer puts the tile in a root box of its own; without `border-box`, Satori makes the tile 16 px higher.
      boxSizing: 'border-box',
      backgroundColor: theme.colors.bg,
      color,
      fontSize: 16,
      textAlign: 'center',
    },
    text,
  );

/** Tile of a required slot without a provider. */
export const UnboundTile = (props: TileProps): WidgetElement =>
  tile(props, props.theme.colors.muted, texts[languageOf(props.ctx)].unbound);

/** Tile of a required slot that was never fetched. */
export const LoadingTile = (props: TileProps): WidgetElement =>
  tile(props, props.theme.colors.muted, texts[languageOf(props.ctx)].loading);

/**
 * Tile of a widget instance that the renderer cannot draw: its `widgetType` is not in the
 * registry [PROPOSED, ADR-0018].
 */
export const NotAvailableTile = (props: TileProps): WidgetElement =>
  tile(props, props.theme.colors.muted, texts[languageOf(props.ctx)].notAvailable);

/**
 * Tile of a required slot that failed and has no value. It shows a fixed text for the error
 * code, not `error.message`: the message comes from the provider and can be long or contain
 * characters outside the font subset [PROPOSED, ADR-0018].
 */
export const ErrorTile = (props: TileProps & { error: SlotError }): WidgetElement =>
  tile(props, props.theme.colors.negative, texts[languageOf(props.ctx)].errors[props.error.code]);

/**
 * Badge of a `stale` slot; `null` for any other state. It shows an absolute time, never
 * "N min ago", so the frame does not change at each refresh: the time of `observedAt`, with
 * its date when the date is not the date of `ctx.now`. With `ctx.now = null` it shows no
 * time (architecture §5), and also no time when `observedAt` is not a valid date. The color
 * is `warning` if the last request failed (`lastError`), else `muted` [PROPOSED, ADR-0018].
 *
 * With `width` (the width of the content of the tile, in px), the badge is always one line of
 * 16 px: when the text does not fit, it leaves out the date, then the time [PROPOSED, ADR-0025].
 * Without `width`, the text is complete and can wrap (the behavior before ADR-0025).
 */
export const StaleBadge = ({ state, theme, ctx, width }: { state: SlotState<unknown>; theme: Theme; ctx: Ctx; width?: number }): WidgetElement | null => {
  if (state.status !== 'stale') return null;
  const label = texts[languageOf(ctx)].stale;
  const forms: string[] = [];
  // An `observedAt` that does not parse gives only the label: the badge does not throw.
  if (ctx.now !== null && !Number.isNaN(Date.parse(state.observedAt))) {
    const day = fmt.date(ctx, state.observedAt);
    const time = fmt.time(ctx, state.observedAt);
    if (day !== fmt.date(ctx, ctx.now.toISOString())) forms.push(`${label} · ${day} ${time}`);
    forms.push(`${label} · ${time}`);
  }
  forms.push(label);
  // 0.6 em for each character of 12 px text, a little wide on purpose: the badge is never cut.
  const fits = (text: string): boolean => width === undefined || [...text].length * 0.6 * BADGE_FONT_SIZE <= width;
  const text = forms.find(fits) ?? label;
  return h(
    'span',
    {
      display: 'flex',
      fontSize: BADGE_FONT_SIZE,
      ...(width === undefined ? {} : { lineHeight: BADGE_HEIGHT / BADGE_FONT_SIZE, height: BADGE_HEIGHT, flexShrink: 0, whiteSpace: 'nowrap' }),
      color: state.lastError === undefined ? theme.colors.muted : theme.colors.warning,
    },
    text,
  );
};

/** The fixed "time not synced" indicator that `renderWidget` draws in the bottom-right corner. */
export const UnsyncedIndicator = ({ theme, ctx }: { theme: Theme; ctx: Ctx }): WidgetElement =>
  h(
    'span',
    {
      display: 'flex',
      position: 'absolute',
      right: 2,
      bottom: 2,
      padding: '1px 4px',
      fontSize: 10,
      color: theme.colors.warning,
      backgroundColor: theme.colors.bg,
    },
    texts[languageOf(ctx)].unsynced,
  );
