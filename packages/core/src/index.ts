// @magicdashboard/core: the dashboard rules that need the widget registry and the provider
// catalog (card 1.12), the step snapshots → `slots` of the renderer, and the command dispatcher
// (card 1.23; its handlers are in the server), and the pure `transition` of the refresh coordinator
// (card 1.22a, ADR-0005; its executor is in the server, card 1.22b). The registry, the catalog
// and the handlers are injected.
export { availabilityOf, readInstance } from './dashboard/read.js';
export type { InstanceView, NotAvailableReason, ProviderCatalog, UsableBinding, UsableSlot } from './dashboard/read.js';
export { resolveSlots } from './dashboard/resolve.js';
export type { ResolvedInstanceSlots, ResolvedSlots, ResolveOptions } from './dashboard/resolve.js';
export { validateDashboardWrite } from './dashboard/write.js';
export type { DashboardIssue, DashboardIssueCode, WriteValidation } from './dashboard/write.js';
export { createCommandDispatcher } from './commands/dispatcher.js';
export type {
  CommandDispatcher,
  CommandDispatcherOptions,
  CommandHandler,
  CommandHandlers,
  CommandOf,
  CommandResult,
  CommandType,
  HandlerError,
  HandlerResult,
} from './commands/dispatcher.js';
export { decideRedraw } from './coordinator/redraw.js';
export type { RedrawDecision, ShownTile } from './coordinator/redraw.js';
export {
  createCoordinatorContext,
  DEFAULT_BACKOFF_MS,
  DEFAULT_COALESCE_MS,
  initialCoordinatorState,
  transition,
} from './coordinator/transition.js';
export type {
  CoordinatorContext,
  CoordinatorEffect,
  CoordinatorInput,
  CoordinatorOptions,
  CoordinatorState,
  Pending,
  RefreshReason,
  TimerPurpose,
  Transition,
  TransitionResult,
} from './coordinator/transition.js';
