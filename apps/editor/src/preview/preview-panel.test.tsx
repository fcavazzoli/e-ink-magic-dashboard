import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/api-client';
import type { PreviewProfile, PreviewState } from './preview-controller';
import { PreviewView } from './preview-panel';

const render = (state: PreviewState, options: { current?: string; profile?: PreviewProfile; invalidForm?: boolean } = {}) =>
  renderToStaticMarkup(
    <PreviewView
      state={state}
      current={options.current ?? '{}'}
      profile={options.profile ?? 'file'}
      invalidForm={options.invalidForm ?? false}
      onRequest={() => undefined}
      onProfileChange={() => undefined}
    />,
  );

const image = { url: 'blob:http://localhost/1', body: '{}', profile: 'file' as const };

describe('the server preview panel', () => {
  it('shows the PNG of the server from its blob: URL at 800×480', () => {
    const html = render({ image, request: { status: 'idle' } });
    expect(html).toContain('<img class="preview-image" src="blob:http://localhost/1" width="800" height="480" alt="Server preview of the dashboard"/>');
    expect(html).toContain('The preview shows the dashboard as it is now.');
  });

  it('marks an image of an earlier version of the document', () => {
    const html = render({ image, request: { status: 'idle' } }, { current: '{"name":"Changed"}' });
    expect(html).toContain('class="preview-image preview-outdated"');
    expect(html).toContain('The dashboard or the profile changed after this preview.');
  });

  it('offers the file and the HAT (E) profiles, and marks an image of the other profile as out of date', () => {
    const html = render({ image, request: { status: 'idle' } }, { profile: 'hat-e' });
    expect(html).toContain('<option value="file">File (RGB)</option>');
    expect(html).toMatch(/<option value="hat-e" selected="">HAT \(E\): the 6 colors of the panel<\/option>/);
    expect(html).toContain('class="preview-image preview-outdated"');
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

  it('shows the error of the server, for example a 400 of an unknown profile', () => {
    const error = new ApiError(400, 'unknown_profile', 'the profile must be one of: file, hat-e');
    const html = render({ image: null, request: { status: 'error', error, body: '{}', profile: 'file' } });
    expect(html).toContain('role="alert"');
    expect(html).toContain('the profile must be one of: file, hat-e');
    expect(html).toContain('<code>unknown_profile</code>');
  });

  it('does not show the error of a request after the user changed the document', () => {
    const error = new ApiError(400, 'invalid_dashboard', 'the dashboard is not valid');
    const html = render({ image: null, request: { status: 'error', error, body: '{"name":""}', profile: 'file' } }, { current: '{"name":"Fixed"}' });
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('the dashboard is not valid');
  });
});
