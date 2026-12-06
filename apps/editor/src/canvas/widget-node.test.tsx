import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { toReactNode } from './widget-node';

const html = (node: unknown, srcs: string[] = []) => renderToStaticMarkup(<>{toReactNode(node, new Set(srcs))}</>);

describe('a widget tree in the DOM', () => {
  it('draws the elements and the inline styles of the widget, with function components called', () => {
    const Label = ({ text }: { text: string }) => ({ type: 'span', props: { style: { color: '#111111' }, children: text }, key: null });
    const tree = { type: 'div', props: { style: { display: 'flex', fontSize: 18, lineHeight: 1.2 }, children: [{ type: Label, props: { text: 'BTC' }, key: null }, '97,250'] }, key: null };
    expect(html(tree)).toBe('<div style="display:flex;font-size:18px;line-height:1.2"><span style="color:#111111">BTC</span>97,250</div>');
  });

  it('leaves out an element and an attribute that are not in the allowlist of the renderer', () => {
    const tree = {
      type: 'div',
      props: { style: {}, onClick: 'alert(1)', className: 'x', children: [{ type: 'a', props: { href: 'https://example.com', children: 'link' }, key: null }, { type: 'script', props: { children: 'alert(1)' }, key: null }] },
      key: null,
    };
    expect(html(tree)).toBe('<div></div>');
  });

  it('draws an image only with a src that assets gave, and never a url() in a style', () => {
    const image = (src: string) => ({ type: 'img', props: { src, width: 16, height: 16, style: {} }, key: null });
    expect(html(image('https://example.com/a.png'))).toBe('');
    expect(html(image('/api/assets/abc'), ['/api/assets/abc'])).toContain('<img src="/api/assets/abc" width="16" height="16"/>');
    expect(html({ type: 'div', props: { style: { backgroundImage: 'url(https://example.com/a.png)', color: 'red' } }, key: null })).toBe('<div style="color:red"></div>');
    for (const backgroundImage of ['URL(/api/assets/other)', 'image-set("/api/assets/x" 1x)', '-webkit-Image-Set("/api/assets/x" 1x)', '\\75 rl(/api/assets/x)']) {
      expect(html({ type: 'div', props: { style: { backgroundImage, color: 'red' } }, key: null })).toBe('<div style="color:red"></div>');
    }
  });
});
