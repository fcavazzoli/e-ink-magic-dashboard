import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { PASTEBOARD } from '@magicdashboard/types';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { choiceLabel } from '../forms/choice-widget';
import { formOf, type PickerField } from '../forms/form-schema';
import { DesignPreview } from './design-picker';
import type { DraftInstance, Layout } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * The toolbar of the selected widget [PROPOSED, ADR-0029], as the floating toolbar of a design
 * tool: a dark bar above the box of the widget on the canvas, with the settings that change its
 * look and the actions on it, so the user does not go to the inspector for them.
 *
 * - each field with `picker: 'preview'` (the layout, the border): a button with the name of the
 *   value, that opens a menu with a small drawing of the widget in each value;
 * - each other field of the first level with a short list of text values (at most 6), for example
 *   the headlines of each feed or the window of a change: a select;
 * - each switch field of the first level (for example "Show date" of the clock): a toggle button;
 * - "Data" for a widget with data: it shows the data section of the inspector and puts the focus
 *   on its first field (the provider), so a change of the data is one click from the canvas;
 * - Duplicate, Delete, and "All settings", which shows the configuration in the inspector.
 *
 * The inspector keeps all the fields: the toolbar is a shortcut, not a second form.
 */

/** The most values of a field that shows as a select in the toolbar. */
const MAX_CHOICES = 6;

/** A field of the configuration with a short list of text values, and the name of each value. */
type ChoiceField = { readonly name: string; readonly title: string; readonly values: readonly string[]; readonly labels: Readonly<Record<string, string>> };

/** The fields with a short list of text values that are not pickers: they show as a select. */
export const choiceFieldsOf = (widget: AnyWidget, pickers: readonly PickerField[]): ChoiceField[] => {
  const properties = formOf(widget.config).jsonSchema.properties ?? {};
  return Object.entries(properties).flatMap(([name, property]) => {
    if (typeof property !== 'object' || pickers.some((field) => field.name === name)) return [];
    const field = property as { enum?: unknown; title?: unknown; optionLabels?: unknown };
    if (!Array.isArray(field.enum) || field.enum.length < 2 || field.enum.length > MAX_CHOICES || !field.enum.every((value) => typeof value === 'string')) return [];
    const labels = typeof field.optionLabels === 'object' && field.optionLabels !== null ? (field.optionLabels as Record<string, string>) : {};
    return [{ name, title: typeof field.title === 'string' ? field.title : choiceLabel(name), values: field.enum as string[], labels }];
  });
};

/** A switch field of the configuration (a boolean), with its title and its description. */
type SwitchField = { readonly name: string; readonly title: string; readonly description: string | null };

/** The switch fields of the first level of the configuration: they show as toggle buttons. */
export const switchFieldsOf = (widget: AnyWidget): SwitchField[] => {
  const properties = formOf(widget.config).jsonSchema.properties ?? {};
  return Object.entries(properties).flatMap(([name, property]) => {
    if (typeof property !== 'object') return [];
    const field = property as { type?: unknown; title?: unknown; description?: unknown };
    if (field.type !== 'boolean') return [];
    return [{ name, title: typeof field.title === 'string' ? field.title : choiceLabel(name), description: typeof field.description === 'string' ? field.description : null }];
  });
};

/** The value of a field of the configuration, with the defaults of the widget. */
const valueOf = (widget: AnyWidget, instance: DraftInstance, name: string): unknown => {
  const parsed = widget.config.safeParse(instance.config);
  return parsed.success ? (parsed.data as Record<string, unknown>)[name] : undefined;
};

/** The place of the toolbar on the pasteboard: centered above the box, or under it when the box is at the top of the pasteboard. */
const placeOf = (layout: Layout): { left: number; top: number; below: boolean } => {
  const below = layout.y - PASTEBOARD.minY < 72;
  return {
    left: layout.x - PASTEBOARD.minX + layout.w / 2,
    top: below ? layout.y - PASTEBOARD.minY + layout.h + 12 : layout.y - PASTEBOARD.minY - 12,
    below,
  };
};

