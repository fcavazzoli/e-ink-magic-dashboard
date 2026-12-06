import { useId } from 'react';

import type { ProviderOption } from './provider-options';

/**
 * The provider selector of one binding (card 1.31): the installed providers of the capability of
 * the slot, then its example (mock) providers. A provider that the user cannot select now is a
 * disabled option, and its reason shows as text under the selector (a closed `select` does not
 * show the text of its options).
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
  const providers = options.filter((option) => option.group === 'providers');
  const examples = options.filter((option) => option.group === 'examples');
  const unavailable = options.filter((option) => option.disabledReason !== null);
  const hasNotes = unavailable.length > 0 || listError;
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
        value={value}
        disabled={disabled}
        aria-describedby={hasNotes ? notesId : undefined}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {providers.length > 0 ? <optgroup label="Providers">{providers.map(optionOf)}</optgroup> : null}
        <optgroup label="Examples">{examples.map(optionOf)}</optgroup>
      </select>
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
