// @magicdashboard/display, entry "./adapters" (server only, ADR-0012): the adapters that
// touch a file or a device. Only the server composition root imports this entry; the editor
// and the `pnpm render` CLI never do (lint, card 1.4). The HAT (E) adapter runs the official
// Python driver through a helper process (card 3.2, ADR-0021).
export { createFileAdapter, fileDevice } from './file/index.js';
export type { FileAdapterFs, FileDeviceOptions, WritableFile } from './file/index.js';
export { HAT_E_DEFAULTS, HAT_E_FRAME_BYTES, HAT_E_HELPER_PATH, HatEHelperError, createHatEAdapter, hatEDevice, hatEFailureOf } from './hat-e/index.js';
export type { HatEAdapterOptions } from './hat-e/index.js';
export type { HatEFailure, PowerState } from './hat-e/exit-codes.js';
export type { HelperRequest, HelperResult, HelperRunner } from './hat-e/runner.js';
