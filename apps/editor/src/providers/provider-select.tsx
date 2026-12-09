import { useId } from 'react';

import { choiceLabel } from '../forms/choice-widget';

import type { ProviderOption } from './provider-options';

/**
 * The provider selector of one binding (card 1.31): the installed providers of the capability of
 * the slot, then one "Example data" choice for its example (mock) providers. When the binding uses
 * an example provider, its variant (full, minimal, error, slow) is a segmented control under the
 * selector: the variants are one choice with four forms, not four providers. A provider that the
 * user cannot select now is a disabled option, and its reason shows as text under the selector
 * (a closed `select` does not show the text of its options).
 */
export function ProviderSelect({
  options,
  value,
  disabled,
  listError,
  onChange,
}: {
  options: readonly ProviderOption[];
  value: string;
  disabled: boolean;
  /** The list of the server could not load: only the examples show. */
  listError: boolean;
  onChange: (providerId: string) => void;
}) {
  const id = useId();
  const notesId = useId();
  const variantsId = useId();
  const providers = options.filter((option) => option.group === 'providers');
  const examples = options.filter((option) => option.group === 'examples');
  const unavailable = options.filter((option) => option.disabledReason !== null);
  const hasNotes = unavailable.length > 0 || listError;
  const example = examples.find((option) => option.id === value);
  // All the variants are one option of the select: its value is the first variant (full).
  const exampleValue = examples[0]?.id ?? '';
  const optionOf = (option: ProviderOption) => (
    <option key={option.id} value={option.id} disabled={option.disabledReason !== null}>
      {option.disabledReason === null ? option.label : `${option.label} (not available)`}
    </option>
  );
  return (
    <div className="field provider-field">
      <label htmlFor={id}>Provider</label>
      <select
        id={id}
        value={example === undefined ? value : exampleValue}
        disabled={disabled}
        aria-describedby={hasNotes ? notesId : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {providers.length > 0 ? <optgroup label="Providers">{providers.map(optionOf)}</optgroup> : null}
        {examples.length > 0 ? <option value={exampleValue}>Example data</option> : null}
      </select>
      {example === undefined ? null : (
        <div className="segmented provider-variants" role="radiogroup" aria-label="Example data">
          {examples.map((option) => {
            const checked = option.id === value;
            return (
              <label key={option.id} className={checked ? 'segment segment-checked' : 'segment'} title={option.label}>
                <input
                  type="radio"
                  name={variantsId}
                  value={option.id}
                  checked={checked}
                  disabled={disabled}
                  onChange={() => onChange(option.id)}
                />
                <span>{choiceLabel(option.variant ?? option.label)}</span>
              </label>
            );
          })}
        </div>
      )}
      {hasNotes ? (
        <ul id={notesId} className="provider-notes">
          {listError ? <li>The editor could not read the list of providers: only the examples show.</li> : null}
          {unavailable.map((option) => (
            <li key={option.id}>
              {option.label}: {option.disabledReason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
