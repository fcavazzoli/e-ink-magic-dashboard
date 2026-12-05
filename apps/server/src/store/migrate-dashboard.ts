import type { WidgetRegistry } from '@magicdashboard/sdk/widget';
import { dashboardSchema, widgetInstanceSchema, type Dashboard, type WidgetInstance } from '@magicdashboard/types';

import { describeIssues } from './file-schemas.js';
import { StoreError } from './store-error.js';

/** The dashboard `schemaVersion` that this code writes (`dashboardSchema` of `@magicdashboard/types`). */
export const CURRENT_DASHBOARD_SCHEMA_VERSION = 1;

/**
 * Migrations of a dashboard document: the entry `n` changes a document of version `n - 1` into
 * version `n`. There are none yet: version 1 is the first one.
 */
export type DashboardMigrations = Readonly<Record<number, (old: Record<string, unknown>) => Record<string, unknown>>>;

export type DashboardMigrationOptions = {
  readonly file: string;
  readonly widgets: WidgetRegistry;
  readonly currentSchemaVersion: number;
  readonly migrations: DashboardMigrations;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const nameOf = (raw: Record<string, unknown>, index: number): string =>
  typeof raw.id === 'string' ? `dashboard "${raw.id}" (index ${index})` : `dashboard at index ${index}`;

/**
 * The widget migrations of one instance (ADR-0011): `migrations[n]` changes `{ config, bindings }`
 * of version `n - 1` into version `n`. An instance of an unknown widget, or of a version newer
 * than the code, stays unchanged (the read rules of ADR-0011 make it "not available"). A
 * missing step or a migration that throws stops start-up [PROPOSED, ADR-0018].
 */
const migrateInstance = (instance: WidgetInstance, where: string, options: DashboardMigrationOptions): WidgetInstance => {
  const widget = options.widgets.get(instance.widgetType);
  if (widget === undefined || instance.widgetVersion >= widget.version) return instance;
  const label = `${where}, widget instance "${instance.instanceId}" (${instance.widgetType})`;
  let state: { config: unknown; bindings: unknown } = { config: instance.config, bindings: instance.bindings };
  for (let version = instance.widgetVersion + 1; version <= widget.version; version++) {
    const step = widget.migrations?.[version];
    if (step === undefined) {
      throw new StoreError(options.file, `${label}: there is no migration of the widget to version ${version}`);
    }
    try {
      state = step(state);
    } catch (error) {
      throw new StoreError(options.file, `${label}: the migration of the widget to version ${version} failed`, { cause: error });
    }
  }
  const result = widgetInstanceSchema.safeParse({ ...instance, widgetVersion: widget.version, config: state.config, bindings: state.bindings });
  if (!result.success) {
    throw new StoreError(
      options.file,
      `${label}: the migration of the widget to version ${widget.version} gave an invalid instance: ${describeIssues(result.error)}`,
    );
  }
  return result.data;
};

/**
 * Reads one stored dashboard: first the document migrations (`schemaVersion`), then the
 * validation with `dashboardSchema`, then the widget migrations of each instance. Resolves the
 * dashboard and whether it changed. A `schemaVersion` newer than the code, a missing step or an
 * invalid document throws a `StoreError` that names the file and the dashboard.
 */
export const migrateDashboard = (raw: unknown, index: number, options: DashboardMigrationOptions): { dashboard: Dashboard; changed: boolean } => {
  if (!isRecord(raw)) throw new StoreError(options.file, `dashboard at index ${index}: not an object`);
  const where = nameOf(raw, index);
  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new StoreError(options.file, `${where}: schemaVersion is missing or not a positive integer`);
  }
  if (version > options.currentSchemaVersion) {
    throw new StoreError(
      options.file,
      `${where} has schemaVersion ${version}, but this code supports up to ${options.currentSchemaVersion}. Install a newer version of the server, or restore a backup.`,
    );
  }
  let document = raw;
  for (let next = version + 1; next <= options.currentSchemaVersion; next++) {
    const step = options.migrations[next];
    if (step === undefined) throw new StoreError(options.file, `${where}: there is no dashboard migration to schemaVersion ${next}`);
    try {
      document = { ...step(document), schemaVersion: next };
    } catch (error) {
      throw new StoreError(options.file, `${where}: the dashboard migration to schemaVersion ${next} failed`, { cause: error });
    }
  }
  const parsed = dashboardSchema.safeParse(document);
  if (!parsed.success) throw new StoreError(options.file, `${where} is not valid: ${describeIssues(parsed.error)}`);

  let changed = version !== options.currentSchemaVersion;
  const widgets = parsed.data.widgets.map((instance) => {
    const migrated = migrateInstance(instance, where, options);
    if (migrated !== instance) changed = true;
    return migrated;
  });
  return { dashboard: { ...parsed.data, widgets }, changed };
};
