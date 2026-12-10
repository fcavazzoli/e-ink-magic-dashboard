import type { z } from 'zod';
import type { Capability } from '@magicdashboard/capabilities';
import type { Ctx, ImageRef, SlotState, Theme } from '@magicdashboard/types';
import type { JsxElement } from './element.js';

// The widget contract (ADR-0011, decision 3). A widget is a pure function of its props.

export type AnyCapability = Capability<z.ZodObject, z.ZodType>;

/**
 * A data slot of a widget. The literal types of `many` and `optional` decide what `render`
 * receives: a `SlotState` or a list, and all the states or only `ok` and `stale`.
 */
export type Slot<C extends AnyCapability, Many extends boolean, Optional extends boolean> = {
  readonly capability: C;
  readonly many: Many;
  readonly optional: Optional;
  readonly max?: number;
};
export type AnySlot = Slot<AnyCapability, boolean, boolean>;

/**
 * Declares a slot. Without options, the slot is required: `render` receives only `ok` or
 * `stale`. With `{ optional: true }`, `render` receives any state. With `{ many: true, max }`,
 * `render` receives a list of `SlotState` with at most `max` items.
 */
// No generic for `optional`: TypeScript would infer it from the contextual type of
// `defineWidget` (`boolean`) and lose the literal.
export function slot<C extends AnyCapability>(capability: C, opts?: { many?: false; optional?: false }): Slot<C, false, false>;
export function slot<C extends AnyCapability>(capability: C, opts: { many?: false; optional: true }): Slot<C, false, true>;
export function slot<C extends AnyCapability>(
  capability: C,
  opts: { many: true; max: number; optional?: false },
): Slot<C, true, false>;
export function slot<C extends AnyCapability>(capability: C, opts: { many: true; max: number; optional: true }): Slot<C, true, true>;
export function slot(capability: AnyCapability, opts: { many?: boolean; max?: number; optional?: boolean } = {}): AnySlot {
  if (opts.many === true && (opts.max === undefined || !Number.isInteger(opts.max) || opts.max < 1)) {
    throw new RangeError(`slot(${capability.id}): a many slot needs an integer max of 1 or more`);
  }
  return {
    capability,
    many: opts.many ?? false,
    optional: opts.optional ?? false,
    ...(opts.many === true && opts.max !== undefined ? { max: opts.max } : {}),
  };
}

type DataOf<C extends AnyCapability> = z.output<C['data']>;

/** The states of a required slot that reach `render`: the SDK draws the other states. */
export type ReadySlotState<T> = Extract<SlotState<T>, { status: 'ok' | 'stale' }>;

/** What `render` receives for one slot. */
export type SlotValue<S> =
  S extends Slot<infer C, infer Many, infer Optional>
    ? boolean extends Many
      ? SlotState<DataOf<C>> | SlotState<DataOf<C>>[]
      : [Many] extends [true]
        ? SlotState<DataOf<C>>[]
        : [Optional] extends [false]
          ? ReadySlotState<DataOf<C>>
          : SlotState<DataOf<C>>
    : never;

/** What `renderWidget` receives for one slot: any state (the SDK filters it). */
export type SlotInput<S> =
  S extends Slot<infer C, infer Many, boolean>
    ? boolean extends Many
      ? SlotState<DataOf<C>> | SlotState<DataOf<C>>[]
      : [Many] extends [true]
        ? SlotState<DataOf<C>>[]
        : SlotState<DataOf<C>>
    : never;

/**
 * Resolved images. They return an opaque `src`: a data URI on the server (preloaded, Satori
 * is synchronous), a `blob:` or same-origin URL in the editor.
 */
export type Assets = { resolve(ref: ImageRef): string | null; local(file: string): string };

export type Size = { w: number; h: number };

type Slots = Record<string, AnySlot>;

/**
 * The redraw rule of a widget on the panel (ADR-0031 [PROPOSED]). The coordinator compares the
 * data that the panel shows now with the new data:
 * - a change of the state of a slot item (for example `ok` to `stale`) is always drawn;
 * - `holdMs`: after the tile changed on the panel, it keeps its pixels for at least this time;
 * - `significant`: for one item of a slot (one row of a `many` slot), `true` when `next` must
 *   replace `shown`. Default: the two values are different. An item that is not significant
 *   keeps the value that the panel shows, so a small change never moves the pixels.
 * A forced refresh (manual or maintenance) and a change of the instance draw all the new data.
 */
export type RedrawRule = {
  readonly holdMs?: number;
  readonly significant?: (slot: string, shown: unknown, next: unknown) => boolean;
};

/**
 * A `significant` rule for numbers: `true` when the number moved by `ratio` (0.01 = 1 %) or more
 * of the shown number. A number that `read` cannot find in one of the values counts as a change.
 */
export const movedBy =
  (ratio: number, read: (value: unknown) => number | undefined) =>
  (_slot: string, shown: unknown, next: unknown): boolean => {
    const a = read(shown);
    const b = read(next);
    if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return true;
    if (a === 0) return b !== 0;
    return Math.abs(b - a) >= Math.abs(a) * ratio;
  };

/** The props of `render`. */
export type RenderProps<S extends Slots, Cfg extends z.ZodObject> = {
  data: { [K in keyof S]: SlotValue<S[K]> };
  config: z.output<Cfg>;
  size: Size;
  theme: Theme;
  assets: Assets;
  ctx: Ctx;
};

/** The props of `renderWidget`: as `RenderProps`, but each slot can be in any state. */
export type WidgetInput<S extends Slots, Cfg extends z.ZodObject> = Omit<RenderProps<S, Cfg>, 'data'> & {
  data: { [K in keyof S]: SlotInput<S[K]> };
};

export type WidgetDefinition<S extends Slots, Cfg extends z.ZodObject> = {
  id: string;
  version: number;
  name: { es: string; en: string };
  data: S;
  config: Cfg;
  size: { min: Size; default: Size; max: Size };
  freshness: { maxAgeMs: number };
  /**
   * When the panel draws new data in this tile (ADR-0031 [PROPOSED]). Optional: without it, the
   * tile shows each change of its data at the next refresh. It does not change what the editor
   * shows, and it does not change how often the data is requested.
   */
  redraw?: RedrawRule;
  migrations?: Record<number, (old: { config: unknown; bindings: unknown }) => { config: unknown; bindings: unknown }>;
  // Method syntax: a widget with specific slots is assignable to `AnyWidget` (the registry).
  render(props: RenderProps<S, Cfg>): JsxElement;
};

/** Factory of a widget: returns the definition with its types (ADR-0011). */
export const defineWidget = <S extends Slots, Cfg extends z.ZodObject>(w: WidgetDefinition<S, Cfg>): WidgetDefinition<S, Cfg> => w;

/** A widget of the registry, with its slot types erased. */
export type AnyWidget = WidgetDefinition<Slots, z.ZodObject>;

/** Registry that is injected into core (validation) and into the renderer. */
export type WidgetRegistry = { get(widgetType: string): AnyWidget | undefined; list(): readonly AnyWidget[] };
