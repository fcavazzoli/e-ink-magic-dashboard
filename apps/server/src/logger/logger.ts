import type { Clock } from '@magicdashboard/types';
import { pino, type DestinationStream, type LevelWithSilent, type Logger as PinoLogger } from 'pino';
import { createRedactor, type RedactorOptions } from './redact.js';
import { serializeRequest, type RequestLike } from './request-serializer.js';

export type LogLevel = Exclude<LevelWithSilent, 'silent'> | 'silent';

/** The fields of a log line. `err` is an error or any thrown value; `req` is an HTTP request. */
export type LogFields = Record<string, unknown>;

/** `formatValues` fill `%s`, `%d`, `%o`, ... of the message (pino); the result is redacted. */
export type LogFn = {
  (message: string, ...formatValues: unknown[]): void;
  (fields: LogFields | Error, message?: string, ...formatValues: unknown[]): void;
};

/**
 * The logger of the server. No Singleton: the composition root (card 1.24) makes one and injects
 * it. A module adds its ids with `child`: for example `logger.child({ jobId })` (card 1.21) or
 * `logger.child({ renderId })` (card 1.22b); each line of the child has them.
 */
export interface Logger {
  trace: LogFn;
  debug: LogFn;
  info: LogFn;
  warn: LogFn;
  error: LogFn;
  fatal: LogFn;
  child(bindings: LogFields): Logger;
}

export type LoggerOptions = RedactorOptions & {
  /** The `time` of each line comes from `wallNow()` (AGENTS.md rule 13: no direct `Date`). */
  clock: Pick<Clock, 'wallNow'>;
  /** Default: `info`. */
  level?: LogLevel;
  /**
   * Where the JSON lines go. Default: stdout with synchronous writes in the main thread (pino
   * `destination`, no transport, no worker thread: the Pi 2 has 1 GB, and journald reads stdout).
   */
  destination?: DestinationStream;
};

/**
 * Makes a pino logger whose output is redacted (AGENTS.md rule 9) [PROPOSED, ADR-0018, card 1.16].
 * The redaction covers the fields of each line, the message, the bindings of child loggers,
 * errors (with their causes) and the `req` field (with `serializeRequest`: never a body).
 */
export function createLogger(options: LoggerOptions): Logger {
  const { redact, redactText } = createRedactor(
    options.sensitiveKeys === undefined ? {} : { sensitiveKeys: options.sensitiveKeys },
  );

  // An `Error` given as the first argument: pino would take the raw `message` as the message
  // of the line. Give pino the error as `err` with an explicit message.
  const redactFields = (fields: LogFields): LogFields => {
    const { req, res, ...rest } = fields;
    const out = redact(rest) as LogFields;
    if (req !== null && typeof req === 'object') out['req'] = serializeRequest(req as RequestLike);
    else if (req !== undefined) out['req'] = redact(req);
    if (res !== null && typeof res === 'object') {
      // Only the status code of a response object: never its headers (`Set-Cookie`) or body.
      const statusCode = (res as { statusCode?: unknown }).statusCode;
      if (typeof statusCode === 'number') out['res'] = { statusCode };
    } else if (res !== undefined) out['res'] = redact(res);
    return out;
  };

  const logger = pino(
    {
      level: options.level ?? 'info',
      timestamp: () => `,"time":"${options.clock.wallNow().toISOString()}"`,
      formatters: {
        // Runs on the fields of each line, before pino serializes them.
        log: (fields) => redactFields(fields),
      },
      serializers: {
        // pino runs the serializers after `formatters.log`: `err` is already a redacted plain
        // object. This replaces the default error serializer of pino, which would read it again.
        err: (value: unknown) => value,
        // The message after pino formats it (also a message that pino takes from an error).
        msg: (value: unknown) => (typeof value === 'string' ? redactText(value) : redact(value)),
      },
      hooks: {
        logMethod(args, method) {
          const [first, ...rest] = args as unknown[];
          if (first instanceof Error) {
            // The values for `%s`, `%d`, ... of the message stay: pino formats them, and the
            // `msg` serializer redacts the result.
            const message = typeof rest[0] === 'string' ? [rest[0], ...rest.slice(1)] : [first.message];
            method.apply(this, [{ err: first }, ...message] as never);
            return;
          }
          method.apply(this, args);
        },
      },
    },
    options.destination ?? pino.destination({ fd: 1, sync: true }),
  );
  // pino does not run `formatters.bindings` for a child logger: redact the bindings here, with
  // the same rules as the fields of a line (also `req` and `res`).
  const wrap = (instance: PinoLogger): Logger => ({
    trace: instance.trace.bind(instance),
    debug: instance.debug.bind(instance),
    info: instance.info.bind(instance),
    warn: instance.warn.bind(instance),
    error: instance.error.bind(instance),
    fatal: instance.fatal.bind(instance),
    child: (bindings) => wrap(instance.child(redactFields(bindings))),
  });
  return wrap(logger);
}
