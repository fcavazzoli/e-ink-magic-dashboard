/**
 * A store file that the server cannot use: not valid JSON, an invalid shape, a format or
 * schema version newer than the code, or a migration that fails. Start-up stops with this
 * error. The store never resets the data silently. `file` is the absolute path of the file.
 */
export class StoreError extends Error {
  readonly file: string;

  constructor(file: string, message: string, options?: { cause?: unknown }) {
    super(`Store file ${file}: ${message}`, options);
    this.name = 'StoreError';
    this.file = file;
  }
}
