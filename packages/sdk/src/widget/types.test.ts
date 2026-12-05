// Type tests: `pnpm turbo typecheck` (tsc) checks this file. Each `@ts-expect-error` line must
// fail to compile; if it compiles, tsc reports the unused directive and the typecheck fails.
import { describe, expectTypeOf, it } from 'vitest';
import { marketQuote } from '@magicdashboard/capabilities';
import type { SlotState } from '@magicdashboard/types';
import { defineWidget, slot, z, type AnyWidget } from './index.js';

type Quote = z.output<typeof marketQuote.data>;

const base = {
  version: 1,
  name: { es: 'W', en: 'W' },
  config: z.object({ changeWindow: z.enum(['1h', '24h', '7d']).default('24h') }),
  size: { min: { w: 160, h: 90 }, default: { w: 320, h: 160 }, max: { w: 800, h: 480 } },
  freshness: { maxAgeMs: 15 * 60_000 },
};

describe('slot types', () => {
  it('a required slot reaches render only as ok or stale: .value compiles without a check', () => {
    defineWidget({
      ...base,
      id: 'required',
      data: { quote: slot(marketQuote) },
      render: ({ data, config }) => {
        expectTypeOf(data.quote).toEqualTypeOf<Extract<SlotState<Quote>, { status: 'ok' | 'stale' }>>();
        expectTypeOf(config.changeWindow).toEqualTypeOf<'1h' | '24h' | '7d'>();
        return data.quote.value.price;
      },
    });
  });

  it('reading .value of an optional slot without a check of the other states does not compile', () => {
    defineWidget({
      ...base,
      id: 'optional',
      data: { quote: slot(marketQuote, { optional: true }) },
      render: ({ data }) => {
        expectTypeOf(data.quote).toEqualTypeOf<SlotState<Quote>>();
        // @ts-expect-error -- the slot can be unbound, loading or error
        const unchecked = data.quote.value;
        if (data.quote.status === 'ok' || data.quote.status === 'stale') return data.quote.value.price;
        return unchecked;
      },
    });
  });

  it('a many slot reaches render as a list of SlotState', () => {
    defineWidget({
      ...base,
      id: 'many',
      data: { quotes: slot(marketQuote, { many: true, max: 6 }) },
      render: ({ data }) => {
        expectTypeOf(data.quotes).toEqualTypeOf<SlotState<Quote>[]>();
        // @ts-expect-error -- each item can be in any state
        return data.quotes[0]?.value;
      },
    });
  });

  it('a many slot needs max', () => {
    // @ts-expect-error -- max is required with many
    const missingMax = () => slot(marketQuote, { many: true });
    expectTypeOf(missingMax).toBeFunction();
  });

  it('a widget with specific slots is an AnyWidget (the registry type)', () => {
    const widget = defineWidget({ ...base, id: 'w', data: { quote: slot(marketQuote) }, render: () => null });
    expectTypeOf(widget).toExtend<AnyWidget>();
  });
});
