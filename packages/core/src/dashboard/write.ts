import { canonicalJson } from '@magicdashboard/capabilities';
import type { AnySlot, AnyWidget, WidgetRegistry } from '@magicdashboard/sdk/widget';
import { PASTEBOARD, type Binding, type Dashboard, type WidgetInstance, type WidgetInstanceId } from '@magicdashboard/types';

/** The code of one rejected field. */
export type DashboardIssueCode =
  | 'unknown-widget' // a new or changed instance of a widget that the code does not have
  | 'version-mismatch' // a new or changed instance whose `widgetVersion` is not the version of the code
  | 'size' // `layout.w`/`layout.h` outside `size.min`/`size.max`
  | 'canvas' // the box goes outside the pasteboard around the frame (ADR-0026)
  | 'binding-slot' // a binding of a slot that the widget does not have, or a slot with no entry
  | 'binding-shape' // a list in a simple slot, a single binding in a `many` slot, more than `max` items
  | 'config' // the `config` does not validate against the schema of the widget
  | 'query'; // a `query` does not validate against the query schema of the capability

/**
 * One rejected field. It names the widget (`instanceId`, `widgetType`) and the field (`path`
 * in the dashboard, as the paths of Zod). `message` is for a person; code reads `code`.
 */
export type DashboardIssue = {
  readonly code: DashboardIssueCode;
  readonly instanceId: WidgetInstanceId;
  readonly widgetType: string;
  readonly path: readonly (string | number)[];
  readonly message: string;
};

export type WriteValidation = { readonly ok: true } | { readonly ok: false; readonly issues: readonly DashboardIssue[] };

type Report = (code: DashboardIssueCode, path: readonly (string | number)[], message: string) => void;

// A box can be outside the frame of the panel, on the pasteboard around it [PROPOSED, ADR-0026]:
// the panel shows only the boxes that are fully inside the frame (`isOnPanel`).
const checkLayout = (instance: WidgetInstance, widget: AnyWidget, report: Report): void => {
  const { x, y, w, h } = instance.layout;
  const { min, max } = widget.size;
  if (w < min.w || w > max.w) report('size', ['layout', 'w'], `layout.w ${w} is outside size ${min.w}..${max.w}`);
  if (h < min.h || h > max.h) report('size', ['layout', 'h'], `layout.h ${h} is outside size ${min.h}..${max.h}`);
  if (x + w > PASTEBOARD.maxX) report('canvas', ['layout', 'x'], `the box (x ${x} + w ${w}) goes outside the pasteboard (x up to ${PASTEBOARD.maxX})`);
  if (y + h > PASTEBOARD.maxY) report('canvas', ['layout', 'y'], `the box (y ${y} + h ${h}) goes outside the pasteboard (y up to ${PASTEBOARD.maxY})`);
};

type SchemaIssue = { readonly path: readonly PropertyKey[]; readonly message: string; readonly code: string; readonly keys?: readonly string[] };

/**
 * The fields of one Zod issue, as paths. An unknown key (`unrecognized_keys`, with an empty
 * path) gives one entry for each key, so the editor can show the issue at that key.
 */
const fieldsOf = (issue: SchemaIssue): { path: (string | number)[]; message: string }[] => {
  const path = issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key));
  if (issue.code === 'unrecognized_keys' && issue.keys !== undefined) {
    return issue.keys.map((key) => ({ path: [...path, key], message: `unknown key "${key}"` }));
  }
  return [{ path, message: issue.message }];
};

// `.strict()`: an unknown key (a misspelled field) is rejected, not stored [PROPOSED, ADR-0018].
const checkQuery = (binding: Binding, slot: AnySlot, path: readonly (string | number)[], report: Report): void => {
  const parsed = slot.capability.query.strict().safeParse(binding.query);
  if (parsed.success) return;
  for (const field of parsed.error.issues.flatMap(fieldsOf)) {
    report('query', [...path, 'query', ...field.path], `query of ${slot.capability.id}: ${field.message}`);
  }
};

