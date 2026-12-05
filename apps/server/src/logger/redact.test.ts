import { describe, expect, it } from 'vitest';
import { REDACTED, createRedactor, redactUrl } from './redact.js';

const SECRET = 's3cr3t-value-9f2c';
const { redact, redactText } = createRedactor();
const text = (value: unknown) => JSON.stringify(value);

describe('redact', () => {
  it('hides the value of a sensitive key at any depth, in any case and spelling', () => {
    const out = redact({
      a: { b: { c: [{ Password: SECRET }, { 'X-Api-Key': SECRET }, { client_secret: SECRET }] } },
      headers: { authorization: `Bearer ${SECRET}`, cookie: `sid=${SECRET}` },
      network: { psk: SECRET, ssid: 'home' },
    });

    expect(text(out)).not.toContain(SECRET);
    expect(out).toMatchObject({ network: { psk: REDACTED, ssid: 'home' } });
  });

  it('keeps booleans and null under a sensitive key, and non-sensitive keys as they are', () => {
    expect(redact({ hasToken: true, token: null, jobId: 'job-1', key: 'market.quote:BTC', pin: 24 })).toEqual({
      pin: 24,
      hasToken: true,
      token: null,
      jobId: 'job-1',
      key: 'market.quote:BTC',
    });
  });

  it('does not change the object of the caller', () => {
    const input = { auth: { password: SECRET } };
    redact(input);
    expect(input.auth.password).toBe(SECRET);
  });

  it('redacts a key name that the caller adds (an apiKey name chosen by a provider)', () => {
    const custom = createRedactor({ sensitiveKeys: ['appid'] });
    expect(text(custom.redact({ query: { appid: SECRET } }))).not.toContain(SECRET);
    expect(custom.redactText(`GET failed for appid=${SECRET}`)).not.toContain(SECRET);
    expect(text(redact({ appid: 'not-a-secret-by-default' }))).toContain('not-a-secret-by-default');
  });

  it('stops at cycles and at a large depth, and writes binary data as its size', () => {
    const cyclic: Record<string, unknown> = { name: 'a' };
    cyclic['self'] = cyclic;
    let deep: Record<string, unknown> = { password: SECRET };
    for (let i = 0; i < 50; i += 1) deep = { deep };

    expect(redact(cyclic)).toEqual({ name: 'a', self: '[Circular]' });
    expect(text(redact(deep))).not.toContain(SECRET);
    expect(redact({ png: new Uint8Array(4) })).toEqual({ png: '[Binary 4 bytes]' });
  });
});

describe('redact of errors', () => {
  it('redacts message, stack, own properties and all the cause chain', () => {
    const root = Object.assign(new Error('socket closed'), {
      config: { headers: { Authorization: `Bearer ${SECRET}` } },
    });
    const middle = new Error(`request to https://user:${SECRET}@api.example.com/v1?apiKey=${SECRET} failed`, {
      cause: root,
    });
    const top = new AggregateError([new Error(`token=${SECRET}`)], 'all failed', { cause: middle });

    const out = redact(top);

    expect(text(out)).not.toContain(SECRET);
    expect(out).toMatchObject({
      type: 'AggregateError',
      message: 'all failed',
      cause: {
        message: `request to https://api.example.com/v1?apiKey=${REDACTED} failed`,
        cause: { message: 'socket closed', config: { headers: { Authorization: REDACTED } } },
      },
    });
  });

  it('redacts the name of an error and accepts a name or a message that is not a string', () => {
    const named = Object.assign(new Error('x'), { name: `token=${SECRET}` });
    expect(text(redact(named))).not.toContain(SECRET);

    const odd = Object.assign(new Error('x'), { message: 5 });
    expect(redact(odd)).toMatchObject({ type: 'Error', message: 5 });
  });

  it('redacts a thrown value that is not an Error', () => {
    expect(redact(`Authorization: Bearer ${SECRET}`)).not.toContain(SECRET);
    expect(text(redact({ status: 401, body: { access_token: SECRET } }))).not.toContain(SECRET);
  });
});

