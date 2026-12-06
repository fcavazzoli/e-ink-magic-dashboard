/**
 * The undo history of the editor: a list of immutable documents (architecture §6, "Editing").
 * One user action (a drag, a resize, a value in a field) is one entry. At most `HISTORY_LIMIT`
 * older documents stay [PROPOSED, ADR-0018, row "Editor canvas"].
 */
export const HISTORY_LIMIT = 100;

export type History<T> = {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
};

export const startHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Adds `next` after the present document. The same document adds no entry. A new change removes the redo entries. */
export const commit = <T>(history: History<T>, next: T): History<T> =>
  next === history.present ? history : { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [] };

export const undo = <T>(history: History<T>): History<T> => {
  const previous = history.past.at(-1);
  if (history.past.length === 0) return history;
  return { past: history.past.slice(0, -1), present: previous as T, future: [history.present, ...history.future] };
};

export const redo = <T>(history: History<T>): History<T> => {
  const [next, ...rest] = history.future;
  if (history.future.length === 0) return history;
  return { past: [...history.past, history.present], present: next as T, future: rest };
};

export const canUndo = (history: History<unknown>): boolean => history.past.length > 0;
export const canRedo = (history: History<unknown>): boolean => history.future.length > 0;
