import type { z } from 'zod';
import type { Binding, CapabilityId, SnapshotKey } from '@magicdashboard/types';

// A named data contract (ADR-0011, decision 3): the schema of the query, the schema of the
// data and the canonical examples. Widgets and providers share only this.
//
// `examples.query` (optional, card 1.29) [PROPOSED, ADR-0018]: an example query that validates
// against `query` with no unknown key. The editor binds a new slot to `mock:<capability>` with it,
// so the widget shows the example data before the user edits the query. A capability whose
// query accepts `{}` does not need it. An addition: an older capability stays valid.
//
// `examples.forQuery` (optional) [PROPOSED, ADR-0025]: the example for one query, for the fields
// of the data that only name what the query asks (for example the `symbol` of a quote). The mock
// providers and the editor canvas use it (`exampleFor`), so a watchlist of SOL, OP and AERO on
// example data shows SOL, OP and AERO, not three times BTC. A capability without it shows the
// same example for each query. It must not change a value that depends on a unit of the query:
// the example numbers stay as they are. An addition: an older capability stays valid.
//
// `examples.atTime` (optional) [PROPOSED, ADR-0027]: the example at the time `now`, for the
// fields of the data that are times in the future of the data (for example an hourly forecast).
// The examples have fixed times, so a widget that shows only the hours from now on shows nothing
// some days later. The mock providers and the editor canvas give their time (`exampleFor`); the
// example at the time of the example itself must be equal to the example. A capability without it
// shows the example as it is. An addition: an older capability stays valid.
export type CapabilityExamples<Q extends z.ZodObject, D extends z.ZodType> = {
  full: z.input<D>;
  minimal: z.input<D>;
  query?: z.input<Q>;
  forQuery?: (example: z.input<D>, query: z.output<Q>) => z.input<D>;
  atTime?: (example: z.input<D>, now: Date) => z.input<D>;
};

export type Capability<Q extends z.ZodObject, D extends z.ZodType> = {
  id: CapabilityId;
  query: Q;
  data: D;
  examples: CapabilityExamples<Q, D>;
};

export const defineCapability = <Q extends z.ZodObject, D extends z.ZodType>(c: {
  id: string;
  query: Q;
  data: D;
  examples: CapabilityExamples<Q, D>;
}): Capability<Q, D> => ({ ...c, id: c.id as CapabilityId });

// The `full` or `minimal` example of `cap` for `query` (`examples.forQuery`). A query that does
// not validate gets the example as it is: the mock and the canvas still show data. With `now`,
// the example is moved to that time (`examples.atTime`).
export const exampleFor = <Q extends z.ZodObject, D extends z.ZodType>(
  cap: Capability<Q, D>,
  variant: 'full' | 'minimal',
  query: unknown,
  now?: Date,
): z.input<D> => {
  const { forQuery, atTime } = cap.examples;
  const parsed = forQuery === undefined ? null : cap.query.safeParse(query ?? {});
  const example = forQuery !== undefined && parsed?.success === true ? forQuery(cap.examples[variant], parsed.data) : cap.examples[variant];
  return atTime === undefined || now === undefined ? example : atTime(example, now);
};

// A value that `JSON.stringify` leaves out of an object and writes as `null` in an array.
const isSkipped = (value: unknown): boolean =>
  value === undefined || typeof value === 'function' || typeof value === 'symbol';

const isPlainObject = (value: object): boolean => {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

// JSON with the keys of each object in sorted order. Otherwise the output is the output of
// `JSON.stringify` [PROPOSED, ADR-0018]: a property with the value `undefined`, a function or a
// symbol is left out, and in an array it becomes `null`; a value with `toJSON` (for example a
// `Date`) is written as the result of `toJSON`. A value that this function cannot write without
// loss throws a `TypeError`: a top-level `undefined`, function or symbol, a `BigInt`, and an
// object without `toJSON` whose prototype is not `Object.prototype` or `null` (for example a
// `Map`, a `Set` or a class instance), because `JSON.stringify` would write it as `{}` and
// different values would get the same key. `snapshotKey` uses it, and the `dataHash` of
// card 1.19 can use it.
export const canonicalJson = (value: unknown): string => {
  if (isSkipped(value)) throw new TypeError(`canonicalJson cannot write a top-level ${typeof value}`);
  if (typeof value === 'bigint') throw new TypeError('canonicalJson cannot write a BigInt');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const withToJson = value as { toJSON?: unknown };
  if (typeof withToJson.toJSON === 'function') return canonicalJson((withToJson.toJSON as () => unknown).call(value));
  if (Array.isArray(value)) return `[${value.map((item) => (isSkipped(item) ? 'null' : canonicalJson(item))).join(',')}]`;
  if (!isPlainObject(value)) {
    throw new TypeError(`canonicalJson cannot write an instance of ${value.constructor?.name ?? 'an unknown class'}`);
  }
  const entries = Object.keys(value)
    .sort()
    .flatMap((key) => {
      const item = (value as Record<string, unknown>)[key];
      return isSkipped(item) ? [] : [`${JSON.stringify(key)}:${canonicalJson(item)}`];
    });
  return `{${entries.join(',')}}`;
};

// The only function that makes a `SnapshotKey`. It applies the defaults of the query schema
// (`cap.query.parse`), so `{symbol:'BTC'}` and `{symbol:'BTC', currency:'USD'}` give the same
// key. A query that does not validate throws the `ZodError` of the schema.
export const snapshotKey = <Q extends z.ZodObject, D extends z.ZodType>(
  cap: Capability<Q, D>,
  binding: Pick<Binding, 'providerId' | 'connectionId' | 'query'>,
): SnapshotKey =>
  canonicalJson({
    providerId: binding.providerId,
    capabilityId: cap.id,
    connectionId: binding.connectionId ?? null,
    query: cap.query.parse(binding.query),
  }) as SnapshotKey;
