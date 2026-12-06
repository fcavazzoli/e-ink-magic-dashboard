import { commandSchema } from '@magicdashboard/types';
import type { Command, DomainEvent } from '@magicdashboard/types';
import { describe, expect, it } from 'vitest';

import { createCommandDispatcher, isDestructiveCommand, redactCommand, type CommandHandlers, type HandlerError } from './dispatcher.js';

const PSK = 'secret-psk-4f9a';

type Harness = {
  dispatch: ReturnType<typeof createCommandDispatcher>;
  published: DomainEvent[];
  ran: Command[];
  handlerErrors: HandlerError[];
};

/** A dispatcher with the given handlers. Each handler records the command that it gets. */
const harness = (make: (ran: Command[]) => CommandHandlers): Harness => {
  const published: DomainEvent[] = [];
  const ran: Command[] = [];
  const handlerErrors: HandlerError[] = [];
  const dispatch = createCommandDispatcher({
    handlers: make(ran),
    publish: (event) => published.push(event),
    onHandlerError: (report) => handlerErrors.push(report),
  });
  return { dispatch, published, ran, handlerErrors };
};

/**
 * Test-only destructive handlers: production registers no destructive command until ADR-0006 is
 * accepted (AGENTS.md rule 14).
 */
const destructive = (ran: Command[]): CommandHandlers => ({
  'device.reboot': async (command) => {
    ran.push(command);
    return { ok: true };
  },
  'network.wifi.set': async (command) => {
    ran.push(command);
    return { ok: true };
  },
});

