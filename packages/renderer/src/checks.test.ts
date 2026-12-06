import { describe, expect, it } from 'vitest';
import { ErrorTile, LoadingTile, StaleBadge, UnboundTile, renderWidget } from '@magicdashboard/sdk/widget';
import { findDisallowed, findMissingGlyphs, findOffThemeColors } from './checks.js';
import { expand } from './tree.js';
import { block, noAssets, synced, theme, unsynced } from './test-support.js';

const el = (type: unknown, props: Record<string, unknown> = {}) => ({ type, props, key: null });
const size = { w: 200, h: 80 };

describe('findMissingGlyphs', () => {
  it('reports each character outside the font subset, once, with the character', () => {
    const tree = el('div', { children: ['Price: 10 €', el('span', { children: ['€ 😀', 42] })] });
    expect(findMissingGlyphs(tree)).toEqual([
      { char: '€', codePoint: 0x20ac },
      { char: '😀', codePoint: 0x1f600 },
    ]);
  });

  it('accepts the Latin subset, the symbols of the widgets and line breaks', () => {
    expect(findMissingGlyphs(el('div', { children: 'Año ₿ 97.000 · 21° ▲▼ …\nÇüß' }))).toEqual([]);
  });

  it('reads the texts that function components return', () => {
    const Price = ({ value }: { value: string }) => el('span', { children: value });
    expect(findMissingGlyphs(el('div', { children: el(Price, { value: '¥ → €' }) }))).toEqual([
      { char: '→', codePoint: 0x2192 },
      { char: '€', codePoint: 0x20ac },
    ]);
  });

  it('finds no missing glyph in the standard tiles of the SDK, in Spanish and in English', () => {
    for (const ctx of [synced, { ...synced, locale: 'es-AR' }]) {
      const tiles = [
        UnboundTile({ size, theme, ctx }),
        LoadingTile({ size, theme, ctx }),
        ErrorTile({ size, theme, ctx, error: { code: 'auth', message: '' } }),
        StaleBadge({ state: { status: 'stale', value: 1, observedAt: '2026-12-03T10:00:00Z', lastError: { code: 'network', message: '' } }, theme, ctx }),
        renderWidget(block('b', 'accent'), { data: {}, config: {}, size, theme, assets: noAssets, ctx: { ...ctx, now: null } }),
      ];
      expect(findMissingGlyphs(tiles)).toEqual([]);
    }
  });
});

describe('findOffThemeColors', () => {
  it('reports each color outside the theme, with its value', () => {
    const tree = el('div', {
      style: { color: 'red', backgroundColor: '#FF0000', borderColor: 'rgb(1, 2, 3)', border: '1px solid #123456', boxShadow: '0 0 2px hsl(0, 0%, 50%)' },
      children: [el('svg', { children: el('path', { d: 'M0 0', fill: '#abc', stroke: 'rgba(17, 17, 17, 0.5)' }) }), el('svg', { children: el('rect', { width: 1, height: 1 }) })],
    });
    expect(findOffThemeColors(tree, theme).map(({ property, value }) => [property, value])).toEqual([
      ['color', 'red'],
      ['backgroundColor', '#FF0000'],
      ['borderColor', 'rgb(1, 2, 3)'],
      ['border', '#123456'],
      ['boxShadow', 'hsl(0, 0%, 50%)'],
      ['fill', '#abc'],
      ['stroke', 'rgba(17, 17, 17, 0.5)'],
      ['fill', '#000000 (SVG default)'],
    ]);
  });

  it('accepts the theme colors in any notation, and transparent, currentColor and none', () => {
    const tree = el('div', {
      style: { color: '#111', backgroundColor: '#FFFFFF', borderColor: 'rgb(26, 127, 55)', border: '2px solid #0969DA', outlineColor: 'transparent', textDecorationColor: 'currentColor', backgroundImage: 'linear-gradient(#ffffff, #6b6b6b)' },
      children: [
        el('path', { fill: 'none', stroke: 'white' }),
        el('svg', { fill: '#111111', children: el('g', { children: [el('rect', {}), el('text', { children: 'a' })] }) }),
        el('span', { style: { backgroundImage: 'url(data:image/png;base64,iVBORw0KGgoRED+blue/red)' } }),
      ],
    });
    expect(findOffThemeColors(tree, theme)).toEqual([]);
  });

  it('reports a color outside the theme in the WebkitTextStroke shorthand', () => {
    const tree = el('span', { style: { WebkitTextStroke: '2px red' }, children: 'a' });
    expect(findOffThemeColors(tree, theme).map(({ property, value }) => [property, value])).toEqual([['WebkitTextStroke', 'red']]);
    expect(findOffThemeColors(el('span', { style: { WebkitTextStroke: '2px #111' } }), theme)).toEqual([]);
  });

  it('accepts an rgba() theme color whose alpha rounds to the opaque byte, as 8-digit hex does', () => {
    const tree = el('div', { style: { color: 'rgba(17, 17, 17, 0.999)', backgroundColor: '#111111ff' } });
    expect(findOffThemeColors(tree, theme)).toEqual([]);
  });

  it('does not take the keys of the Object prototype as named colors', () => {
    const tree = el('div', { style: { color: 'constructor', border: '1px solid constructor', boxShadow: '0 0 1px toString' } });
    expect(findOffThemeColors(tree, theme).map(({ property, value }) => [property, value])).toEqual([['color', 'constructor']]);
  });

  it('finds no color outside the theme in the SDK tiles and the unsynced indicator', () => {
    const tree = renderWidget(block('b', 'accent'), { data: {}, config: {}, size, theme, assets: noAssets, ctx: unsynced });
    expect(findOffThemeColors([tree, LoadingTile({ size, theme, ctx: synced })], theme)).toEqual([]);
  });
});

