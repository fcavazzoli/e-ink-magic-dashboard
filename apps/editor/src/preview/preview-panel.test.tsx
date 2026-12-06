import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/api-client';
import type { PreviewState } from './preview-controller';
import { PreviewView } from './preview-panel';

const render = (state: PreviewState, options: { current?: string; invalidForm?: boolean } = {}) =>
  renderToStaticMarkup(<PreviewView state={state} current={options.current ?? '{}'} invalidForm={options.invalidForm ?? false} onRequest={() => undefined} />);

const image = { url: 'blob:http://localhost/1', body: '{}' };

describe('the server preview panel', () => {
  it('shows the PNG of the server from its blob: URL at 800×480', () => {
    const html = render({ image, request: { status: 'idle' } });
    expect(html).toContain('<img class="preview-image" src="blob:http://localhost/1" width="800" height="480" alt="Server preview of the dashboard"/>');
    expect(html).toContain('The preview shows the dashboard as it is now.');
  });

  it('marks an image of an earlier version of the document', () => {
    const html = render({ image, request: { status: 'idle' } }, { current: '{"name":"Changed"}' });
    expect(html).toContain('class="preview-image preview-outdated"');
    expect(html).toContain('The dashboard changed after this preview.');
  });

  it('says that a new preview loads while the last image stays on the screen', () => {
    const html = render({ image, request: { status: 'loading' } });
    expect(html).toContain('src="blob:http://localhost/1"');
    expect(html).toContain('The server draws a new preview. The image below is the last preview.');
    expect(html).not.toContain('as it is now');
  });

  it('disables the button while a request waits, and while a form value is invalid (with the reason)', () => {
    expect(render({ image: null, request: { status: 'loading' } })).toMatch(/<button type="button" disabled=""[^>]*>Rendering…<\/button>/);
    const blocked = render({ image: null, request: { status: 'idle' } }, { invalidForm: true });
    expect(blocked).toMatch(/<button type="button" disabled=""[^>]*>Preview on the server<\/button>/);
    expect(blocked).toContain('Correct the value in the form before you request a preview.');
  });

  it('shows the error of the server, for example the 422 of the deferred HAT (E) profile', () => {
    const error = new ApiError(422, 'profile_deferred', 'the HAT (E) work is deferred');
    const html = render({ image: null, request: { status: 'error', error, body: '{}' } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('the HAT (E) work is deferred');
    expect(html).toContain('<code>profile_deferred</code>');
  });

  it('does not show the error of a request after the user changed the document', () => {
    const error = new ApiError(400, 'invalid_dashboard', 'the dashboard is not valid');
    const html = render({ image: null, request: { status: 'error', error, body: '{"name":""}' } }, { current: '{"name":"Fixed"}' });
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('the dashboard is not valid');
  });
});