describe('createCommandDispatcher', () => {
  it('gives `unknown` for a type without a handler and runs nothing', async () => {
    const { dispatch, published, ran } = harness(destructive);
    expect(await dispatch({ type: 'display.refresh' }, 'api')).toMatchObject({ ok: false, code: 'unknown' });
    expect(await dispatch({ type: 'no.such.command' }, 'api')).toMatchObject({ ok: false, code: 'unknown' });
    expect(await dispatch({ type: 'constructor' }, 'api')).toMatchObject({ ok: false, code: 'unknown' });
    expect(ran).toEqual([]);
    expect(published).toEqual([]);
  });

  it('gives `invalid` for an input that is not a command', async () => {
    const { dispatch, ran } = harness(destructive);
    for (const input of [null, 'device.reboot', 42, {}, { type: 7 }]) {
      expect(await dispatch(input, 'api')).toMatchObject({ ok: false, code: 'invalid' });
    }
    expect(await dispatch({ type: 'device.reboot', confirmed: 'yes' }, 'api')).toMatchObject({ ok: false, code: 'invalid' });
    expect(ran).toEqual([]);
  });

  it('gives `unconfirmed` for a destructive command with `confirmed: false`, and its handler does not run', async () => {
    const { dispatch, published, ran } = harness(destructive);
    expect(await dispatch({ type: 'device.reboot', confirmed: false }, 'button')).toMatchObject({ ok: false, code: 'unconfirmed' });
    expect(ran).toEqual([]);
    expect(published).toEqual([]);
  });

  it('runs a confirmed destructive command and then publishes `command.issued`', async () => {
    const { dispatch, published, ran } = harness(destructive);
    expect(await dispatch({ type: 'device.reboot', confirmed: true }, 'api')).toEqual({ ok: true });
    expect(ran).toEqual([{ type: 'device.reboot', confirmed: true }]);
    expect(published).toEqual([{ type: 'command.issued', command: { type: 'device.reboot', confirmed: true }, source: 'api' }]);
  });

  it('never puts the psk in `command.issued`, in a result message or in a handler error', async () => {
    const { dispatch, published, ran, handlerErrors } = harness(destructive);
    const wifi = { type: 'network.wifi.set', ssid: 'home', psk: PSK };
    const results = [
      await dispatch({ ...wifi, confirmed: true }, 'api'),
      await dispatch({ ...wifi, confirmed: false }, 'api'),
      await dispatch({ ...wifi, ssid: '', confirmed: true }, 'api'),
    ];
    expect(results.map((result) => (result.ok ? 'ok' : result.code))).toEqual(['ok', 'unconfirmed', 'invalid']);
    // The handler gets the psk: it needs it.
    expect(ran).toEqual([{ ...wifi, confirmed: true }]);
    expect(published).toEqual([{ type: 'command.issued', command: { type: 'network.wifi.set', ssid: 'home', confirmed: true }, source: 'api' }]);
    expect(JSON.stringify({ published, results, handlerErrors })).not.toContain(PSK);

    const failing = harness(() => ({
      'network.wifi.set': async () => {
        throw new Error('nmcli failed');
      },
    }));
    const failed = await failing.dispatch({ ...wifi, confirmed: true }, 'api');
    expect(failed).toMatchObject({ ok: false, code: 'failed' });
    expect(failing.handlerErrors).toHaveLength(1);
    expect(JSON.stringify({ failed, published: failing.published })).not.toContain(PSK);
    expect(failing.handlerErrors[0]).not.toHaveProperty('command');
  });

  it('gives `failed` when a handler throws or rejects, reports the error and does not publish `command.issued`', async () => {
    const boom = new Error('disk full');
    const { dispatch, published, handlerErrors } = harness(() => ({
      'display.refresh': async () => {
        throw boom;
      },
      'dashboard.next': () => {
        throw boom;
      },
    }));
    expect(await dispatch({ type: 'display.refresh' }, 'api')).toEqual({ ok: false, code: 'failed', message: 'display.refresh failed' });
    expect(await dispatch({ type: 'dashboard.next' }, 'button')).toMatchObject({ ok: false, code: 'failed' });
    expect(handlerErrors).toEqual([
      { type: 'display.refresh', error: boom },
      { type: 'dashboard.next', error: boom },
    ]);
    expect(published).toEqual([]);
  });

  it('gives the result of a handler that rejects the command, without `command.issued`', async () => {
    const { dispatch, published } = harness(() => ({
      'dashboard.activate': async () => ({ ok: false, code: 'invalid', message: 'Unknown dashboard' }),
    }));
    expect(await dispatch({ type: 'dashboard.activate', id: 'gone' }, 'api')).toEqual({ ok: false, code: 'invalid', message: 'Unknown dashboard' });
    expect(published).toEqual([]);
  });

  it('runs the commands one at a time, in the order of the calls', async () => {
    const steps: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { dispatch } = harness(() => ({
      'dashboard.next': async () => {
        steps.push('next:start');
        await gate;
        steps.push('next:end');
        return { ok: true };
      },
      'display.refresh': async () => {
        steps.push('refresh');
        return { ok: true };
      },
    }));
    const first = dispatch({ type: 'dashboard.next' }, 'button');
    const second = dispatch({ type: 'display.refresh' }, 'api');
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(steps).toEqual(['next:start', 'next:end', 'refresh']);
  });

  it('gives `ok` when the handler succeeds but `publish` throws: the action is complete', async () => {
    const dispatch = createCommandDispatcher({
      handlers: { 'display.refresh': async () => ({ ok: true }) },
      publish: () => {
        throw new Error('bus closed');
      },
      onHandlerError: () => undefined,
    });
    expect(await dispatch({ type: 'display.refresh' }, 'api')).toEqual({ ok: true });
  });

  it('gives `failed` and handles the rejection of an async `onHandlerError` (no unhandled rejection)', async () => {
    // A thenable that records whether the dispatcher attached a rejection handler to it.
    let rejectionHandled = false;
    const dispatch = createCommandDispatcher({
      handlers: {
        'display.refresh': async () => {
          throw new Error('disk full');
        },
      },
      publish: () => undefined,
      onHandlerError: () => ({
        then: (_onFulfilled: unknown, onRejected: unknown) => {
          rejectionHandled = typeof onRejected === 'function';
        },
      }),
    });
    expect(await dispatch({ type: 'display.refresh' }, 'api')).toMatchObject({ ok: false, code: 'failed' });
    expect(rejectionHandled).toBe(true);
  });

  it('continues with the next command after a failed one', async () => {
    const { dispatch } = harness(() => ({
      'dashboard.next': async () => {
        throw new Error('no');
      },
      'display.refresh': async () => ({ ok: true }),
    }));
    const first = dispatch({ type: 'dashboard.next' }, 'button');
    const second = dispatch({ type: 'display.refresh' }, 'api');
    expect(await first).toMatchObject({ code: 'failed' });
    expect(await second).toEqual({ ok: true });
  });
});

describe('isDestructiveCommand', () => {
  it('marks as destructive only the commands that have `confirmed` (INV-017)', () => {
    const destructive = (input: unknown) => isDestructiveCommand(commandSchema.parse(input));
    expect(destructive({ type: 'device.reboot', confirmed: true })).toBe(true);
    expect(destructive({ type: 'connection.delete', id: 'c', confirmed: true })).toBe(true);
    expect(destructive({ type: 'network.wifi.set', ssid: 'home', psk: 'p', confirmed: true })).toBe(true);
    for (const type of ['dashboard.next', 'dashboard.prev', 'display.refresh', 'device.showStatus']) {
      expect(destructive({ type })).toBe(false);
    }
    expect(destructive({ type: 'dashboard.activate', id: 'a' })).toBe(false);
  });
});

describe('redactCommand', () => {
  it('removes the psk of the wifi command, keeps the other fields and does not change the input', () => {
    const command = commandSchema.parse({ type: 'network.wifi.set', ssid: 'home', psk: PSK, confirmed: true });
    expect(redactCommand(command)).toEqual({ type: 'network.wifi.set', ssid: 'home', confirmed: true });
    expect(command).toHaveProperty('psk', PSK);
  });
});
