/**
 * The HTTP client of the editor for the API of the server (card 1.25). Each failure is an
 * `ApiError` with a `code` that the user sees: the `code` and `message` of the error body of the
 * API (`{ code, message, issues? }`, ADR-0018 row "API error and response bodies"), or `network`
 * when the server does not answer.
 */

export class ApiError extends Error {
  /** The HTTP status, or 0 when no response came. */
  readonly status: number;
  readonly code: string;
  readonly issues: readonly unknown[] | undefined;

  constructor(status: number, code: string, message: string, issues?: readonly unknown[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

export type ApiClient = {
  get<T>(path: string): Promise<T>;
  /** A mutation: always with `Content-Type: application/json` (the API gives 415 without it). */
  send<T>(method: 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T>;
};

type ErrorBody = { code: string; message: string; issues?: readonly unknown[] };

const isErrorBody = (value: unknown): value is ErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { code?: unknown }).code === 'string' &&
  typeof (value as { message?: unknown }).message === 'string';

const readJson = async (response: Response): Promise<unknown> => {
  const text = await response.text();
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

export function createApiClient(options: { fetch: typeof fetch }): ApiClient {
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const init: RequestInit = { method, headers: { accept: 'application/json' } };
    if (method !== 'GET') {
      init.headers = { accept: 'application/json', 'content-type': 'application/json' };
      if (body !== undefined) init.body = JSON.stringify(body);
    }
    let response: Response;
    try {
      response = await options.fetch(path, init);
    } catch {
      throw new ApiError(0, 'network', 'The server does not answer. Make sure that the device is on and on the network.');
    }
    const json = await readJson(response);
    if (!response.ok) {
      if (isErrorBody(json)) throw new ApiError(response.status, json.code, json.message, json.issues);
      throw new ApiError(response.status, `http_${response.status}`, `The server answered with the status ${response.status}.`);
    }
    return json as T;
  };
  return {
    get: (path) => request('GET', path),
    send: (method, path, body) => request(method, path, body),
  };
}
