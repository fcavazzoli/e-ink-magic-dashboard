import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { PASTEBOARD } from '@magicdashboard/types';
import { useId, useState } from 'react';
import type { z } from 'zod';

import { formOf } from '../forms/form-schema';
import { SchemaFormView } from '../forms/schema-form-view';
import { providerOptionsFor } from '../providers/provider-options';
import { ProviderSelect } from '../providers/provider-select';
import { PreviewPanel } from '../preview/preview-panel';
import { reasonOf, statusName, type SlotSource, type SlotView } from './data-states';
import { DesignPicker } from './design-picker';
import { GRID_CELL, defaultProviderOf, spansOf, type DraftInstance } from './document';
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
function NumberField({ label, unit, value, min, max, step = 1, onCommit }: { label: string; unit?: string; value: number; min: number; max: number; step?: number; onCommit: (value: number) => void }) {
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
      <label htmlFor={id}>
        {label}
        {unit === undefined ? null : <span className="field-unit"> ({unit})</span>}
      </label>
      <input
        id={id}
        type="number"
        value={draft ?? String(value)}
        min={min}
        max={max}
        step={step}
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
      <h3 className="inspector-section-title">Place and size</h3>
      {/* While the server saves, the document cannot change (see `editable`). */}
      <fieldset className="fields" disabled={!state.editable}>
      {/* As the position and size fields of a design tool: X and Y, then W and H, in px on the grid. */}
      <div className="layout-fields">
        <NumberField label="X" unit="px" value={layout.x} min={PASTEBOARD.minX} max={PASTEBOARD.maxX - layout.w} step={GRID_CELL} onCommit={(x) => dispatch({ type: 'move', key, x, y: layout.y })} />
        <NumberField label="Y" unit="px" value={layout.y} min={PASTEBOARD.minY} max={PASTEBOARD.maxY - layout.h} step={GRID_CELL} onCommit={(y) => dispatch({ type: 'move', key, x: layout.x, y })} />
        {widget === undefined ? null : (
          <>
            <NumberField label="W" unit="px" value={layout.w} min={spansOf(widget).cols.min * GRID_CELL} max={spansOf(widget).cols.max * GRID_CELL} step={GRID_CELL} onCommit={(w) => dispatch({ type: 'resize', key, widget, w, h: layout.h })} />
            <NumberField label="H" unit="px" value={layout.h} min={spansOf(widget).rows.min * GRID_CELL} max={spansOf(widget).rows.max * GRID_CELL} step={GRID_CELL} onCommit={(h) => dispatch({ type: 'resize', key, widget, w: layout.w, h })} />
          </>
        )}
      </div>
      <p className="muted field-hint">
        Snaps to the {GRID_CELL} px grid. On the panel, a widget never covers a different widget. Drag an edge or a corner on the canvas to resize.
      </p>
      <div className="field-buttons">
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
  const { state, actions, meta } = useDashboardEditor();
  const form = formOf(widget.config);
  if (form.empty) return null;
  const { key } = instance;
  const view = state.dataViews.get(key);
  return (
    <section className="form-section" aria-label="Configuration">
      <h3>Configuration</h3>
      {view === undefined
        ? null
        : form.pickers.map((field) => (
            <DesignPicker
              key={field.name}
              instance={instance}
              widget={widget}
              field={field}
              data={view.data}
              ctx={meta.ctx}
              disabled={!state.editable}
              onSelect={(value) => actions.dispatch({ type: 'config', key, config: { ...instance.config, [field.name]: value } })}
            />
          ))}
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
  const { state, actions, meta } = useDashboardEditor();
  const slots = Object.entries(widget.data);
  if (slots.length === 0) return null;
  const summary = state.dataViews.get(instance.key)?.summary ?? null;
  return (
    <section className="form-section" aria-label="Data">
      <h3>Data</h3>
      {summary?.status === 'not-available' ? (
        <p className="data-state data-state-not-available">
          Not available · {summary.reason}: the server does not draw this widget, so the device shows the “not available” tile.
        </p>
      ) : null}
      {slots.map(([name, slot]) => {
        const binding = instance.bindings[name];
        const bindings: { item: DraftBinding; index: number | null }[] =
          binding === undefined || binding === null ? [] : Array.isArray(binding) ? binding.map((item, index) => ({ item, index })) : [{ item: binding, index: null }];
        return (
          <div key={name} className="slot" role="group" aria-label={`Slot ${name}`}>
            <h4>
              {name} <span className="muted">({slot.capability.id})</span>
            </h4>
            {bindings.length === 0 ? <p className="muted">No provider: the slot is unbound.</p> : null}
            {bindings.map(({ item, index }) =>
              index === null ? (
                <BindingFields key="one" instance={instance} slot={name} index={index} binding={item} capabilityId={slot.capability.id} schema={slot.capability.query} />
              ) : (
                <div key={index} className="slot-item" role="group" aria-label={`${name} ${index + 1}`}>
                  <div className="slot-item-head">
                    <h5>
                      {name} {index + 1}
                    </h5>
                    <button
                      type="button"
                      disabled={!state.editable}
                      aria-label={`Remove ${name} ${index + 1}`}
                      onClick={() => actions.dispatch({ type: 'removeItem', key: instance.key, slot: name, index })}
                    >
                      Remove
                    </button>
                  </div>
                  <BindingFields instance={instance} slot={name} index={index} binding={item} capabilityId={slot.capability.id} schema={slot.capability.query} />
                </div>
              ),
            )}
            {slot.many ? (
              <div className="slot-add">
                <button
                  type="button"
                  disabled={!state.editable || (slot.max !== undefined && bindings.length >= slot.max)}
                  onClick={() => actions.dispatch({ type: 'addItem', key: instance.key, slot: name, widgetSlot: slot, providers: meta.providers })}
                >
                  Add {name}
                </button>
                <span className="muted">
                  {bindings.length}
                  {slot.max === undefined ? '' : ` of ${slot.max}`}
                </span>
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

const isMock = (providerId: string) => providerId.startsWith('mock:');

/** Why the canvas shows a local state for a binding, and what the user can do. `null` for a state of the server. */
const sourceNote = (source: SlotSource, providerId: string | null): string | null => {
  const mock = providerId !== null && isMock(providerId);
  switch (source) {
    case 'server':
      return null;
    case 'unsaved':
      return mock
        ? 'Not saved: the canvas shows the example data of the mock. Save the dashboard to see the state on the server.'
        : 'Not saved: save the dashboard so that the server requests this data.';
    case 'inactive':
      return `This dashboard is not active: the server requests data only for the active dashboard.${mock ? ' The canvas shows the example data of the mock.' : ''}`;
    case 'no-server-state':
      return 'The editor has no state from the server for this data now.';
  }
};

/** The text of a state: its name, and for `error` and `stale` the reason (the code of the error, or `expired`). */
const stateText = (view: SlotView): string => {
  const { state } = view;
  const reason = reasonOf(state);
  if (state.status === 'error') return `Error · ${reason}: ${state.error.message}`;
  if (state.status === 'stale') {
    const detail = state.lastError === undefined ? 'the data is older than the widget allows' : `the last request failed: ${state.lastError.message}`;
    return `Stale · ${reason} (${detail})`;
  }
  if (state.status === 'loading') return 'Loading: the server has no data for this binding yet.';
  if (state.status === 'unbound') return 'Unbound: no provider gives this data now.';
  return statusName(state);
};

/**
 * A mock provider gives the fixed example data of the capability and does not use the query: a
 * query of ETH with a mock still shows the BTC example. The note says so, and names the real
 * provider to select when the server has one that needs no credential.
 */
function MockNote({ providerId, capabilityId }: { providerId: string; capabilityId: string }) {
  const { meta } = useDashboardEditor();
  if (!isMock(providerId)) return null;
  const realId = defaultProviderOf(capabilityId, meta.providers);
  const real = realId === null ? undefined : meta.providers?.find((provider) => provider.id === realId);
  return (
    <p className="muted" role="note">
      Example provider: it shows fixed example data and does not use the query.
      {real === undefined ? null : ` Select “${real.name.en}” to show real data.`}
    </p>
  );
}

/** The state of the data of one binding (card 1.33), with its reason and its source. */
function DataState({ view, providerId, label }: { view: SlotView; providerId: string | null; label: string }) {
  const note = sourceNote(view.source, providerId);
  return (
    // A group, not a live region: each new answer of the server draws this text again.
    <div className={`data-state data-state-${view.state.status}`} role="group" aria-label={label} data-source={view.source}>
      <p className="data-state-text">{stateText(view)}</p>
      {note === null ? <p className="muted">State on the server.</p> : <p className="muted">{note}</p>}
    </div>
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
  const slotView = state.dataViews.get(key)?.slots[slot];
  const view = Array.isArray(slotView) ? (slotView as readonly SlotView[])[index ?? 0] : (slotView as SlotView | undefined);
  return (
    <div className="binding">
      {view === undefined ? null : <DataState view={view} providerId={binding.providerId} label={`Data state of ${index === null ? slot : `${slot} ${index + 1}`}`} />}
      <ProviderSelect
        options={providerOptionsFor(capabilityId, meta.providers, binding.providerId)}
        value={binding.providerId}
        disabled={!state.editable}
        listError={meta.providersError}
        onChange={(providerId) => actions.dispatch({ type: 'provider', key, slot, index, providerId })}
      />
      <MockNote providerId={binding.providerId} capabilityId={capabilityId} />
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
      {instance === undefined ? (
        <div className="inspector-empty">
          <h2>Properties</h2>
          <p className="muted">Select a widget on the canvas or in the layers list to change its place, its settings and its data.</p>
          <p className="muted">The panel shows only the widgets inside its frame. Put a widget beside the frame to keep it for later.</p>
        </div>
      ) : <InstanceFields key={instance.key} instance={instance} />}
      {/* The server preview stays at the end in both cases, so an edit and its preview are on one panel. */}
      <div className="inspector-preview">
        <PreviewPanel />
      </div>
    </aside>
  );
}
