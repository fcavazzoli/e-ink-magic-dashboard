import { dashboardSchema, type CapabilityId, type DashboardId, type ProviderId, type SnapshotKey } from '@magicdashboard/types';
import { z } from 'zod';

// The shapes of the store files (validated on read, the edge of the store). The dashboards
// use `dashboardSchema` of `@magicdashboard/types`; the migration runner reads them.

const id = <T>() => z.string().min(1).max(256) as unknown as z.ZodType<T, string>;
const isoDateTime = z.iso.datetime({ offset: true });
/** The id schema of `dashboardSchema`: the store files and the dashboards have the same limit. */
const dashboardId: z.ZodType<DashboardId, string> = dashboardSchema.shape.id;

/** `true` when `Intl` accepts the value (a misspelled tag or zone would throw only at render time). */
const accepted = (check: (value: string) => unknown) => (value: string) => {
  try {
    check(value);
    return true;
  } catch {
    return false;
  }
};

/** `meta.json`: the format version of the store files (in place of `PRAGMA user_version`). */
export const metaFileSchema = z.object({ formatVersion: z.number().int().positive() });
export type MetaFile = z.infer<typeof metaFileSchema>;

/** `dashboards.json`: the dashboards are validated one by one after their migrations. */
export const dashboardsFileSchema = z.object({ dashboards: z.array(z.unknown()) });

export const deviceSettingsFileSchema = z.object({
  activeDashboardId: dashboardId.nullable(),
  dashboardOrder: z.array(dashboardId),
  locale: z.string().min(1).refine(accepted((value) => Intl.getCanonicalLocales(value)), { message: 'Must be a valid BCP 47 language tag' }),
  timeZone: z.string().min(1).refine(accepted((value) => new Intl.DateTimeFormat('en', { timeZone: value })), { message: 'Must be a valid IANA time zone' }),
});

export const lastRefreshFileSchema = z.object({
  bootId: z.string().min(1),
  endMono: z.number().nonnegative().refine(Number.isFinite, { message: 'Must be a finite number' }),
});

const slotErrorSchema = z.object({
  code: z.enum(['auth', 'rate_limited', 'timeout', 'network', 'schema', 'upstream', 'not_supported', 'no_recent_data', 'unknown']),
  message: z.string(),
});

/** A snapshot on disk: the `Snapshot` of architecture §5 without `seq` (it stays in memory). */
export const storedSnapshotSchema = z.object({
  // No maximum: a key is the canonical JSON of the binding and its query (capabilities), so its
  // length depends on the query. A limit here would reject a file that `save()` wrote.
  key: z.string().min(1) as unknown as z.ZodType<SnapshotKey, string>,
  providerId: id<ProviderId>(),
  capabilityId: id<CapabilityId>(),
  value: z
    .object({
      data: z.unknown(),
      dataHash: z.string().min(1),
      observedAt: isoDateTime,
      fetchedAt: isoDateTime,
    })
    .nullable(),
  lastAttemptAt: isoDateTime.nullable(),
  lastError: slotErrorSchema.nullable(),
});

export const snapshotsFileSchema = z.object({
  snapshots: z.array(storedSnapshotSchema).superRefine((snapshots, ctx) => {
    const seen = new Set<string>();
    snapshots.forEach((snapshot, index) => {
      if (seen.has(snapshot.key)) ctx.addIssue({ code: 'custom', message: 'Repeated key', path: [index, 'key'], input: snapshot.key });
      seen.add(snapshot.key);
    });
  }),
});

/**
 * `quota-counters.json` (card 2.7): the monthly quota counter of each `(provider, connection)`
 * with a `perMonth` quota. `group` is the JSON text `[providerId, connectionId | null]`; `month`
 * is the UTC month of the count (`YYYY-MM`) [PROPOSED, ADR-0018].
 */
export const quotaCountersFileSchema = z.object({
  counters: z
    .array(
      z.object({
        group: z.string().min(1),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        used: z.number().int().nonnegative(),
      }),
    )
    .superRefine((counters, ctx) => {
      const seen = new Set<string>();
      counters.forEach((counter, index) => {
        if (seen.has(counter.group)) ctx.addIssue({ code: 'custom', message: 'Repeated group', path: [index, 'group'], input: counter.group });
        seen.add(counter.group);
      });
    }),
});

/** A short text of the first problems of a Zod error, with the path of each one. */
export const describeIssues = (error: z.ZodError): string =>
  error.issues
    .slice(0, 5)
    .map((issue) => `${issue.path.length === 0 ? '(root)' : issue.path.join('.')}: ${issue.message}`)
    .join('; ');
