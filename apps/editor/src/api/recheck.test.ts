import { describe, expect, it } from 'vitest';

import { FIRST_RECHECK_MS, MAX_RECHECK_MS, createRecheck, isTransient } from './recheck';
import { fakeTimers } from './fake-timers.test-helper';

describe('the request again while the editor waits for the server', () => {
  it('requests after 5 s, then after a wait that doubles up to 60 s, while the editor waits', () => {
    const timers = fakeTimers();
    let requests = 0;
    const recheck = createRecheck({ timers, request: () => (requests += 1) });
    const times: number[] = [];
    let now = 0;
    recheck.update(true);
    for (let step = 0; step < 6; step += 1) {
      const before = requests;
      let waited = 0;
      while (requests === before) {
        timers.advance(1000);
        waited += 1000;
      }
      now += waited;
      times.push(waited);
      // Each new answer still loading.
      recheck.update(true);
    }
    expect(times).toEqual([FIRST_RECHECK_MS, 10_000, 20_000, 40_000, MAX_RECHECK_MS, MAX_RECHECK_MS]);
    expect(now).toBe(195_000);
  });

  it('stops when the state comes, and starts again from 5 s', () => {
    const timers = fakeTimers();
    let requests = 0;
    const recheck = createRecheck({ timers, request: () => (requests += 1) });
    recheck.update(true);
    timers.advance(FIRST_RECHECK_MS);
    recheck.update(false);
    expect(timers.pending()).toBe(0);
    recheck.update(true);
    timers.advance(FIRST_RECHECK_MS);
    expect(requests).toBe(2);
    recheck.update(true);
    recheck.stop();
    timers.advance(MAX_RECHECK_MS);
    expect(requests).toBe(2);
  });
});

describe('the errors after which the editor requests the data again', () => {
  it.each([
    [0, true],
    [429, true],
    [500, true],
    [503, true],
    [400, false],
    [403, false],
    [404, false],
  ])('status %i: requested again is %s', (status, expected) => {
    expect(isTransient({ status })).toBe(expected);
  });
});
