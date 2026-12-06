const timeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/**
 * The states of the coordinator that wait for a scheduled time: `WAITING` (the coalescing window or
 * the cooldown of the refresh policy) and `RECOVERING` (the backoff after a failure). Only these
 * states announce a time with `refresh.scheduled`; `nextRefreshAt` keeps that time until the
 * coordinator goes to `IDLE`, so in `PREPARING`, `PRESENTING` and `SLEEPING` it is already past.
 */
const SCHEDULED_STATES = new Set(['WAITING', 'RECOVERING']);
/** The states of a refresh in progress (render, present, sleep of the display). */
const REFRESHING_STATES = new Set(['PREPARING', 'PRESENTING', 'SLEEPING']);

/**
 * The next refresh of the display (`nextRefreshAt` of `GET /api/display/state`, card 1.25): the
 * wall-clock time of the device, in the locale and time zone of the browser. The `<time>` element
 * has the ISO time of the server, so the exact value stays readable. The time shows only while
 * the display waits for it (card 1.34). The text does not say why the display waits: the editor
 * cannot know if the coalescing window or the cooldown set the time. `null` while the display
 * waits: the device clock is not synced.
 */
export function NextRefresh({ state, nextRefreshAt }: { state: string; nextRefreshAt: string | null }) {
  if (REFRESHING_STATES.has(state)) return <>Now (the display refreshes)</>;
  if (!SCHEDULED_STATES.has(state)) return <>Not scheduled</>;
  if (nextRefreshAt === null) return <>Scheduled (the device clock is not synced)</>;
  return (
    <>
      <time dateTime={nextRefreshAt}>{timeFormat.format(new Date(nextRefreshAt))}</time>
      <span className="muted">{state === 'RECOVERING' ? ' · the display tries again at this time' : ' · the display waits until this time'}</span>
    </>
  );
}
