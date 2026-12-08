import type { weatherConditions } from '@magicdashboard/capabilities';
import type { Theme } from '@magicdashboard/types';
import { svg, type SvgElement } from './element.js';

// The condition icon of the `weather` widget [PROPOSED, ADR-0022]: inline SVG shapes in a
// 64 × 64 view box, drawn by the author of the widget (no image file and no emoji: the fonts have
// no emoji, ADR-0016). Colors come only from the theme, so each one is a color of the HAT (E) panel:
// the sun in `warning` (yellow) with rays and an outline in `negative` (red); the moon in `warning`
// with an `accent` (blue) outline; a white cloud (`bg`, so it covers the sun behind it) with an
// `accent` outline; the back cloud of "cloudy" and the storm cloud in `muted` (gray, black on the
// panel); rain, drizzle and snow in `accent`; the bolt in `warning` with a `negative` outline.

type Condition = (typeof weatherConditions)[number];

/** A cloud outline: three arcs over a flat base, moved by `dx`, `dy`. */
const cloudPath = (dx: number, dy: number): string => {
  const p = (x: number, y: number): string => `${x + dx} ${y + dy}`;
  return `M ${p(14, 50)} A 10 10 0 0 1 ${p(16, 30)} A 14 14 0 0 1 ${p(44, 26)} A 10 10 0 0 1 ${p(50, 50)} Z`;
};

/** The 8 rays of a sun around `(cx, cy)`, from radius `from` to radius `to`. */
const raysPath = (cx: number, cy: number, from: number, to: number): string =>
  Array.from({ length: 8 }, (_, k) => {
    const angle = (k * Math.PI) / 4;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const round = (n: number): number => Math.round(n * 10) / 10;
    return `M ${round(cx + from * cos)} ${round(cy + from * sin)} L ${round(cx + to * cos)} ${round(cy + to * sin)}`;
  }).join(' ');

const sun = (theme: Theme, cx: number, cy: number, r: number): SvgElement[] => [
  svg('path', { d: raysPath(cx, cy, r + 4, r + 10), fill: 'none', stroke: theme.colors.negative, strokeWidth: 3 }),
  svg('circle', { cx, cy, r, fill: theme.colors.warning, stroke: theme.colors.negative, strokeWidth: 2.5 }),
];

/** A crescent moon in a circle of radius `r` around `(cx, cy)`, open to the right. */
const moon = (theme: Theme, cx: number, cy: number, r: number): SvgElement[] => [
  svg('path', {
    d: `M ${cx + r * 0.3} ${cy - r} A ${r} ${r} 0 1 0 ${cx + r * 0.3} ${cy + r} A ${r * 1.3} ${r * 1.3} 0 0 1 ${cx + r * 0.3} ${cy - r} Z`,
    fill: theme.colors.warning,
    stroke: theme.colors.accent,
    strokeWidth: 2.5,
  }),
];

/** The sun by day, the moon by night. */
const sky = (theme: Theme, isDay: boolean, cx: number, cy: number, r: number): SvgElement[] =>
  isDay ? sun(theme, cx, cy, r) : moon(theme, cx, cy, r + 2);

const cloud = (theme: Theme, dx: number, dy: number): SvgElement =>
  svg('path', { d: cloudPath(dx, dy), fill: theme.colors.bg, stroke: theme.colors.accent, strokeWidth: 3 });

/** A dark cloud: the storm cloud and the cloud behind in "cloudy". */
const darkCloud = (theme: Theme, dx: number, dy: number): SvgElement =>
  svg('path', { d: cloudPath(dx, dy), fill: theme.colors.muted, stroke: theme.colors.fg, strokeWidth: 3 });

/** Slanted lines under a raised cloud. */
const rain = (theme: Theme): SvgElement =>
  svg('path', { d: 'M 22 48 L 18 58 M 34 48 L 30 58 M 46 48 L 42 58', fill: 'none', stroke: theme.colors.accent, strokeWidth: 3.5 });

/** Small dots under a raised cloud. */
const drizzle = (theme: Theme): SvgElement[] =>
  ([[22, 50], [34, 54], [46, 50], [28, 59], [40, 59]] as const).map(([cx, cy]) => svg('circle', { cx, cy, r: 2.5, fill: theme.colors.accent }));

/** Snowflakes as small open circles under a raised cloud. */
const snow = (theme: Theme): SvgElement[] =>
  ([[20, 50], [34, 52], [48, 50], [27, 59], [41, 59]] as const).map(([cx, cy]) =>
    svg('circle', { cx, cy, r: 3, fill: theme.colors.bg, stroke: theme.colors.accent, strokeWidth: 2 }),
  );

const bolt = (theme: Theme): SvgElement =>
  svg('path', { d: 'M 34 42 L 25 55 L 31 55 L 27 64 L 41 49 L 34 49 L 38 42 Z', fill: theme.colors.warning, stroke: theme.colors.negative, strokeWidth: 1.5 });

/** The shapes of each condition, in the order of drawing (the last is in front). */
const shapesOf = (condition: Condition, isDay: boolean, theme: Theme): SvgElement[] => {
  switch (condition) {
    case 'clear':
      return sky(theme, isDay, 32, 32, 13);
    case 'partly-cloudy':
      return [...sky(theme, isDay, 22, 22, 9), cloud(theme, 2, 8)];
    case 'cloudy':
      return [darkCloud(theme, 3, -8), cloud(theme, -3, 6)];
    case 'fog':
      return [
        svg('path', { d: 'M 10 22 L 54 22 M 14 42 L 58 42', fill: 'none', stroke: theme.colors.muted, strokeWidth: 4 }),
        svg('path', { d: 'M 6 32 L 50 32 M 8 52 L 48 52', fill: 'none', stroke: theme.colors.accent, strokeWidth: 4 }),
      ];
    case 'drizzle':
      return [cloud(theme, 0, -8), ...drizzle(theme)];
    case 'rain':
      return [cloud(theme, 0, -8), rain(theme)];
    case 'showers':
      return [...sky(theme, isDay, 18, 14, 8), cloud(theme, 2, -6), rain(theme)];
    case 'snow':
      return [cloud(theme, 0, -8), ...snow(theme)];
    case 'thunderstorm':
      return [darkCloud(theme, 0, -10), bolt(theme)];
  }
};

/** The icon of a condition, `size` × `size` pixels. */
export const conditionIcon = (condition: Condition, isDay: boolean, size: number, theme: Theme): SvgElement =>
  svg('svg', { width: size, height: size, viewBox: '0 0 64 64' }, ...shapesOf(condition, isDay, theme));
