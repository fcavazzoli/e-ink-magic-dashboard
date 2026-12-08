import { marketQuote } from '@magicdashboard/capabilities';
import { registry } from '@magicdashboard/widgets';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { formOf, withoutUndefined } from './form-schema';

const price = registry.get('price')!;

describe('the form of a Zod schema', () => {
  it('is the draft-07 JSON Schema of the input side: a field with a default is optional', () => {
    const { jsonSchema } = formOf(marketQuote.query);
    expect(jsonSchema.$schema).toBe('http://json-schema.org/draft-07/schema#');
    expect(jsonSchema.required).toEqual(['symbol']);
    expect(jsonSchema.properties?.['currency']).toMatchObject({ type: 'string', default: 'USD', pattern: '^[A-Z]{3,5}$' });
    expect(formOf(price.config).jsonSchema.properties?.['changeWindow']).toMatchObject({ enum: ['1h', '24h', '7d', '30d'], default: '24h' });
  });

  it('is the same object for the same schema, so rjsf does not make its form again at each render', () => {
    expect(formOf(marketQuote.query)).toBe(formOf(marketQuote.query));
  });

  it('sees two values with the same Zod result as the same value (defaults applied, any key order)', () => {
    const { same } = formOf(marketQuote.query);
    expect(same({ symbol: 'BTC' }, { currency: 'USD', symbol: 'BTC' })).toBe(true);
    expect(same({ symbol: 'BTC' }, { symbol: 'BTC', currency: 'EUR' })).toBe(false);
    expect(same({ symbol: 'btc' }, { symbol: 'btc' })).toBe(false);
  });

  it('is empty for a schema with no field: the editor draws no form', () => {
    expect(formOf(z.object({})).empty).toBe(true);
    expect(formOf(marketQuote.query).empty).toBe(false);
  });
});

describe('the validator of a form', () => {
  const { validator, jsonSchema } = formOf(marketQuote.query);

  it('accepts what the Zod schema accepts', () => {
    expect(validator.validateFormData({ symbol: 'BTC', currency: 'EUR' }, jsonSchema)).toEqual({ errors: [], errorSchema: {} });
    expect(validator.validateFormData({ symbol: 'ETH' }, jsonSchema).errors).toEqual([]);
  });

  it('gives the error of the Zod schema on the field, also for a rule that the JSON Schema does not have', () => {
    const lowercase = validator.validateFormData({ symbol: 'BTC', currency: 'eur' }, jsonSchema);
    expect(lowercase.errors).toHaveLength(1);
    expect(lowercase.errors[0]).toMatchObject({ property: '.currency' });
    expect(lowercase.errorSchema).toEqual({ currency: { __errors: [lowercase.errors[0]!.message] } });

    // A refinement exists only in Zod: the validator still applies it.
    const refined = formOf(z.object({ n: z.number().refine((value) => value % 2 === 0, 'Even numbers only') }));
    expect(refined.validator.validateFormData({ n: 3 }, refined.jsonSchema).errorSchema).toEqual({ n: { __errors: ['Even numbers only'] } });
  });

  it('gives an error for an unknown key, as the server does', () => {
    const extra = validator.validateFormData({ symbol: 'BTC', foo: 1 }, jsonSchema);
    expect(extra.errors).toHaveLength(1);
    expect(extra.errors[0]).toMatchObject({ name: 'unrecognized_keys' });
    expect(formOf(marketQuote.query).same({ symbol: 'BTC', foo: 1 }, { symbol: 'BTC', foo: 1 })).toBe(false);
  });

  it('gives an error for a missing required field', () => {
    expect(validator.validateFormData({ currency: 'USD' }, jsonSchema).errors[0]).toMatchObject({ property: '.symbol' });
  });

  it('adds the errors of a custom validation of rjsf', () => {
    const result = validator.validateFormData({ symbol: 'BTC' }, jsonSchema, (_data, errors) => {
      errors['symbol']?.addError('Not this one');
      return errors;
    });
    expect(result.errorSchema).toMatchObject({ symbol: { __errors: ['Not this one'] } });
    expect(result.errors.map((error) => error.stack)).toEqual(['.symbol Not this one']);
  });

  it('answers isValid for the root schema of the form only', () => {
    expect(validator.isValid(jsonSchema, { symbol: 'BTC' }, jsonSchema)).toBe(true);
    expect(validator.isValid(jsonSchema, { symbol: 'btc' }, jsonSchema)).toBe(false);
    expect(validator.isValid({ type: 'string' }, 'BTC', jsonSchema)).toBe(false);
  });
});

describe('a value of a form', () => {
  it('has no key with the value undefined (an empty text field of rjsf)', () => {
    expect(withoutUndefined({ symbol: 'BTC', currency: undefined, nested: { a: undefined, b: 1 } })).toEqual({ symbol: 'BTC', nested: { b: 1 } });
  });
});
