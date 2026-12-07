import { useRecheck, useResource } from '../api/api-context';
import { ResourceStatus } from '../api/resource-status';
import { HEALTH_PATH } from '../api/resources';
import type { AreaStatus, DurationMetric, HealthResponse } from '../api/types';

const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** A duration in ms as the user reads it: `850 ms`, `12.4 s`, `3 min`, `1 h 2 min`. Each unit is chosen after the rounding. */
export const formatDuration = (ms: number): string => {
  const wholeMs = Math.round(ms);
  if (wholeMs < 1000) return `${String(wholeMs)} ms`;
  const tenthsOfSecond = Math.round(ms / 100);
  if (tenthsOfSecond < 600) return `${(tenthsOfSecond / 10).toFixed(1)} s`;
  const minutes = Math.floor(tenthsOfSecond / 600);
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60)} min`;
};

const AREA_LABELS = { server: 'Server', network: 'Network', providers: 'Providers', display: 'Display' } as const;

const STATUS_LABELS: Record<AreaStatus, string> = { ok: 'OK', degraded: 'Degraded', down: 'Down', starting: 'Starting', stopping: 'Stopping' };

function AreaDetail({ health, area }: { health: HealthResponse; area: keyof HealthResponse['areas'] }) {
  switch (area) {
    case 'server':
      return <>Up for {formatDuration(health.areas.server.uptimeMs)}</>;
    case 'network':
      return <>{health.areas.network.online ? 'Online' : 'Offline'}</>;
    case 'providers': {
      const { slots, ok, stale, error, loading } = health.areas.providers;
      return (
        <>
          {slots} slots: {ok} ok, {stale} stale, {error} error, {loading} loading
        </>
      );
    }
    case 'display': {
      const { state, lastRefresh } = health.areas.display;
      if (lastRefresh === null) return <>{state} · no refresh since the start</>;
      const result = lastRefresh.ok ? 'last refresh OK' : `last refresh failed (${lastRefresh.reason ?? 'unknown'})`;
      return (
        <>
          {state} · {result}, {formatDuration(lastRefresh.ageMs)} ago
        </>
      );
    }
  }
}

function DurationRow({ label, metric }: { label: string; metric: DurationMetric }) {
  const dash = '—';
  return (
    <tr>
      <th scope="row">{label}</th>
      <td>{metric.count}</td>
      <td>{metric.failures}</td>
      <td>{metric.lastMs === null ? dash : formatDuration(metric.lastMs)}</td>
      <td>{metric.meanMs === null ? dash : formatDuration(metric.meanMs)}</td>
      <td>{metric.maxMs === null ? dash : formatDuration(metric.maxMs)}</td>
    </tr>
  );
}

/**
 * The health per area, the metrics and the last update of each slot (card 2.14), with no state of
 * its own. The status of each area is text, not only a color. The times of the slots are the
 * wall-clock times of the device in the locale of the browser; the `<time>` element keeps the ISO.
 */
export function DeviceHealthView({ health }: { health: HealthResponse }) {
  const { metrics } = health;
  return (
    <section className="device-health" aria-labelledby="device-health-heading">
      <h2 id="device-health-heading">Health</h2>
      <table data-testid="health-areas">
        <caption>Status of each area</caption>
        <thead>
          <tr>
            <th scope="col">Area</th>
            <th scope="col">Status</th>
            <th scope="col">Detail</th>
          </tr>
        </thead>
        <tbody>
          {(Object.keys(AREA_LABELS) as (keyof typeof AREA_LABELS)[]).map((area) => (
            <tr key={area} data-testid={`health-${area}`}>
              <th scope="row">{AREA_LABELS[area]}</th>
              <td className={`health-status health-${health.areas[area].status}`}>{STATUS_LABELS[health.areas[area].status]}</td>
              <td>
                <AreaDetail health={health} area={area} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <table data-testid="health-metrics">
        <caption>Metrics since the start of the server</caption>
        <thead>
          <tr>
            <th scope="col">Operation</th>
            <th scope="col">Runs</th>
            <th scope="col">Failures</th>
            <th scope="col">Last</th>
            <th scope="col">Mean</th>
            <th scope="col">Max</th>
          </tr>
        </thead>
        <tbody>
          <DurationRow label="Render" metric={metrics.render} />
          <DurationRow label="Refresh" metric={metrics.refresh} />
        </tbody>
      </table>
      <dl className="facts" data-testid="health-display-failures">
        <dt>BUSY failures</dt>
        <dd>{metrics.displayFailures.busy}</dd>
        <dt>SPI and GPIO failures</dt>
        <dd>{metrics.displayFailures.spi}</dd>
        <dt>Other display failures</dt>
        <dd>{metrics.displayFailures.other}</dd>
        <dt>Sleep failures</dt>
        <dd>{metrics.displayFailures.sleep}</dd>
      </dl>

      {health.slots.length === 0 ? (
        <p className="muted">No data slots yet.</p>
      ) : (
        <table data-testid="health-slots">
          <caption>Last update of each data slot</caption>
          <thead>
            <tr>
              <th scope="col">Provider</th>
              <th scope="col">Capability</th>
              <th scope="col">Status</th>
              <th scope="col">Last update</th>
              <th scope="col">Error</th>
            </tr>
          </thead>
          <tbody>
            {health.slots.map((slot) => (
              <tr key={slot.key}>
                <td>{slot.providerId}</td>
                <td>{slot.capabilityId}</td>
                <td>{slot.status}</td>
                <td>{slot.lastUpdateAt === null ? 'Never' : <time dateTime={slot.lastUpdateAt}>{timeFormat.format(new Date(slot.lastUpdateAt))}</time>}</td>
                <td>{slot.errorCode === null ? '—' : <code>{slot.errorCode}</code>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/**
 * `GET /api/health` on the overview (card 2.14). The SSE stream says when it changed
 * (`resources.ts`); the uptime and the age of the last refresh change with no event, so the view
 * also requests it again after a wait that grows to one minute (`useRecheck`).
 */
export function DeviceHealth() {
  const health = useResource<HealthResponse>(HEALTH_PATH);
  useRecheck(HEALTH_PATH, health.status === 'ok', health.status === 'ok' ? health.data : null);
  if (health.status !== 'ok') return <ResourceStatus state={health} />;
  return <DeviceHealthView health={health.data} />;
}
