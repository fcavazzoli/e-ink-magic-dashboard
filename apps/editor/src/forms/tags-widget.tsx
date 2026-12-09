import type { WidgetProps } from '@rjsf/utils';
import { useState, type KeyboardEvent } from 'react';

/**
 * The meta of a list field that the editor shows as tags [PROPOSED, ADR-0028]: the Zod `.meta()`
 * of the field, copied into its JSON Schema. `input: 'tags'` selects this widget.
 *
 * - A list of fixed values (`items.enum`, for example the outlets of a news query): the selected
 *   values are tags, and a select adds one of the others, in the groups of `optionGroups` and with
 *   the names of `optionLabels`.
 * - A list of free texts (for example keywords): the texts are tags, a text field adds one (Enter
 *   or a comma), and `suggestions` are buttons that add a ready value with one click.
 */
type TagsSchema = {
  readonly maxItems?: number;
  readonly items?: { readonly enum?: readonly unknown[]; readonly minLength?: number; readonly maxLength?: number };
  readonly optionLabels?: Readonly<Record<string, string>>;
  readonly optionGroups?: Readonly<Record<string, readonly string[]>>;
  readonly suggestions?: readonly string[];
};

const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** The text of a tag with no space at the ends and with one space between words. */
const cleanTag = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** `true` when two texts are the same tag: no difference for capital letters and accents. */
const sameTag = (a: string, b: string): boolean => a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;

export function TagsWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, label, onChange, onBlur, onFocus } = props;
  const schema = props.schema as TagsSchema;
  const selected = textsOf(value);
  const [draft, setDraft] = useState('');
  const locked = disabled || readonly;
  const max = schema.maxItems ?? Number.POSITIVE_INFINITY;
  const full = selected.length >= max;
  const values = (schema.items?.enum ?? []).filter((item): item is string => typeof item === 'string');
  const fixed = values.length > 0;
  const labelOf = (item: string): string => schema.optionLabels?.[item] ?? item;

  const add = (item: string) => {
    if (locked || full || item === '' || selected.some((current) => sameTag(current, item))) return;
    onChange([...selected, item]);
  };
  const remove = (item: string) => {
    if (locked) return;
    onChange(selected.filter((current) => current !== item));
  };

  const minLength = schema.items?.minLength ?? 1;
  const maxLength = schema.items?.maxLength ?? 80;
  const addDraft = () => {
    const text = cleanTag(draft);
    if (text.length < minLength || text.length > maxLength) return;
    add(text);
    setDraft('');
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      // The form commits a text field on Enter: a tag is not a value of the form until it is added.
      event.preventDefault();
      event.stopPropagation();
      addDraft();
    } else if (event.key === 'Backspace' && draft === '' && selected.length > 0) {
      remove(selected[selected.length - 1]!);
    }
  };

  const remaining = values.filter((item) => !selected.includes(item));
  const grouped = Object.entries(schema.optionGroups ?? {})
    .map(([group, items]) => [group, items.filter((item) => remaining.includes(item))] as const)
    .filter(([, items]) => items.length > 0);
  const ungrouped = remaining.filter((item) => !grouped.some(([, items]) => items.includes(item)));
  const suggestions = (schema.suggestions ?? []).filter((item) => !selected.some((current) => sameTag(current, item)));

  return (
    <div className="tags" id={id} role="group" aria-label={label}>
      {selected.length > 0 ? (
        <ul className="tag-list">
          {selected.map((item) => (
            <li key={item} className="tag">
              <span>{fixed ? labelOf(item) : item}</span>
              <button type="button" className="tag-remove" disabled={locked} aria-label={`Remove ${fixed ? labelOf(item) : item}`} onClick={() => remove(item)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {fixed ? (
        <select
          className="tag-add"
          aria-label={`Add to ${label}`}
          value=""
          disabled={locked || full || remaining.length === 0}
          onChange={(event) => add(event.target.value)}
          onBlur={() => onBlur(id, selected)}
          onFocus={() => onFocus(id, selected)}
        >
          <option value="">{full ? `At most ${max}` : `Add…`}</option>
          {grouped.map(([group, items]) => (
            <optgroup key={group} label={group}>
              {items.map((item) => (
                <option key={item} value={item}>
                  {labelOf(item)}
                </option>
              ))}
            </optgroup>
          ))}
          {ungrouped.map((item) => (
            <option key={item} value={item}>
              {labelOf(item)}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input
            type="text"
            className="tag-input"
            aria-label={`Add to ${label}`}
            placeholder={full ? `At most ${max}` : 'Type and press Enter'}
            value={draft}
            maxLength={maxLength}
            disabled={locked || full}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => {
              addDraft();
              onBlur(id, selected);
            }}
            onFocus={() => onFocus(id, selected)}
          />
          {suggestions.length > 0 && !full ? (
            <div className="tag-suggestions" aria-label={`Suggestions for ${label}`}>
              {suggestions.map((item) => (
                <button key={item} type="button" className="tag-suggestion" disabled={locked} onClick={() => add(item)}>
                  + {item}
                </button>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
