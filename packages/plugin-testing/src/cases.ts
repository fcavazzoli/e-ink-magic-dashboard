import type { AnySlot, AnyWidget, Size } from '@magicdashboard/sdk/widget';
import type { Ctx, SlotState } from '@magicdashboard/types';
import { ctxAt, examplesOf, okSlot, sizesOf, staleSlot, type WidgetCase } from './widget.js';

// The cases of the widget kit (card 1.35) [PROPOSED, ADR-0018]: the `full` and `minimal`
// examples of the capability of each slot, and the states `loading`, `stale`, `error` and
// `unbound`. The kit checks all of them; the golden images use one size and one locale.

/** The example or the state of the data of all the slots of a case. */
export const caseKinds = ['full', 'minimal', 'loading', 'stale', 'error', 'unbound'] as const;
export type CaseKind = (typeof caseKinds)[number];

/** The `observedAt` of the stale data of the kit: 2 h 30 min before `kitNow`. */
export const kitStaleObservedAt = '2026-12-04T09:30:00Z';

/** The locales of the kit checks: one Spanish and one English locale (the two languages of the SDK texts). */
export const kitLocales = ['en-US', 'es-AR'] as const;

/** The locale of the golden images: one fixed locale, so the texts do not depend on more than one ICU format. */
export const goldenLocale = 'en-US';

/** The value of one slot in one case. */
const slotValue = (slot: AnySlot, kind: CaseKind): SlotState<unknown> | SlotState<unknown>[] | undefined => {
  let state: SlotState<unknown>;
  switch (kind) {
    case 'full':
    case 'minimal':
      state = okSlot(examplesOf(slot.capability)[kind]);
      break;
    case 'stale':
      state = staleSlot(examplesOf(slot.capability).full, kitStaleObservedAt);
      break;
    case 'loading':
      state = { status: 'loading' };
      break;
    case 'error':
      state = { status: 'error', error: { code: 'upstream', message: 'The service had an error.' } };
      break;
    case 'unbound':
      // A slot without an entry has no binding (`renderWidget`).
      return undefined;
  }
  return slot.many ? [state] : state;
};

/** The data of all the slots of a widget for one kind of case. */
export const dataOf = (widget: AnyWidget, kind: CaseKind): WidgetCase['data'] => {
  const data: Record<string, SlotState<unknown> | SlotState<unknown>[]> = {};
  for (const [name, slot] of Object.entries(widget.data)) {
    const value = slotValue(slot, kind);
    if (value !== undefined) data[name] = value;
  }
  return data;
};

/** One named case of the kit. */
export type NamedCase = WidgetCase & { readonly name: string; readonly kind: CaseKind; readonly ctx: Ctx; readonly size: Size };

/**
 * The cases that the kit checks: the `full` and `minimal` examples at the minimum, default and
 * maximum sizes, and the four states at the default size, each one in each locale of
 * `kitLocales`. The name is `<kind>@<size name>/<locale>`. Each case has `config` (default: `{}`,
 * so the schema adds its defaults); a widget whose config has a required field gives one.
 */
export const checkCases = (widget: AnyWidget, config: unknown = {}): NamedCase[] => {
  const sizes = sizesOf(widget);
  const cases: NamedCase[] = [];
  for (const locale of kitLocales) {
    const ctx = ctxAt({ locale });
    for (const kind of caseKinds) {
      const caseSizes = kind === 'full' || kind === 'minimal' ? sizes : sizes.filter(([name]) => name === 'default');
      for (const [sizeName, size] of caseSizes) cases.push({ name: `${kind}@${sizeName}/${locale}`, kind, data: dataOf(widget, kind), config, size, ctx });
    }
  }
  return cases;
};

/**
 * The cases of the golden images: each kind of case at the default size, in `goldenLocale`, at
 * `kitNow`, with `config` (default: `{}`). The name is the kind (the file is `__golden__/<kind>.png`).
 */
export const goldenCases = (widget: AnyWidget, config: unknown = {}): NamedCase[] =>
  caseKinds.map((kind) => ({ name: kind, kind, data: dataOf(widget, kind), config, size: widget.size.default, ctx: ctxAt({ locale: goldenLocale }) }));
