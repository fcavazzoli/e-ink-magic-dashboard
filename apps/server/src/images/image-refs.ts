import { imageRefSchema, type ImageRef } from '@magicdashboard/types';
import type { z } from 'zod';

// Card 1.20: the `ImageRef` items of the data of a snapshot. The data is already validated with
// the data schema of its capability (card 1.9), so the walk follows the schema and the data at
// the same time. Only a field whose schema is `imageRefSchema` gives an `ImageRef`: an object
// with a `url` in a different field is not an image [PROPOSED, ADR-0018].

type Def = {
  type: string;
  innerType?: z.ZodType;
  element?: z.ZodType;
  shape?: Record<string, z.ZodType>;
  valueType?: z.ZodType;
  items?: z.ZodType[];
  rest?: z.ZodType | null;
  options?: z.ZodType[];
  left?: z.ZodType;
  right?: z.ZodType;
  in?: z.ZodType;
  out?: z.ZodType;
  getter?: () => z.ZodType;
};

const defOf = (schema: z.ZodType): Def => (schema as unknown as { _zod: { def: Def } })._zod.def;

// `.describe()` and `.meta()` make a copy of the schema with the same definition object: the
// copy is still an `ImageRef` field.
const imageRefDef = defOf(imageRefSchema);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A limit for `z.lazy` schemas that refer to themselves. Data of a capability is never this deep. */
const MAX_DEPTH = 64;

const walk = (schema: z.ZodType, value: unknown, found: ImageRef[], depth: number): void => {
  if (depth > MAX_DEPTH || value === undefined || value === null) return;
  const def = defOf(schema);
  if (def === imageRefDef) {
    const parsed = imageRefSchema.safeParse(value);
    if (parsed.success) found.push(parsed.data);
    return;
  }
  const next = depth + 1;
  switch (def.type) {
    case 'optional':
    case 'nullable':
    case 'default':
    case 'prefault':
    case 'nonoptional':
    case 'readonly':
    case 'catch':
      if (def.innerType !== undefined) walk(def.innerType, value, found, next);
      return;
    case 'pipe':
      // The data is the output of the pipe (a transform keeps no schema of its output).
      if (def.out !== undefined) walk(def.out, value, found, next);
      return;
    case 'lazy':
      if (def.getter !== undefined) walk(def.getter(), value, found, next);
      return;
    case 'object':
      if (!isRecord(value) || def.shape === undefined) return;
      for (const [key, field] of Object.entries(def.shape)) walk(field, value[key], found, next);
      return;
    case 'record':
      if (!isRecord(value) || def.valueType === undefined) return;
      for (const item of Object.values(value)) walk(def.valueType, item, found, next);
      return;
    case 'array':
      if (!Array.isArray(value) || def.element === undefined) return;
      for (const item of value) walk(def.element, item, found, next);
      return;
    case 'tuple':
      if (!Array.isArray(value)) return;
      value.forEach((item, index) => {
        const itemSchema = def.items?.[index] ?? def.rest ?? undefined;
        if (itemSchema !== undefined) walk(itemSchema, item, found, next);
      });
      return;
    case 'union':
      // Only the options that accept the value: the same option that validated it.
      for (const option of def.options ?? []) {
        if (option.safeParse(value).success) {
          walk(option, value, found, next);
          return;
        }
      }
      return;
    case 'intersection':
      if (def.left !== undefined) walk(def.left, value, found, next);
      if (def.right !== undefined) walk(def.right, value, found, next);
      return;
    default:
      return;
  }
};

/**
 * The `ImageRef` items in `data`, in the order of the walk, with no duplicate URL. `schema` is
 * the data schema of the capability that validated `data`.
 */
export const findImageRefs = (schema: z.ZodType, data: unknown): ImageRef[] => {
  const found: ImageRef[] = [];
  walk(schema, data, found, 0);
  const seen = new Set<string>();
  return found.filter(({ url }) => (seen.has(url) ? false : (seen.add(url), true)));
};
