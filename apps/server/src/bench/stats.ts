// Helpers of the benchmark of card 1.40: the time that the processes share, percentiles, the
// samples of the API during a render, and the readers of the Linux files `/proc/meminfo` and
// `/proc/<pid>/status`.

/** The value at the percentile `p` (0..100) of `values`, nearest rank; `null` for no value. */
export const percentile = (values: readonly number[], p: number): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] as number;
};

export type Summary = { readonly count: number; readonly p50: number | null; readonly p95: number | null; readonly max: number | null };

/** p50, p95 and the maximum of `values`. */
export const summarize = (values: readonly number[]): Summary => ({
  count: values.length,
  p50: percentile(values, 50),
  p95: percentile(values, 95),
  max: values.length === 0 ? null : Math.max(...values),
});

/**
 * The time in milliseconds that two processes of this host can compare: the monotonic clock of the
 * system (`process.hrtime`: `CLOCK_MONOTONIC` on Linux), the same in each process. Not
 * `performance.timeOrigin`: each process takes it from the wall clock when it starts, and the Pi has
 * no hardware clock, so a step of the wall clock (timesyncd after the boot) between the start of two
 * processes puts their times out of alignment. Not `clock.monotonicNow()` of the server: it starts
 * at 0 in each process.
 */
export const sharedNow = (): number => Number(process.hrtime.bigint()) / 1e6;

/** A time interval in milliseconds (`sharedNow()` of any process of this host). */
export type Interval = { readonly start: number; readonly end: number };

/** One request of the API poller: its interval, and its status (`null` for a failure or a timeout). */
export type Sample = Interval & { readonly status: number | null };

/** `true` when the two intervals have a common part. */
export const overlaps = (a: Interval, b: Interval): boolean => a.start < b.end && b.start < a.end;

/**
 * The API latency during the renders and outside them. A request is "during a render" when its
 * interval overlaps one render interval: a request that waits for a blocked event loop overlaps it.
 * A failed request counts as a failure, and its time is not in the latencies.
 */
export const latencyDuring = (samples: readonly Sample[], renders: readonly Interval[]) => {
  const during = samples.filter((sample) => renders.some((render) => overlaps(sample, render)));
  const outside = samples.filter((sample) => !during.includes(sample));
  const latencies = (list: readonly Sample[]) => list.filter((sample) => sample.status === 200).map((sample) => sample.end - sample.start);
  return {
    duringRender: { ...summarize(latencies(during)), failures: during.filter((sample) => sample.status !== 200).length },
    outsideRender: { ...summarize(latencies(outside)), failures: outside.filter((sample) => sample.status !== 200).length },
  };
};

/** The `kB` fields of `/proc/meminfo` or `/proc/<pid>/status`, in bytes. Other lines are ignored. */
export const parseKbFields = (text: string): Map<string, number> => {
  const fields = new Map<string, number>();
  for (const line of text.split('\n')) {
    const match = /^(\w+):\s+(\d+) kB$/.exec(line.trim());
    if (match !== null) fields.set(match[1] as string, Number(match[2]) * 1024);
  }
  return fields;
};

/** The swap in use of the system (`SwapTotal - SwapFree`) in bytes, or `null` when the fields are missing. */
export const swapUsedOf = (meminfo: string): { total: number; used: number } | null => {
  const fields = parseKbFields(meminfo);
  const total = fields.get('SwapTotal');
  const free = fields.get('SwapFree');
  return total === undefined || free === undefined ? null : { total, used: total - free };
};