const checkBindings = (instance: WidgetInstance, widget: AnyWidget, report: Report): void => {
  for (const name of Object.keys(instance.bindings)) {
    if (!Object.hasOwn(widget.data, name)) report('binding-slot', ['bindings', name], `the widget has no slot "${name}"`);
  }
  for (const [name, slot] of Object.entries(widget.data)) {
    if (!Object.hasOwn(instance.bindings, name)) {
      report('binding-slot', ['bindings', name], `the slot "${name}" has no entry (null for unbound)`);
      continue;
    }
    const value = instance.bindings[name] ?? null;
    if (value === null) continue; // unbound
    if (slot.many) {
      if (!Array.isArray(value)) {
        report('binding-shape', ['bindings', name], `the slot "${name}" is a list slot: it needs a list of bindings`);
        continue;
      }
      if (slot.max !== undefined && value.length > slot.max) {
        report('binding-shape', ['bindings', name], `the slot "${name}" has ${value.length} bindings, more than max ${slot.max}`);
      }
      value.forEach((binding, index) => checkQuery(binding, slot, ['bindings', name, index], report));
    } else if (Array.isArray(value)) {
      report('binding-shape', ['bindings', name], `the slot "${name}" takes one binding, not a list`);
    } else {
      checkQuery(value, slot, ['bindings', name], report);
    }
  }
};

const checkConfig = (instance: WidgetInstance, widget: AnyWidget, report: Report): void => {
  const parsed = widget.config.strict().safeParse(instance.config);
  if (parsed.success) return;
  for (const field of parsed.error.issues.flatMap(fieldsOf)) {
    report('config', ['config', ...field.path], `config: ${field.message}`);
  }
};

/**
 * The write rules of a dashboard that need the widget registry (architecture §5, ADR-0011).
 * `next` is already parsed with `dashboardSchema` at the edge; `saved` is the stored version
 * (`null` for a new dashboard).
 *
 * - An instance that the code cannot validate (unknown `widgetType`, or a `widgetVersion`
 *   that is not the version of the code) is kept only if it is the same as the saved instance
 *   with the same `instanceId` (canonical JSON); a new or changed one is rejected
 *   [PROPOSED, ADR-0018].
 * - For the other instances: the size within `size.min`/`size.max`, the box within the
 *   canvas, one binding entry for each slot (`null` = unbound) and no other entry, a list
 *   only in a `many` slot and with at most `max` items, the `config` and each `query` valid
 *   against their schemas, with no unknown key at the top level.
 *
 * It does not check the providers: a binding whose provider does not provide the capability
 * is `unbound` on read (`readInstance`).
 */
export const validateDashboardWrite = (
  next: Dashboard,
  saved: Dashboard | null,
  deps: { readonly registry: WidgetRegistry },
): WriteValidation => {
  const issues: DashboardIssue[] = [];
  const savedById = new Map((saved?.widgets ?? []).map((instance) => [instance.instanceId, instance]));
  next.widgets.forEach((instance, index) => {
    const report: Report = (code, path, message) =>
      issues.push({
        code,
        instanceId: instance.instanceId,
        widgetType: instance.widgetType,
        path: ['widgets', index, ...path],
        message: `${instance.widgetType} (${instance.instanceId}): ${message}`,
      });
    const widget = deps.registry.get(instance.widgetType);
    if (widget === undefined || instance.widgetVersion !== widget.version) {
      const before = savedById.get(instance.instanceId);
      if (before !== undefined && canonicalJson(before) === canonicalJson(instance)) return;
      if (widget === undefined) report('unknown-widget', ['widgetType'], 'the widget is not available, and the instance is new or changed');
      else {
        report(
          'version-mismatch',
          ['widgetVersion'],
          `widgetVersion ${instance.widgetVersion} is not the version ${widget.version} of the code, and the instance is new or changed`,
        );
      }
      return;
    }
    checkLayout(instance, widget, report);
    checkBindings(instance, widget, report);
    checkConfig(instance, widget, report);
  });
  return issues.length === 0 ? { ok: true } : { ok: false, issues };
};
