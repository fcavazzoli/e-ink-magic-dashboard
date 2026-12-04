// Branded ids. A plain string becomes an id only through a schema (for example `dashboardSchema`).
export type Brand<T, B extends string> = T & { readonly __brand: B };
export type DashboardId = Brand<string, 'DashboardId'>;
export type WidgetInstanceId = Brand<string, 'WidgetInstanceId'>;
export type ConnectionId = Brand<string, 'ConnectionId'>;
export type ProviderId = Brand<string, 'ProviderId'>;
export type CapabilityId = Brand<string, 'CapabilityId'>;
export type SnapshotKey = Brand<string, 'SnapshotKey'>; // capabilities.snapshotKey() makes it
export type FontId = Brand<string, 'FontId'>;
