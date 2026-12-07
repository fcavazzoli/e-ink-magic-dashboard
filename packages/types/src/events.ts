import type { CommandSource, RedactedCommand } from './commands.js';
import type { ConnectionId, DashboardId, SnapshotKey } from './ids.js';

/**
 * The kind of a failure of the display adapter, for the metrics (card 2.14) [PROPOSED, ADR-0018,
 * row "Health and metrics"]: `busy` = the BUSY line did not change in time, `spi` = the bus,
 * the GPIO lines or the panel init and transfer failed, `other` = any other failure.
 */
export type DisplayFailureKind = 'busy' | 'spi' | 'other';

/** A failure of the display adapter: its kind and a fixed code of the adapter, never the text of an error (AGENTS.md rule 9). */
export type DisplayFailure = { kind: DisplayFailureKind; code: string };

// Domain events (server bus)
export type DomainEvent =
  | { type: 'snapshot.updated'; key: SnapshotKey } // the data hash changed, or it went from stale back to fresh
  | { type: 'snapshot.stale'; key: SnapshotKey }
  | { type: 'dashboard.changed'; id: DashboardId }
  | { type: 'dashboard.deleted'; id: DashboardId }
  | { type: 'dashboard.activated'; id: DashboardId }
  | { type: 'connection.changed'; id: ConnectionId; change: 'created' | 'updated' | 'deleted' }
  | { type: 'command.issued'; command: RedactedCommand; source: CommandSource }
  | { type: 'refresh.requested'; force: boolean } // the display.refresh handler publishes it
  | { type: 'refresh.scheduled'; at: string | null } // wall-clock ISO; null if the clock is not synced
  | { type: 'refresh.completed'; frameHash: string }
  | { type: 'refresh.failed'; reason: string }
  | { type: 'render.finished'; ok: boolean; durationMs: number } // the coordinator made a frame (monotonic duration)
  | { type: 'present.finished'; ok: boolean; durationMs: number; failure: DisplayFailure | null } // adapter.present() ended (monotonic duration)
  | { type: 'network.changed'; online: boolean }
  | { type: 'time.synced' };
