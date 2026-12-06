import type { FastifyBaseLogger } from 'fastify';

import type { LogLevel, Logger } from '../logger/logger.js';

/**
 * The redacting `Logger` of the server as the `loggerInstance` of Fastify (card 1.25)
 * [PROPOSED, ADR-0018]. Fastify gets only this wrapper, never the raw pino instance: each line
 * goes through the redaction of `createLogger` (fields, message, errors), a `req` field goes
 * through `serializeRequest` (no body, a closed list of headers, no query values) and a `res`
 * field keeps only `statusCode`. A child logger (Fastify makes one for each request, with
 * `reqId`) is a child of the wrapper, so its bindings are redacted too. The options of `child`
 * (serializers, a level for a route) are ignored: the server serializers always apply.
 */
export function toFastifyLogger(logger: Logger, level: LogLevel): FastifyBaseLogger {
  const silent = () => undefined;
  const adapter = {
    level,
    trace: logger.trace,
    debug: logger.debug,
    info: logger.info,
    warn: logger.warn,
    error: logger.error,
    fatal: logger.fatal,
    silent,
    child: (bindings: Record<string, unknown>) => toFastifyLogger(logger.child(bindings), level),
  };
  // Our `LogFn` has the call shapes that Fastify uses (`(fields, message)`, `(message)`); the
  // pino type also lists generic overloads that Fastify does not call.
  return adapter as unknown as FastifyBaseLogger;
}
