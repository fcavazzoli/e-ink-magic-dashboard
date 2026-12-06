import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { marketQuote } from '@magicdashboard/capabilities';
import { imageRefSchema } from '@magicdashboard/types';
import { findImageRefs } from './image-refs.js';

const urls = (schema: z.ZodType, data: unknown) => findImageRefs(schema, data).map(({ url }) => url);

describe('findImageRefs (card 1.20)', () => {
  it('finds the icon of market.quote in the data that the capability validated', () => {
    const data = marketQuote.data.parse(marketQuote.examples.full);
    expect(findImageRefs(marketQuote.data, data)).toEqual([marketQuote.examples.full.icon]);
  });

  it('finds nothing when the optional image field is absent', () => {
    expect(findImageRefs(marketQuote.data, marketQuote.data.parse(marketQuote.examples.minimal))).toEqual([]);
  });

  it('ignores an object with a url in a field that is not an ImageRef field', () => {
    const schema = z.object({
      link: z.object({ url: z.string(), w: z.number().optional() }),
      logo: imageRefSchema,
    });
    const data = { link: { url: 'https://example.com/a.png', w: 10 }, logo: { url: 'https://cdn.example.com/b.png' } };
    expect(urls(schema, data)).toEqual(['https://cdn.example.com/b.png']);
  });

  it('follows arrays, records, tuples, nullable, defaults, unions, lazy and described fields', () => {
    const item = z.object({ name: z.string(), avatar: imageRefSchema.describe('The avatar').nullable() });
    const schema = z.object({
      list: z.array(item),
      byId: z.record(z.string(), imageRefSchema.meta({ title: 'logo' })),
      pair: z.tuple([z.string(), imageRefSchema]),
      either: z.union([z.string(), z.object({ banner: imageRefSchema })]),
      nested: z.lazy(() => z.object({ deep: imageRefSchema.default({ url: 'https://example.com/default.png' }) })),
    });
    const data = schema.parse({
      list: [
        { name: 'a', avatar: { url: 'https://example.com/1.png' } },
        { name: 'b', avatar: null },
      ],
      byId: { x: { url: 'https://example.com/2.png' } },
      pair: ['t', { url: 'https://example.com/3.png' }],
      either: { banner: { url: 'https://example.com/4.png' } },
      nested: {},
    });
    expect(urls(schema, data)).toEqual([
      'https://example.com/1.png',
      'https://example.com/2.png',
      'https://example.com/3.png',
      'https://example.com/4.png',
      'https://example.com/default.png',
    ]);
  });

  it('gives each URL one time', () => {
    const schema = z.object({ a: imageRefSchema, b: imageRefSchema });
    const ref = { url: 'https://example.com/same.png' };
    expect(urls(schema, { a: ref, b: ref })).toEqual(['https://example.com/same.png']);
  });
});
