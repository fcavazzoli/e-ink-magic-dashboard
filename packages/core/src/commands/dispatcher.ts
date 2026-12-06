import { commandSchema } from '@magicdashboard/types';
import type { Command, CommandSource, DomainEvent, RedactedCommand } from '@magicdashboard/types';

/** The result of a dispatch [PROPOSED, ADR-0018]. The API (card 1.25) maps each code to an HTTP status. */
export type CommandResult = { ok: true } | { ok: false; code: 'unknown' | 'unconfirmed' | 'invalid' | 'failed'; message: string };

/** What a handler returns. Only the dispatcher gives `unknown` and `unconfirmed`. */
export type HandlerResult = { ok: true } | { ok: false; code: 'invalid' | 'failed'; message: string };

export type CommandType = Command['type'];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

/** The one implementation of a command (AGENTS.md rule 8). A throw or a rejection gives `failed`. */
export type CommandHandler<T extends CommandType> = (command: CommandOf<T>, source: CommandSource) => Promise<HandlerResult>;

/** The map type → handler. A type without a handler gives `unknown`. */
export type CommandHandlers = { readonly [T in CommandType]?: CommandHandler<T> };

/** What the dispatcher gives to `onHandlerError`: the type and the thrown value, never the command (it can hold a `psk`). */
export type HandlerError = { type: CommandType; error: unknown };

export type CommandDispatcherOptions = {
  handlers: CommandHandlers;
  /** Publishes `command.issued` on the bus of the server. */
  publish: (event: DomainEvent) => void;
  /** Called when a handler throws or rejects. The server logs it with the redacting logger. */
  onHandlerError: (report: HandlerError) => void;
};

/**
 * Accepts any input: the dispatcher is the edge for the API and the buttons. Assignable to the
 * `Dispatch` port of the device settings service (card 1.18).
 */
export type CommandDispatcher = (input: unknown, source: CommandSource) => Promise<CommandResult>;

/** A destructive command (INV-017) has the field `confirmed`; the dispatcher runs it only with `confirmed: true`. */
export type DestructiveCommand = Extract<Command, { confirmed: boolean }>;

/** `true` for a destructive command (INV-017): the commands that have the field `confirmed`. */
export const isDestructiveCommand = (command: Command): command is DestructiveCommand => 'confirmed' in command;

/**
 * The command without its secrets, for `command.issued` (INV-003): the wifi command becomes a new
 * object without `psk`; the other commands have no secret and are given as they are. Give it a
 * command that `commandSchema` parsed, so no key outside the contract is in it.
 */
export const redactCommand = (command: Command): RedactedCommand =>
  command.type === 'network.wifi.set' ? { type: command.type, ssid: command.ssid, confirmed: command.confirmed } : command;

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as { then?: unknown } | null | undefined)?.then === 'function';

/** Calls `fn` and ignores a throw or a rejection (`fn` can be async, although its type says `void`). */
const ignoreFailure = (fn: () => unknown): void => {
  try {
    const result = fn();
    if (isThenable(result)) result.then(undefined, () => undefined);
  } catch {
    // Ignored on purpose.
  }
};

const typeOf = (input: unknown): string | undefined => {
  if (typeof input !== 'object' || input === null) return undefined;
  const type: unknown = (input as { type?: unknown }).type;
  return typeof type === 'string' ? type : undefined;
};

/**
 * The command dispatcher of ADR-0005 (Command, C7): a function with a map type → handler.
 * The checks, in this order:
 * 1. An input that is not an object with a string `type` gives `invalid`.
 * 2. A type without a handler gives `unknown`. So the destructive commands are `unknown` until
 *    their handlers exist (AGENTS.md rule 14).
 * 3. An input that `commandSchema` rejects gives `invalid`. The message names only the fields,
 *    never a value.
 * 4. A destructive command (one with `confirmed`, INV-017) without `confirmed: true` gives
 *    `unconfirmed`, and the handler does not run.
 * 5. The handler runs. A throw or a rejection gives `failed` and goes to `onHandlerError`.
 *    A throw or a rejection of `onHandlerError` is ignored.
 * 6. Only when the handler gives `ok`, the dispatcher publishes `command.issued` with the
 *    redacted command (no `psk`) [PROPOSED, ADR-0018]. A throw of `publish` is ignored: the
 *    result stays `ok`, because the action is complete.
 * So `dispatch` never rejects.
 * The commands run one at a time, in the order of the calls, so two quick `dashboard.next` move
 * two dashboards [PROPOSED, ADR-0018]. A handler must not dispatch a command and wait for it.
 * No Singleton: the composition root makes one instance and injects it.
 */
export function createCommandDispatcher(options: CommandDispatcherOptions): CommandDispatcher {
  const { handlers, publish, onHandlerError } = options;
  let queue: Promise<unknown> = Promise.resolve();

  const run = async (input: unknown, source: CommandSource): Promise<CommandResult> => {
    const type = typeOf(input);
    if (type === undefined) return { ok: false, code: 'invalid', message: 'A command is an object with a string `type`' };
    // `hasOwn`: a key of `Object.prototype` (for example `toString`) is not a handler.
    const handler = Object.hasOwn(handlers, type) ? (handlers[type as CommandType] as CommandHandler<CommandType> | undefined) : undefined;
    if (handler === undefined) return { ok: false, code: 'unknown', message: 'No handler for this command type' };
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) {
      const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '(command)'))];
      return { ok: false, code: 'invalid', message: `Invalid command fields: ${fields.join(', ')}` };
    }
    const command = parsed.data;
    if (isDestructiveCommand(command) && command.confirmed !== true) {
      return { ok: false, code: 'unconfirmed', message: `${command.type} needs confirmed: true` };
    }
    let result: HandlerResult;
    try {
      result = await handler(command as CommandOf<CommandType>, source);
    } catch (error) {
      // A failing reporter must not change the result. Nothing else can receive its error.
      ignoreFailure(() => onHandlerError({ type: command.type, error }));
      return { ok: false, code: 'failed', message: `${command.type} failed` };
    }
    // The action is complete: a failing bus must not change the result.
    if (result.ok) ignoreFailure(() => publish({ type: 'command.issued', command: redactCommand(command), source }));
    return result;
  };

  return (input, source) => {
    const result = queue.then(() => run(input, source));
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}