export function SelectionToolbar({ instance, widget, layout }: { instance: DraftInstance; widget: AnyWidget; layout: Layout }) {
  const { state, actions } = useDashboardEditor();
  const pickers = useMemo(() => formOf(widget.config).pickers, [widget]);
  const choices = useMemo(() => choiceFieldsOf(widget, pickers), [widget, pickers]);
  const switches = useMemo(() => switchFieldsOf(widget), [widget]);
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  const { key } = instance;
  const disabled = !state.editable;
  const place = placeOf(layout);
  const setField = (name: string, value: string) => {
    setOpen(null);
    actions.dispatch({ type: 'config', key, config: { ...instance.config, [name]: value } });
  };

  // A press outside the toolbar, or Escape, closes the open menu.
  useEffect(() => {
    if (open === null) return;
    const onPointerDown = (event: PointerEvent) => {
      if (bar.current !== null && !bar.current.contains(event.target as Node)) setOpen(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={bar}
      className={place.below ? 'selection-toolbar selection-toolbar-below' : 'selection-toolbar'}
      role="toolbar"
      aria-label={`${widget.name.en} toolbar`}
      style={{ left: place.left, top: place.top }}
      data-testid="selection-toolbar"
    >
      <span className="selection-toolbar-name">{widget.name.en}</span>
      {pickers.length + choices.length + switches.length > 0 ? <span className="selection-toolbar-divider" aria-hidden="true" /> : null}
      {pickers.map((field) => (
        <PickerMenu
          key={field.name}
          field={field}
          instance={instance}
          widget={widget}
          current={valueOf(widget, instance, field.name)}
          open={open === field.name}
          disabled={disabled}
          onToggle={() => setOpen(open === field.name ? null : field.name)}
          onSelect={(value) => setField(field.name, value)}
        />
      ))}
      {choices.map((field) => (
        <label key={field.name} className="toolbar-choice" title={field.title}>
          <span className="toolbar-choice-title">{field.title}</span>
          <select
            aria-label={field.title}
            value={String(valueOf(widget, instance, field.name) ?? '')}
            disabled={disabled}
            onChange={(event) => setField(field.name, event.currentTarget.value)}
          >
            {field.values.map((value) => (
              <option key={value} value={value}>
                {field.labels[value] ?? choiceLabel(value)}
              </option>
            ))}
          </select>
        </label>
      ))}
      {switches.map((field) => {
        const on = valueOf(widget, instance, field.name) === true;
        return (
          <button
            key={field.name}
            type="button"
            className={on ? 'toolbar-toggle toolbar-toggle-on' : 'toolbar-toggle'}
            aria-pressed={on}
            title={field.description ?? field.title}
            disabled={disabled}
            onClick={() => actions.dispatch({ type: 'config', key, config: { ...instance.config, [field.name]: !on } })}
          >
            <span className="toolbar-toggle-box" aria-hidden="true" />
            {field.title}
          </button>
        );
      })}
      {Object.keys(widget.data).length > 0 ? (
        <>
          <span className="selection-toolbar-divider" aria-hidden="true" />
          <button type="button" className="toolbar-text-button" onClick={() => revealInspectorSection('Data', true)}>
            Data
          </button>
        </>
      ) : null}
      <span className="selection-toolbar-divider" aria-hidden="true" />
      <button type="button" className="toolbar-icon" aria-label="Duplicate" title="Duplicate" disabled={disabled} onClick={() => actions.dispatch({ type: 'duplicate', key })}>
        <DuplicateIcon />
      </button>
      <button type="button" className="toolbar-icon" aria-label="Delete" title="Delete" disabled={disabled} onClick={() => actions.dispatch({ type: 'remove', key })}>
        <DeleteIcon />
      </button>
      <button
        type="button"
        className="toolbar-icon"
        aria-label="All settings"
        title="All settings"
        onClick={() => revealInspectorSection('Configuration', false) || revealInspectorSection('Data', false)}
      >
        <SettingsIcon />
      </button>
    </div>
  );
}

/**
 * Scrolls the inspector to its section `label`; with `focus`, puts the focus on the first field of
 * the section (without a second scroll). `false` when the inspector has no such section.
 */
function revealInspectorSection(label: 'Configuration' | 'Data', focus: boolean): boolean {
  const section = document.querySelector<HTMLElement>(`.inspector [aria-label="${label}"]`);
  if (section === null) return false;
  section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  if (focus) section.querySelector<HTMLElement>('select, input, button')?.focus({ preventScroll: true });
  return true;
}

/** A picker field as a button with the name of its value, and a menu with a drawing of each value. */
function PickerMenu({
  field,
  instance,
  widget,
  current,
  open,
  disabled,
  onToggle,
  onSelect,
}: {
  field: PickerField;
  instance: DraftInstance;
  widget: AnyWidget;
  current: unknown;
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onSelect: (value: string) => void;
}) {
  const { state, meta } = useDashboardEditor();
  const menuId = useId();
  const data = state.dataViews.get(instance.key)?.data;
  return (
    <div className="toolbar-picker">
      <button
        type="button"
        className="toolbar-picker-button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        disabled={disabled}
        onClick={onToggle}
      >
        <span className="toolbar-picker-title">{field.title}</span>
        <span>{choiceLabel(current ?? field.defaultValue)}</span>
        <ChevronIcon />
      </button>
      {open && data !== undefined ? (
        <div className="toolbar-menu" id={menuId} role="radiogroup" aria-label={field.title}>
          {field.values.map((value) => {
            const checked = value === current;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={checked}
                className={checked ? 'toolbar-menu-option toolbar-menu-option-checked' : 'toolbar-menu-option'}
                onClick={() => onSelect(value)}
              >
                <DesignPreview instance={{ ...instance, config: { ...instance.config, [field.name]: value } }} widget={widget} data={data} ctx={meta.ctx} width={96} height={60} />
                <span>{choiceLabel(value)}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const iconProps = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

function DuplicateIcon() {
  return (
    <svg {...iconProps}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 3.5v-.5a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h.5" />
    </svg>
  );
}

function DeleteIcon() {
  return (
    <svg {...iconProps}>
      <path d="M2.5 4.5h11M6.5 4.5v-2h3v2M4 4.5l.7 9h6.6l.7-9M6.8 7v4.5M9.2 7v4.5" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg {...iconProps}>
      <path d="M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7" />
      <circle cx="11" cy="4.5" r="1.5" />
      <circle cx="5" cy="11.5" r="1.5" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg {...iconProps} width={12} height={12}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}
