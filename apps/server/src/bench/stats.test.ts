import { describe, expect, it } from 'vitest';

import { latencyDuring, parseKbFields, percentile, swapUsedOf } from './stats.js';

describe('percentile', () => {
  it('gives the nearest-rank value, and null for no value', () => {
    const values = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    expect(percentile(values, 50)).toBe(5);
    expect(percentile(values, 95)).toBe(10);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
  });
});

describe('latencyDuring', () => {
  it('puts a request that waits for a render into the render group, also when it starts before the render', () => {
    const renders = [{ start: 1000, end: 3000 }];
    const samples = [
      { start: 0, end: 10, status: 200 },
      // Sent before the render, answered after it: the event loop was blocked.
      { start: 990, end: 3005, status: 200 },
      { start: 1500, end: 1520, status: 200 },
      { start: 2000, end: 2100, status: null },
      { start: 4000, end: 4012, status: 200 },
    ];
    const result = latencyDuring(samples, renders);
    expect(result.duringRender).toEqual({ count: 2, p50: 20, p95: 2015, max: 2015, failures: 1 });
    expect(result.outsideRender).toEqual({ count: 2, p50: 10, p95: 12, max: 12, failures: 0 });
  });
});

describe('the /proc readers', () => {
  it('reads the swap in use from /proc/meminfo', () => {
    const meminfo = 'MemTotal:         948280 kB\nSwapCached:            0 kB\nSwapTotal:        102396 kB\nSwapFree:          92156 kB\n';
    expect(swapUsedOf(meminfo)).toEqual({ total: 102396 * 1024, used: 10240 * 1024 });
    expect(swapUsedOf('MemTotal: 1 kB')).toBeNull();
  });

  it('reads VmHWM and VmSwap of /proc/<pid>/status in bytes', () => {
    const status = 'Name:\tnode\nVmHWM:\t  123456 kB\nVmRSS:\t  100000 kB\nVmSwap:\t       0 kB\nThreads:\t7\n';
    const fields = parseKbFields(status);
    expect(fields.get('VmHWM')).toBe(123456 * 1024);
    expect(fields.get('VmSwap')).toBe(0);
    expect(fields.has('Threads')).toBe(false);
  });
});
