import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { useId, useState } from 'react';
import type { z } from 'zod';

import { formOf } from '../forms/form-schema';
import { SchemaFormView } from '../forms/schema-form-view';
import { providerOptionsFor } from '../providers/provider-options';
import { ProviderSelect } from '../providers/provider-select';
import { MAX_LAYER, MIN_LAYER, type DraftInstance } from './document';
import { useDashboardEditor } from './editor-context';

/** One binding as the editor document has it: the input type of the write body of `@magicdashboard/types`. */
type DraftBinding = Exclude<NonNullable<DraftInstance['bindings'][string]>, readonly unknown[]>;

/**
 * A number field that changes the document when the user leaves it or presses Enter: one
 * history entry for each value, not one for each key. While the user types, the field shows the
 * typed text; after each commit it shows the value of the document again. So a value that the
 * document clamps or rounds (or rejects) shows as the value that the layout really has, and a
 * value that changed in a different way (a drag, an undo) shows at once.
 */
function NumberField({ label, value, min, max, onCommit }: { label: string; value: number; min: number; max: number; onCommit: (value: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const next = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(next) && next !== value) onCommit(next);
    setDraft(null);
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        value={draft ?? String(value)}
        min={min}
        max={max}
        step={1}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
      />
    </div>
  );
}

function InstanceFields({ instance }: { instance: DraftInstance }) {
  const { state, actions, meta } = useDashboardEditor();
  const widget = meta.widgetOf(instance.widgetType);
  const { layout, key } = instance;
  const { dispatch } = actions;
  return (
    <>
      <h2>{widget?.name.en ?? instance.widgetType}</h2>
      {/* While the server saves, the document cannot change (see `editable`). */}
      <fieldset className="fields" disabled={!state.editable}>
      <NumberField label="X" value={layout.x} min={0} max={800} onCommit={(x) => dispatch({ type: 'move', key, x, y: layout.y })} />
      <NumberField label="Y" value={layout.y} min={0} max={480} onCommit={(y) => dispatch({ type: 'move', key, x: layout.x, y })} />
      {widget === undefined ? null : (
        <>
          <NumberField label="Width" value={layout.w} min={widget.size.min.w} max={widget.size.max.w} onCommit={(w) => dispatch({ type: 'resize', key, widget, w, h: layout.h })} />
          <NumberField label="Height" value={layout.h} min={widget.size.min.h} max={widget.size.max.h} onCommit={(h) => dispatch({ type: 'resize', key, widget, w: layout.w, h })} />
        </>
      )}
      <NumberField label="Layer" value={layout.zIndex} min={MIN_LAYER} max={MAX_LAYER} onCommit={(zIndex) => dispatch({ type: 'layer', key, zIndex })} />
      <div className="field-buttons">
        <button type="button" onClick={() => dispatch({ type: 'layer', key, zIndex: layout.zIndex + 1 })} disabled={layout.zIndex >= MAX_LAYER}>
          Bring forward
        </button>
        <button type="button" onClick={() => dispatch({ type: 'layer', key, zIndex: layout.zIndex - 1 })} disabled={layout.zIndex <= MIN_LAYER}>
          Send backward
        </button>
        <button type="button" onClick={() => dispatch({ type: 'remove', key })}>
          Remove
        </button>
      </div>
      </fieldset>
      {widget === undefined ? null : (
        <>
          <ConfigSection instance={instance} widget={widget} />
          <DataSection instance={instance} widget={widget} />
        </>
      )}
    </>
  );
}

/** The configuration form of the widget (`config` of the widget, card 1.30). No section for a widget with no configuration. */
function ConfigSection({ instance, widget }: { instance: DraftInstance; widget: AnyWidget }) {
  const { state, actions } = useDashboardEditor();
  if (formOf(widget.config).empty) return null;
  const { key } = instance;
  return (
    <section className="form-section" aria-label="Configuration">
      <h3>Configuration</h3>
      <SchemaFormView
        idPrefix={`config-${key}`}
        schema={widget.config}
        value={instance.config}
        disabled={!state.editable}
        onCommit={(config) => actions.dispatch({ type: 'config', key, config })}
        onValidity={(valid) => actions.setFormValidity(`config:${key}`, valid)}
      />
    </section>
  );
}

/**
 * The binding of each slot: its provider (card 1.31) and the form of its query (the `query` of the
 * capability, card 1.30). A new slot is bound to the mock of its capability (card 1.29), so the
 * user can edit the query before a provider is selected. An unbound slot stays unbound.
 */
function DataSection({ instance, widget }: { instance: DraftInstance; widget: AnyWidget }) {
  const slots = Object.entries(widget.data);
  if (slots.length === 0) return null;
  return (
    <section className="form-section" aria-label="Data">
      <h3>Data</h3>
      {slots.map(([name, slot]) => {
        const binding = instance.bindings[name];
        const bindings: { item: DraftBinding; index: number | null }[] =
          binding === undefined || binding === null ? [] : Array.isArray(binding) ? binding.map((item, index) => ({ item, index })) : [{ item: binding, index: null }];
        return (
          <div key={name} className="slot" role="group" aria-label={`Slot ${name}`}>
            <h4>
              {name} <span className="muted">({slot.capability.id})</span>
            </h4>
            {bindings.length === 0 ? <p className="muted">No provider.</p> : null}
            {bindings.map(({ item, index }) => (
              <BindingFields key={index ?? 'one'} instance={instance} slot={name} index={index} binding={item} capabilityId={slot.capability.id} schema={slot.capability.query} />
            ))}
          </div>
        );
      })}
    </section>
  );
}

function BindingFields({
  instance,
  slot,
  index,
  binding,
  capabilityId,
  schema,
}: {
  instance: DraftInstance;
  slot: string;
  index: number | null;
  binding: DraftBinding;
  capabilityId: string;
  schema: z.ZodType;
}) {
  const { state, actions, meta } = useDashboardEditor();
  const { key } = instance;
  // A slot name can have any character: a key from a list has no collision (slot "a-0" and item 0
  // of slot "a" are two keys), and the ids of the fields come from useId.
  const formKey = JSON.stringify(['query', key, slot, index]);
  const idPrefix = `query${useId()}`;
  return (
    <div className="binding">
      <ProviderSelect
        options={providerOptionsFor(capabilityId, meta.providers, binding.providerId)}
        value={binding.providerId}
        disabled={!state.editable}
        listError={meta.providersError}
        onChange={(providerId) => actions.dispatch({ type: 'provider', key, slot, index, providerId })}
      />
      {formOf(schema).empty ? (
        <p className="muted">This data has no query.</p>
      ) : (
        <SchemaFormView
          idPrefix={idPrefix}
          schema={schema}
          value={binding.query}
          disabled={!state.editable}
          onCommit={(query) => actions.dispatch({ type: 'query', key, slot, index, query })}
          onValidity={(valid) => actions.setFormValidity(formKey, valid)}
        />
      )}
    </div>
  );
}

/** The fields of the selected widget: layout and layer, the configuration form and the query form of each slot. */
export function Inspector() {
  const { state } = useDashboardEditor();
  const instance = state.document.widgets.find((candidate) => candidate.key === state.selected);
  return (
    <aside className="inspector" aria-label="Selected widget">
      {instance === undefined ? <p className="muted">Select a widget on the canvas.</p> : <InstanceFields key={instance.key} instance={instance} />}
    </aside>
  );
}
