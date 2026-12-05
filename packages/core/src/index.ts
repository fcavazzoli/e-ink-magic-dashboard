// @magicdashboard/core: the dashboard rules that need the widget registry and the provider
// catalog (card 1.12), and the step snapshots → `slots` of the renderer. Later cards add the
// command dispatcher and the coordinator. The registry and the catalog are injected.
export { availabilityOf, readInstance } from './dashboard/read.js';
export type { InstanceView, NotAvailableReason, ProviderCatalog, UsableBinding, UsableSlot } from './dashboard/read.js';
export { resolveSlots } from './dashboard/resolve.js';
export type { ResolvedInstanceSlots, ResolvedSlots, ResolveOptions } from './dashboard/resolve.js';
export { validateDashboardWrite } from './dashboard/write.js';
export type { DashboardIssue, DashboardIssueCode, WriteValidation } from './dashboard/write.js';
