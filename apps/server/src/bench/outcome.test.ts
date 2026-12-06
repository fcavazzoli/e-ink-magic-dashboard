import { describe, expect, it } from 'vitest';

import { ChildFailure, directProblems, failureOf, findRender, serverProblems, serverRunError, type RenderReport } from './outcome.js';

const proc = { vmHwmBytes: 1, vmSwapMaxBytes: 0, systemSwapUsedBeforeBytes: 0, systemSwapUsedMaxBytes: 0 };
const render = (dashboardId: string, extra: Partial<RenderReport> = {}): RenderReport => ({ start: 0, end: 1, dashboardId, failed: false, tileErrors: 0, ...extra });

describe('serverRunError', () => {
  it('keeps the error of the driver (a timeout) when the driver stopped the child', () => {
    const stopped = new ChildFailure('child ended with code null and signal SIGTERM', null, 'SIGTERM', proc);
    const failure = failureOf(serverRunError(new Error('timeout: the start-up render'), false, stopped));
    expect(failure).toMatchObject({ failed: true, message: 'timeout: the start-up render', signal: null, stoppedChild: { signal: 'SIGTERM' }, proc });
  });

  it('keeps the API response of 4xx in the message', () => {
    const failure = failureOf(serverRunError(new Error('POST /api/dashboards gave 400: {"code":"invalid"}'), false, undefined));
    expect(failure.message).toBe('POST /api/dashboards gave 400: {"code":"invalid"}');
  });

  it('gives the failure of the child when the child ended on its own (SIGILL)', () => {
    const crash = new ChildFailure('child ended with code null and signal SIGILL', null, 'SIGILL', proc);
    const failure = failureOf(serverRunError(new Error('the server process ended before: the server listens'), true, crash));
    expect(failure).toMatchObject({ failed: true, signal: 'SIGILL', message: crash.message });
  });
});

describe('findRender', () => {
  it('takes the first render of the dashboard after the API call, not an extra render of the previous dashboard', () => {
    const renders = [render('bench'), render('bench'), render('welcome'), render('welcome')];
    expect(findRender(renders, 'welcome', 1)).toBe(2);
    // The change back: the renders before the call do not count, also of the same dashboard.
    expect(findRender(renders, 'bench', 4)).toBe(-1);
    expect(findRender([...renders, render('bench')], 'bench', 4)).toBe(4);
  });
});

describe('directProblems', () => {
  it('marks a direct run with error tiles as not valid, also in a warm frame', () => {
    expect(directProblems({ startup: { tileErrors: [] }, change: { tileErrors: [] }, warmTileErrors: [[], []] })).toEqual([]);
    expect(directProblems({ startup: { tileErrors: ['a', 'b'] }, change: { tileErrors: [] }, warmTileErrors: [[], ['a']] })).toEqual(['start-up frame: 2 error tile(s)', 'warm frame 2: 1 error tile(s)']);
  });
});

describe('serverProblems', () => {
  it('marks a server run with a failed render or error tiles as not valid', () => {
    expect(serverProblems([render('bench'), render('welcome')])).toEqual([]);
    expect(serverProblems([render('bench', { tileErrors: 5 }), render('welcome', { failed: true })])).toEqual(['render 1 (bench): 5 error tile(s)', 'render 2 (welcome) failed']);
  });
});
