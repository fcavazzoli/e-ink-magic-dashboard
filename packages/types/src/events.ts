import type { CommandSource, RedactedCommand } from './commands.js';
import type { ConnectionId, DashboardId, SnapshotKey } from './ids.js';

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
  | { type: 'network.changed'; online: boolean }
  | { type: 'time.synced' };
