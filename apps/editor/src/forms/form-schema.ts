import { canonicalJson } from '@magicdashboard/capabilities';
import type { RJSFSchema, ValidatorType } from '@rjsf/utils';
import { z } from 'zod';

import { createZodValidator } from './zod-validator';

/**
 * The form of one Zod schema (a widget `config`, the `query` of a capability), card 1.30: the JSON
 * Schema that rjsf draws and the validator that wraps the Zod schema (ADR-0011, "Editor forms").
 * `io: 'input'` makes a field with a default optional. A type that JSON Schema cannot show (a
 * transform, a date) is `{}` in the JSON Schema, as in `GET /api/widgets/catalog`; the validator
 * still checks it with Zod.
 */
export type SchemaForm = {
  readonly jsonSchema: RJSFSchema;
  readonly validator: ValidatorType;
  /** `true` when the form has no field (`z.object({})`): the editor draws no form. */
  readonly empty: boolean;
  /**
   * `true` when two values give the same result of the Zod schema (defaults applied, key order
   * ignored): `{ symbol: 'BTC' }` and `{ symbol: 'BTC', currency: 'USD' }` are the same query.
   * Two values that do not both validate are never the same.
   */
  readonly same: (a: unknown, b: unknown) => boolean;
};

// One form for each Zod schema: rjsf gets the same objects at each render.
const cache = new WeakMap<z.ZodType, SchemaForm>();

export function formOf(schema: z.ZodType): SchemaForm {
  const cached = cache.get(schema);
  if (cached !== undefined) return cached;
  const jsonSchema = z.toJSONSchema(schema, { target: 'draft-07', io: 'input', unrepresentable: 'any' }) as RJSFSchema;
  const properties = jsonSchema.properties ?? {};
  // As the server (`.strict()` in the write path of core): an unknown key is an error, so the form
  // never calls valid a value that the server rejects.
  const checked = schema instanceof z.ZodObject ? schema.strict() : schema;
  const form: SchemaForm = {
    jsonSchema,
    validator: createZodValidator(checked, jsonSchema),
    empty: jsonSchema.type === 'object' && Object.keys(properties).length === 0 && jsonSchema.additionalProperties !== true,
    same: (a, b) => {
      const left = checked.safeParse(a);
      const right = checked.safeParse(b);
      return left.success && right.success && canonicalJson(left.data) === canonicalJson(right.data);
    },
  };
  cache.set(schema, form);
  return form;
}

/**
 * The value without the keys whose value is `undefined` (rjsf gives `undefined` for an empty text
 * field). JSON leaves them out too, so the document has the value that the server gets.
 */
export function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefined);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, withoutUndefined(item)]),
  );
}
