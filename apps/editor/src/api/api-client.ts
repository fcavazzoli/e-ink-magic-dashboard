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
  /**
   * A `POST` with a JSON body whose answer is an image (the server preview, card 1.32). An error
   * answer is an `ApiError` as for `send`; a `2xx` answer that is not an image (for example a
   * page of a proxy) is an `ApiError` with the code `not_image`.
   */
  sendForImage(path: string, body: unknown): Promise<Blob>;
};

type ErrorBody = { code: string; message: string; issues?: readonly unknown[] };

const isErrorBody = (value: unknown): value is ErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { code?: unknown }).code === 'string' &&
  typeof (value as { message?: unknown }).message === 'string';

const networkError = () => new ApiError(0, 'network', 'The server does not answer. Make sure that the device is on and on the network.');

/** The JSON of the body, or `undefined` when it is empty or not JSON. A body that stops while it is read is a `network` error. */
const readJson = async (response: Response): Promise<unknown> => {
  let text: string;
  try {
    text = await response.text();
  } catch {
    throw networkError();
  }
  if (text === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

export function createApiClient(options: { fetch: typeof fetch }): ApiClient {
  /** The response of a `2xx` status; any other status, or no response, is an `ApiError`. */
  const exchange = async (method: string, path: string, accept: string, body?: unknown): Promise<Response> => {
    const init: RequestInit = { method, headers: { accept } };
    // A DELETE without a body has no Content-Type: the server rejects an empty JSON body.
    if (method !== 'GET' && !(method === 'DELETE' && body === undefined)) {
      init.headers = { accept, 'content-type': 'application/json' };
      if (body !== undefined) init.body = JSON.stringify(body);
    }
    let response: Response;
    try {
      response = await options.fetch(path, init);
    } catch {
      throw networkError();
    }
    if (!response.ok) {
      // An error body that stops while it is read still gives the error of the status.
      const json = await readJson(response).catch(() => undefined);
      if (isErrorBody(json)) throw new ApiError(response.status, json.code, json.message, json.issues);
      throw new ApiError(response.status, `http_${response.status}`, `The server answered with the status ${response.status}.`);
    }
    return response;
  };
  const request = async <T>(method: string, path: string, body?: unknown): Promise<T> =>
    (await readJson(await exchange(method, path, 'application/json', body))) as T;
  return {
    get: (path) => request('GET', path),
    send: (method, path, body) => request(method, path, body),
    sendForImage: async (path, body) => {
      const response = await exchange('POST', path, 'image/png, application/json', body);
      const type = response.headers.get('content-type') ?? '';
      if (!type.startsWith('image/')) {
        // Close the body that the editor does not read (for example a page of a proxy).
        response.body?.cancel().catch(() => undefined);
        throw new ApiError(response.status, 'not_image', 'The server did not answer with an image.');
      }
      try {
        return await response.blob();
      } catch {
        throw networkError();
      }
    },
  };
}
