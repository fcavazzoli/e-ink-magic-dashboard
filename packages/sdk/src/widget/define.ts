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
