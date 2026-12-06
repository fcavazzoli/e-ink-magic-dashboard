// @magicdashboard/core: the dashboard rules that need the widget registry and the provider
// catalog (card 1.12), the step snapshots → `slots` of the renderer, and the command dispatcher
// (card 1.23; its handlers are in the server). A later card adds the coordinator. The registry,
// the catalog and the handlers are injected.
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
