import { describe, expect, it } from 'vitest';
import { deviceInfo } from './index.js';

const rejectedPaths = (input: unknown) => {
  const result = deviceInfo.data.safeParse(input);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
};

describe('device.info data', () => {
  it('has the fields of the schema note of the plan (card 1.26) and no other field', () => {
    expect(Object.keys(deviceInfo.data.parse(deviceInfo.examples.full)).sort()).toEqual(['adminUrl', 'clock', 'hostname', 'ips', 'network', 'version']);
  });

  it('removes a field that is not in the schema, so a provider cannot expose more', () => {
    const parsed = deviceInfo.data.parse({ ...deviceInfo.examples.full, mac: '00:11:22:33:44:55', network: { online: true, ssid: 'home' } });
    expect(JSON.stringify(parsed)).not.toMatch(/mac|ssid|00:11/);
  });

  it('rejects data without the network status and names the field', () => {
    expect(rejectedPaths({ ...deviceInfo.examples.full, network: {} })).toEqual(['network.online']);
  });

  it('rejects a clock status that is not a boolean and names the field', () => {
    expect(rejectedPaths({ ...deviceInfo.examples.full, clock: { synced: 'no' } })).toEqual(['clock.synced']);
  });

  it('takes no query: an empty query is valid', () => {
    expect(deviceInfo.query.parse({})).toEqual({});
  });
});
