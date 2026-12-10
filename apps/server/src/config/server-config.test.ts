import { describe, expect, it } from 'vitest';

import { ConfigError, DEFAULT_CONFIG_PATH, loadServerConfig } from './server-config.js';

const files = (entries: Record<string, string>) => async (path: string) => {
  const text = entries[path];
  if (text === undefined) throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: 'ENOENT' });
  return text;
};

const failure = async (promise: Promise<unknown>): Promise<ConfigError> => {
  const error = await promise.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ConfigError);
  return error as ConfigError;
};

describe('loadServerConfig', () => {
  it('in development, only the data folder is necessary: the server listens on 127.0.0.1', async () => {
    const config = await loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md' } });
    expect(config).toEqual({
      port: 8080,
      bindHost: '127.0.0.1',
      allowedHosts: ['localhost', '127.0.0.1'],
      dataDir: '/tmp/md',
      profile: 'file',
      simulateHatE: false,
      python: '/usr/bin/python3',
      hatEFast: false,
      hatEPartial: false,
      environment: 'development',
    });
  });

  it('accepts the windowed refresh of the HAT (E) from the file and from MAGICDASHBOARD_HAT_E_PARTIAL (ADR-0031 [PROPOSED])', async () => {
    const fromFile = await loadServerConfig({
      env: { MAGICDASHBOARD_CONFIG: '/etc/md.json' },
      readFile: files({ '/etc/md.json': JSON.stringify({ dataDir: '/var/md', profile: 'hat-e', hatEPartial: true }) }),
    });
    expect(fromFile).toMatchObject({ profile: 'hat-e', hatEPartial: true });
    const fromEnv = await loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md', MAGICDASHBOARD_PROFILE: 'hat-e', MAGICDASHBOARD_HAT_E_PARTIAL: 'true' } });
    expect(fromEnv).toMatchObject({ hatEPartial: true });
    await expect(loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md', MAGICDASHBOARD_HAT_E_PARTIAL: 'yes' } })).rejects.toThrow(/hatEPartial/);
  });

  it('accepts the profile hat-e with the interpreter and the FAST refresh of the HAT (E) helper (card 3.4)', async () => {
    const fromFile = await loadServerConfig({
      env: { MAGICDASHBOARD_CONFIG: '/etc/md.json' },
      readFile: files({ '/etc/md.json': JSON.stringify({ dataDir: '/var/md', profile: 'hat-e', python: '/usr/local/bin/python3', hatEFast: true }) }),
    });
    expect(fromFile).toMatchObject({ profile: 'hat-e', python: '/usr/local/bin/python3', hatEFast: true });
    const fromEnv = await loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md', MAGICDASHBOARD_PROFILE: 'hat-e', MAGICDASHBOARD_HAT_E_FAST: 'true' } });
    expect(fromEnv).toMatchObject({ profile: 'hat-e', python: '/usr/bin/python3', hatEFast: true });
  });

  it('the environment variables override the values of the file', async () => {
    const config = await loadServerConfig({
      env: { MAGICDASHBOARD_CONFIG: '/etc/md.json', MAGICDASHBOARD_PORT: '9000', MAGICDASHBOARD_SIMULATE_HAT_E: 'true', MAGICDASHBOARD_ALLOWED_HOSTS: 'magic.local, 192.168.1.20' },
      readFile: files({ '/etc/md.json': JSON.stringify({ port: 8081, dataDir: '/var/md', bindHost: '0.0.0.0', simulateHatE: false }) }),
    });
    expect(config).toMatchObject({ port: 9000, dataDir: '/var/md', bindHost: '0.0.0.0', simulateHatE: true, allowedHosts: ['magic.local', '192.168.1.20'] });
  });

  it('in production, it reads /etc/magicdashboard/config.json and has no default for bindHost and allowedHosts', async () => {
    const read: string[] = [];
    const readFile = async (path: string) => {
      read.push(path);
      return JSON.stringify({ dataDir: '/var/lib/md', allowedHosts: ['magic.local'] });
    };
    const error = await failure(loadServerConfig({ env: { NODE_ENV: 'production' }, readFile }));
    expect(read).toEqual([DEFAULT_CONFIG_PATH]);
    expect(error.field).toBe('bindHost');
    expect(error.message).toContain('"bindHost" is required');
  });

  it.each([
    [{ MAGICDASHBOARD_PORT: '99999' }, 'port', /"port" \(from MAGICDASHBOARD_PORT\) is not valid/],
    [{ MAGICDASHBOARD_PORT: 'eighty' }, 'port', /"port" \(from MAGICDASHBOARD_PORT\)/],
    [{ MAGICDASHBOARD_BIND_HOST: 'my host' }, 'bindHost', /"bindHost"/],
    [{ MAGICDASHBOARD_ALLOWED_HOSTS: 'http://magic.local' }, 'allowedHosts', /"allowedHosts".* at allowedHosts\.0/],
    [{ MAGICDASHBOARD_SIMULATE_HAT_E: 'yes' }, 'simulateHatE', /"simulateHatE"/],
    [{ MAGICDASHBOARD_PROFILE: 'lcd' }, 'profile', /must be one of: file, hat-e/],
    [{ MAGICDASHBOARD_EDITOR_DIR: 'apps/editor/dist' }, 'editorDir', /"editorDir" \(from MAGICDASHBOARD_EDITOR_DIR\) is not valid: must be an absolute path/],
    [{ MAGICDASHBOARD_PYTHON: 'python3' }, 'python', /"python" \(from MAGICDASHBOARD_PYTHON\) is not valid: must be an absolute path/],
    [{ MAGICDASHBOARD_HAT_E_FAST: '1' }, 'hatEFast', /"hatEFast"/],
  ])('an invalid value %o fails and names the field %s', async (env, field, message) => {
    const error = await failure(loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md', ...env } }));
    expect(error.field).toBe(field);
    expect(error.message).toMatch(message);
  });

  it('the folder of the editor build comes from the file or MAGICDASHBOARD_EDITOR_DIR (card 1.28)', async () => {
    const fromEnv = await loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: '/tmp/md', MAGICDASHBOARD_EDITOR_DIR: '/opt/md/editor' } });
    expect(fromEnv.editorDir).toBe('/opt/md/editor');
    const fromFile = await loadServerConfig({
      env: { MAGICDASHBOARD_CONFIG: '/etc/md.json' },
      readFile: files({ '/etc/md.json': JSON.stringify({ dataDir: '/var/md', editorDir: '/usr/share/md/editor' }) }),
    });
    expect(fromFile.editorDir).toBe('/usr/share/md/editor');
  });

  it('a missing or relative data folder fails and names the field', async () => {
    expect((await failure(loadServerConfig({ env: {} }))).message).toContain('"dataDir" is required');
    expect((await failure(loadServerConfig({ env: { MAGICDASHBOARD_DATA_DIR: 'data' } }))).message).toMatch(/"dataDir" .*must be an absolute path/);
  });

  it('an unknown field in the file fails and names it', async () => {
    const error = await failure(
      loadServerConfig({ env: { MAGICDASHBOARD_CONFIG: '/c.json' }, readFile: files({ '/c.json': JSON.stringify({ dataDir: '/d', prot: 1 }) }) }),
    );
    expect(error.field).toBe('prot');
    expect(error.message).toContain('unknown field "prot" in /c.json');
  });

  it('a "__proto__" key in the file is an unknown field: its values never reach the config', async () => {
    const text = '{"__proto__":{"bindHost":"0.0.0.0","allowedHosts":["evil"]},"dataDir":"/var/lib/md"}';
    const error = await failure(loadServerConfig({ env: { NODE_ENV: 'production', MAGICDASHBOARD_CONFIG: '/c.json' }, readFile: files({ '/c.json': text }) }));
    expect(error.message).toContain('unknown field "__proto__" in /c.json');
  });

  it('a config file that is missing or not JSON fails with its path', async () => {
    expect((await failure(loadServerConfig({ env: { MAGICDASHBOARD_CONFIG: '/none.json' }, readFile: files({}) }))).message).toContain('cannot read the config file /none.json');
    const notJson = await failure(loadServerConfig({ env: { MAGICDASHBOARD_CONFIG: '/c.json' }, readFile: files({ '/c.json': '{ port: 1' }) }));
    expect(notJson.message).toContain('/c.json is not valid JSON');
    const notObject = await failure(loadServerConfig({ env: { MAGICDASHBOARD_CONFIG: '/c.json' }, readFile: files({ '/c.json': '[]' }) }));
    expect(notObject.message).toContain('must contain a JSON object');
  });
});
