import { ApiError, type ApiClient } from '../api/api-client';

/**
 * The server preview of the dashboard editor (card 1.32) [PROPOSED, ADR-0018, row "Editor server
 * preview"]. The editor sends the document as it is now (also unsaved) to
 * `POST /api/dashboards/:id/preview?profile=<file|hat-e>` and shows the PNG of the answer through a
 * `blob:` URL (the strict CSP allows `img-src blob:`). The controller owns each URL that it makes:
 * it revokes the URL of the previous image when a new image replaces it, and when the panel
 * closes.
 */

/** The image of the last successful preview. */
export type PreviewImage = {
  /** A `blob:` URL of the PNG. */
  readonly url: string;
  /** The JSON of the body that the server rendered: the panel compares it with the document of now. */
  readonly body: string;
  /** The profile of the image: the panel compares it with the profile that the user selected. */
  readonly profile: PreviewProfile;
};

export type PreviewState = {
  readonly image: PreviewImage | null;
  readonly request:
    | { readonly status: 'idle' }
    | { readonly status: 'loading' }
    /** `body`: the JSON of the body of the failed request: the panel shows the error only while the document is the same. */
    | { readonly status: 'error'; readonly error: ApiError; readonly body: string; readonly profile: PreviewProfile };
};

export type ObjectUrls = {
  create(blob: Blob): string;
  revoke(url: string): void;
};

export type PreviewController = {
  state(): PreviewState;
  subscribe(listener: () => void): () => void;
  /** Requests the preview of `body` (the write body of the document). Only the answer of the last request shows. */
  request(dashboardId: string, body: unknown, profile: PreviewProfile): Promise<void>;
  /**
   * The panel is on the screen: the result closes it (it revokes the URL and drops the image).
   * An answer that comes while the panel is closed makes no URL.
   */
  attach(): () => void;
};

/**
 * The profiles of the preview: `file` (free RGB) and `hat-e` (the frame quantized to the 6 colors
 * of the HAT (E), each painted with its measured color; card 1.32).
 */
export const PREVIEW_PROFILES = ['file', 'hat-e'] as const;
export type PreviewProfile = (typeof PREVIEW_PROFILES)[number];

export const previewPath = (dashboardId: string, profile: PreviewProfile): string =>
  `/api/dashboards/${encodeURIComponent(dashboardId)}/preview?profile=${profile}`;

const IDLE: PreviewState = { image: null, request: { status: 'idle' } };

const toApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : new ApiError(0, 'unknown', 'The editor could not read the answer of the server.');

export function createPreviewController(deps: { client: Pick<ApiClient, 'sendForImage'>; urls: ObjectUrls }): PreviewController {
  let state: PreviewState = IDLE;
  let latest = 0;
  let attached = 0;
  const listeners = new Set<() => void>();
  const set = (next: PreviewState) => {
    state = next;
    for (const listener of listeners) listener();
  };

  return {
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    request: async (dashboardId, body, profile) => {
      latest += 1;
      const id = latest;
      const json = JSON.stringify(body);
      set({ ...state, request: { status: 'loading' } });
      let blob: Blob;
      try {
        blob = await deps.client.sendForImage(previewPath(dashboardId, profile), body);
      } catch (error) {
        if (id === latest && attached > 0) set({ ...state, request: { status: 'error', error: toApiError(error), body: json, profile } });
        return;
      }
      // An older answer never replaces a newer one, and a closed panel keeps no URL.
      if (id !== latest || attached === 0) return;
      const previous = state.image;
      const image: PreviewImage = { url: deps.urls.create(blob), body: json, profile };
      set({ image, request: { status: 'idle' } });
      if (previous !== null) deps.urls.revoke(previous.url);
    },
    attach: () => {
      attached += 1;
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        attached -= 1;
        if (attached > 0) return;
        // Ignore an answer that is still on its way.
        latest += 1;
        const previous = state.image;
        set(IDLE);
        if (previous !== null) deps.urls.revoke(previous.url);
      };
    },
  };
}
