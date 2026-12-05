// @magicdashboard/display, entry "./adapters" (server only, ADR-0012): the adapters that
// touch a file or a device. Only the server composition root imports this entry; the editor
// and the `pnpm render` CLI never do (lint, card 1.4). Future work: the `/dev/fb0` and SPI
// adapters.
export { createFileAdapter, fileDevice } from './file/index.js';
export type { FileAdapterFs, FileDeviceOptions, WritableFile } from './file/index.js';
