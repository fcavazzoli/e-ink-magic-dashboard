import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/api-client';
import { fakeTimers } from '../api/fake-timers.test-helper';
import { COMMAND_WINDOW_MS, COMMANDS_PER_WINDOW, createCommandBudget } from './command-budget';
import { sendDeviceCommand, type CommandRequest } from './device-commands';
import { DeviceControlsView } from './device-controls';
import { NextRefresh } from './next-refresh';

const render = (request: CommandRequest, limited = false) => renderToStaticMarkup(<DeviceControlsView request={request} limited={limited} onSend={() => undefined} />);

describe('the device controls (card 1.34)', () => {
  it('sends each command as POST /api/commands with only its type, and never the action itself', async () => {
    const sent: unknown[] = [];
    const client = {
      send: async <T,>(method: string, path: string, body?: unknown): Promise<T> => {
        sent.push({ method, path, body });
        return { ok: true } as T;
      },
    };
    for (const type of ['dashboard.prev', 'dashboard.next', 'display.refresh'] as const) {
      expect(await sendDeviceCommand(client, type)).toEqual({ status: 'sent', type });
    }
    expect(sent).toEqual([
      { method: 'POST', path: '/api/commands', body: { type: 'dashboard.prev' } },
      { method: 'POST', path: '/api/commands', body: { type: 'dashboard.next' } },
      { method: 'POST', path: '/api/commands', body: { type: 'display.refresh' } },
    ]);
  });

  it('gives a refused command as a failure with the error of the server', async () => {
    const error = new ApiError(400, 'invalid', 'Unknown dashboard');
    const client = { send: () => Promise.reject(error) };
    expect(await sendDeviceCommand(client, 'dashboard.next')).toEqual({ status: 'failed', type: 'dashboard.next', error });
    const html = render({ status: 'failed', type: 'dashboard.next', error });
    expect(html).toContain('The device did not accept “Next dashboard”.');
    expect(html).toContain('<code>invalid</code>');
    // The alert box is next to the status region, not in it: no nested live regions.
    const status = /<div role="status"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? '';
    expect(status).toContain('The device did not accept “Next dashboard”.');
    expect(status).not.toContain('role="alert"');
    expect(html).toContain('role="alert"');
  });

  it('says that the server got too many requests when it refuses a command with 429', () => {
    const html = render({ status: 'failed', type: 'dashboard.next', error: new ApiError(429, 'rate_limited', 'too many requests') });
    expect(html).toContain('The server got too many requests: wait one minute, then send “Next dashboard” again.');
  });

  it('does not say that the server returned an error when the editor failed on its side', async () => {
    const client = { send: () => Promise.reject(new TypeError('bad JSON')) };
    const result = await sendDeviceCommand(client, 'display.refresh');
    const html = render(result);
    expect(html).toContain('The editor could not complete the request');
    expect(html).not.toContain('The server returned an error');
  });

  it('disables all the buttons while a command waits for its answer', () => {
    const waiting = render({ status: 'sending', type: 'display.refresh' });
    expect(waiting.match(/<button[^>]*disabled=""/g)).toHaveLength(3);
    expect(waiting).toContain('Sending “Refresh the display”…');
    const idle = render({ status: 'idle' });
    expect(idle).not.toContain('disabled');
    expect(idle).toContain('>Previous dashboard</button>');
    expect(idle).toContain('>Next dashboard</button>');
    expect(idle).toContain('>Refresh the display</button>');
    expect(render({ status: 'sent', type: 'dashboard.next' })).toContain('The device accepted “Next dashboard”.');
  });

  it('disables all the buttons when the editor sent its budget of commands, and still shows the last answer', () => {
    const html = render({ status: 'sent', type: 'dashboard.next' }, true);
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(3);
    expect(html).toContain('The device accepted “Next dashboard”.');
    expect(html).toContain(`The editor sent ${COMMANDS_PER_WINDOW} commands in the last minute`);
  });
});

describe('the command budget', () => {
  it('lets 8 commands through in one minute, refuses the 9th, and gives one back one minute after each command', () => {
    const timers = fakeTimers();
    const budget = createCommandBudget({ timers });
    let changes = 0;
    budget.subscribe(() => void (changes += 1));
    for (let sent = 0; sent < COMMANDS_PER_WINDOW; sent += 1) {
      expect(budget.take()).toBe(true);
      timers.advance(1_000);
    }
    expect(budget.available()).toBe(false);
    expect(budget.take()).toBe(false);
    expect(changes).toBe(1);
    // One minute after the first command, one command is free again; the 9th refused take did not count.
    timers.advance(COMMAND_WINDOW_MS - COMMANDS_PER_WINDOW * 1_000);
    expect(budget.available()).toBe(true);
    expect(changes).toBe(2);
    expect(budget.take()).toBe(true);
    expect(budget.available()).toBe(false);
    timers.advance(COMMAND_WINDOW_MS);
    expect(budget.available()).toBe(true);
    expect(timers.pending()).toBe(0);
  });
});

describe('the next refresh', () => {
  it('shows the scheduled time with its ISO value while the display waits, with neutral words', () => {
    const html = renderToStaticMarkup(<NextRefresh state="WAITING" nextRefreshAt="2026-06-01T09:03:05.000Z" />);
    expect(html).toContain('<time dateTime="2026-06-01T09:03:05.000Z">');
    expect(html).toContain('the display waits until this time');
    expect(html).not.toContain('minimum time');
    expect(renderToStaticMarkup(<NextRefresh state="RECOVERING" nextRefreshAt="2026-06-01T09:06:05.000Z" />)).toContain('the display tries again at this time');
  });

  it('does not show the time of the last schedule while the display refreshes: that time is past', () => {
    for (const state of ['PREPARING', 'PRESENTING', 'SLEEPING']) {
      const html = renderToStaticMarkup(<NextRefresh state={state} nextRefreshAt="2026-06-01T09:03:05.000Z" />);
      expect(html).toBe('Now (the display refreshes)');
    }
  });

  it('says when no refresh is scheduled, and when the clock of the device is not synced', () => {
    expect(renderToStaticMarkup(<NextRefresh state="IDLE" nextRefreshAt={null} />)).toBe('Not scheduled');
    expect(renderToStaticMarkup(<NextRefresh state="WAITING" nextRefreshAt={null} />)).toBe('Scheduled (the device clock is not synced)');
  });
});
