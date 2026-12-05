import { marketQuote } from '@magicdashboard/capabilities';
import { StaleBadge, defineWidget, fmt, slot, z, type Size } from '@magicdashboard/sdk/widget';
import { el, type BoxElement, type ImageElement } from './element.js';

// `price` widget: the price of one asset and its change in one window (ADR-0011). Layout
// [PROPOSED, ADR-0018]: a header with the icon (if the data has one) and the symbol, the
// price in the display font, the change with ▲/▼ in `positive`/`negative`, and `StaleBadge`
// when the data is stale. The font sizes come from the size of the tile.

const changeWindows = ['1h', '24h', '7d'] as const;

/** Average advance of a character of Inter Bold, in em, with a margin (digits are ~0.6 em). */
const charWidthEm = 0.66;
const lineHeight = 1.2;
/** Height of the line of `StaleBadge` (12 px text). */
const badgeHeight = 16;

type Layout = { padding: number; small: number; price: number };

/**
 * The font sizes for a tile: `small` (header and change) scales with the tile, from 12 px at
 * the minimum size; the price takes the space that is left, and its text fits in the width.
 */
const layoutOf = (size: Size, priceText: string, rows: { change: boolean; badge: boolean }): Layout => {
  const scale = Math.min(size.w / 320, size.h / 160);
  const padding = Math.max(4, Math.round(8 * scale));
  const small = Math.max(12, Math.round(18 * scale));
  const used = small * lineHeight * (rows.change ? 2 : 1) + (rows.badge ? badgeHeight : 0);
  const byHeight = (size.h - 2 * padding - used) / lineHeight;
  const byWidth = (size.w - 2 * padding) / (Math.max(1, [...priceText].length) * charWidthEm);
  const price = Math.max(8, Math.floor(Math.min(byHeight, byWidth, Math.max(22, 44 * scale) * 1.5)));
  return { padding, small, price };
};

export default defineWidget({
  id: 'price',
  version: 1,
  name: { es: 'Precio de un activo', en: 'Asset price' },
  data: { quote: slot(marketQuote) },
  config: z.object({ changeWindow: z.enum(changeWindows).default('24h') }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
  render: ({ data, config, size, theme, assets, ctx }) => {
    const quote = data.quote;
    const { symbol, price, currency, change, icon } = quote.value;
    const priceText = fmt.price(ctx, price, currency);
    const changeValue = change[config.changeWindow];
    const badge = StaleBadge({ state: quote, theme, ctx });
    const { padding, small, price: priceSize } = layoutOf(size, priceText, { change: changeValue !== undefined, badge: badge !== null });
    const iconSize = Math.round(small * lineHeight);
    // The image address is the direct result of `assets.resolve` (ADR-0011); without an icon,
    // or when the server could not load it, the header has only the symbol.
    const iconSrc = icon === undefined ? null : assets.resolve(icon);
    const iconElement: ImageElement | null =
      iconSrc === null
        ? null
        : { type: 'img', props: { src: iconSrc, width: iconSize, height: iconSize, style: { marginRight: Math.round(small / 3), flexShrink: 0 } }, key: null };

    // The header is one line (as `layoutOf` assumes): a long symbol ends in "…".
    const header = el(
      'div',
      { display: 'flex', alignItems: 'center', fontSize: small, lineHeight, color: theme.colors.muted, whiteSpace: 'nowrap', overflow: 'hidden' },
      iconElement,
      el('span', { fontFamily: theme.fonts.display, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }, symbol),
    );

    const priceLine = el(
      'div',
      { display: 'flex', fontFamily: theme.fonts.display, fontSize: priceSize, lineHeight, color: theme.colors.fg, whiteSpace: 'nowrap' },
      priceText,
    );

    let changeLine: BoxElement | null = null;
    if (changeValue !== undefined) {
      // The direction comes from the shown value: a change that rounds to 0 ("0%") has no
      // arrow and is `muted`. `fmt.percent` writes Latin digits in each locale.
      const changeText = fmt.percent(ctx, changeValue);
      const direction = /[1-9]/.test(changeText) ? Math.sign(changeValue) : 0;
      const color = direction > 0 ? theme.colors.positive : direction < 0 ? theme.colors.negative : theme.colors.muted;
      const arrow = direction > 0 ? '▲ ' : direction < 0 ? '▼ ' : '';
      changeLine = el(
        'div',
        { display: 'flex', alignItems: 'baseline', fontSize: small, lineHeight, whiteSpace: 'nowrap' },
        el('span', { color }, `${arrow}${changeText}`),
        el('span', { color: theme.colors.muted, marginLeft: Math.round(small / 3) }, config.changeWindow),
      );
    }

    return el(
      'div',
      {
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        width: size.w,
        height: size.h,
        padding,
        backgroundColor: theme.colors.bg,
        overflow: 'hidden',
      },
      header,
      priceLine,
      changeLine,
      badge,
    );
  },
});