describe('redactText', () => {
  it.each([
    [`Authorization: Basic ${SECRET}`],
    [`authorization: Digest username="u", response="${SECRET}"`],
    [`got 401 with bearer ${SECRET}`],
    [`{"password":"${SECRET}","user":"tano"}`],
    [`psk = '${SECRET}'`],
    [`see https://example.com/cb#access_token=${SECRET}`],
    [`wss://u:${SECRET}@host.example/feed`],
    [`api_key=${SECRET}`],
    [`X-Api-Key: ${SECRET}`],
    [`private_key=${SECRET}`],
    [`session_id=${SECRET}`],
    [`at fetch (file:///app/x.js:1:1) "client.secret": "${SECRET}"`],
    [`{"tokens":["${SECRET}"]}`],
    [`{"set-cookie":["session=${SECRET}; Path=/"]}`],
    [`{"token":{"value":"${SECRET}","nested":{"x":"]"}}}`],
    [`token=[${SECRET}, ${SECRET}]`],
    [`body: {"access_token":"${SECRET}`],
    [`password='${SECRET}`],
    [`token="abc ${SECRET}`],
    [`https://user:p@${SECRET}@host:99999/x`],
    [`https://hooks.example.com/x?${SECRET}`],
  ])('removes the credential from %s', (input) => {
    expect(redactText(input)).not.toContain(SECRET);
  });

  it('handles long texts without a credential and gives them back as they are', () => {
    // These inputs made an earlier version of the patterns take seconds (backtracking).
    for (const input of ['a-'.repeat(20_000), 'Ab9_-'.repeat(40_000), 'x.'.repeat(20_000), 'token '.repeat(20_000)]) {
      expect(redactText(input)).toBe(input);
    }
    expect(redactText(`http://${'a.'.repeat(20_000)}`)).toBe(`http://${'a.'.repeat(20_000)}/`);
  });

  it('replaces a whole JSON value and keeps the text after it', () => {
    expect(redactText(`{"tokens":["${SECRET}"],"user":"tano"}`)).toBe(`{"tokens":${REDACTED},"user":"tano"}`);
    expect(redactText(`{"password":"${SECRET}","user":"tano"}`)).toBe(`{"password":"${REDACTED}","user":"tano"}`);
  });

  it('replaces a quoted value with no closing quote up to the end of the line', () => {
    expect(redactText(`401: {"access_token":"${SECRET}\nnext line`)).toBe(`401: {"access_token":"${REDACTED}\nnext line`);
  });

  it('handles long texts with unclosed values in linear time', () => {
    for (const input of ['token="'.repeat(20_000), 'token=['.repeat(20_000), 'token={"'.repeat(20_000)]) {
      expect(redactText(input)).not.toContain('token="token');
    }
  });

  it('keeps a text without credentials', () => {
    const plain = 'render r-12 took 840 ms for dashboard d-1 (key market.quote:BTC)';
    expect(redactText(plain)).toBe(plain);
  });
});

describe('redactUrl', () => {
  it('keeps the names of the query parameters and hides their values and the userinfo', () => {
    expect(redactUrl(`https://u:${SECRET}@api.example.com/v1/q?symbol=BTC&k=${SECRET}`)).toBe(
      `https://api.example.com/v1/q?symbol=${REDACTED}&k=${REDACTED}`,
    );
  });

  it('hides a query parameter with no value, also its name', () => {
    expect(redactUrl(`https://hooks.example.com/x?${SECRET}&a=1`)).toBe(
      `https://hooks.example.com/x?${REDACTED}&a=${REDACTED}`,
    );
  });

  it('gives a path for a relative URL', () => {
    expect(redactUrl(`/api/connections/gh?token=${SECRET}`)).toBe(`/api/connections/gh?token=${REDACTED}`);
    expect(redactUrl('/api/health')).toBe('/api/health');
  });
});