describe('findDisallowed', () => {
  const data = 'data:image/png;base64,AAAA';

  it('accepts the allowed elements and attributes', () => {
    const tree = expand(
      el('div', {
        style: { display: 'flex', width: 10 },
        children: [
          el('img', { src: data, width: 10, height: 10 }),
          el('svg', { viewBox: '0 0 10 10', width: 10, height: 10, children: [el('g', { children: [el('path', { d: 'M0 0', fill: '#111111', stroke: '#111111', strokeWidth: 1 }), el('circle', { cx: 1, cy: 1, r: 1 }), el('rect', { x: 0, y: 0 }), el('line', {}), el('polyline', { points: '0,0 1,1' }), el('text', { children: 'a' })] })] }),
        ],
      }),
    );
    expect(findDisallowed(tree, new Set([data]))).toEqual([]);
  });

  it('reports elements, attributes and image sources outside the list', () => {
    const tree = expand(
      el('div', {
        dangerouslySetInnerHTML: { __html: '<b>x</b>' },
        children: [el('img', { src: 'https://example.com/x.png' }), el('img', { src: 'data:image/png;base64,BBBB' }), el('foreignObject'), el('span', { style: { background: "url('https://example.com/y.png')" } })],
      }),
    );
    expect(findDisallowed(tree, new Set([data]))).toEqual([
      { kind: 'attribute', element: 'div', attribute: 'dangerouslySetInnerHTML' },
      { kind: 'src', element: 'img', attribute: 'src', value: '"https://example.com/x.png"' },
      { kind: 'src', element: 'img', attribute: 'src', value: '"data:image/png;base64,BBBB"' },
      { kind: 'element', element: 'foreignObject' },
      { kind: 'src', element: 'span', attribute: 'style.background', value: '"url(\'https://example.com/y.png\')"' },
    ]);
  });

  it('reports a url() in a style in any case', () => {
    const tree = expand(el('span', { style: { backgroundImage: 'URL(https://example.com/y.png)' } }));
    expect(findDisallowed(tree, new Set([data]))).toEqual([{ kind: 'src', element: 'span', attribute: 'style.backgroundImage', value: '"URL(https://example.com/y.png)"' }]);
  });

  it('does not accept a src from assets that is not a data URI: Satori would download it', () => {
    const remote = 'https://example.com/x.png';
    expect(findDisallowed(expand(el('img', { src: remote })), new Set([remote]))).toHaveLength(1);
  });
});
