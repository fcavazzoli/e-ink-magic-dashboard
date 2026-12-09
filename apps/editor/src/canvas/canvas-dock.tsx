import { useDraggable } from '@dnd-kit/core';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { useEffect } from 'react';

import { paletteDragId, useCanvasTool, usePaletteDrag, type CanvasTool } from './canvas';
import { defaultSizeOf } from './document';
import { useDashboardEditor } from './editor-context';

/**
 * The dock of the canvas [PROPOSED, ADR-0029], as the tool dock of a design tool: a bar that
 * floats at the bottom of the canvas, with the tools of the canvas on the left and the widgets
 * that the user can add on the right (ADR-0026).
 *
 * - Select (V): select, move and resize the widgets.
 * - Hand (H): move the view of the canvas with a drag.
 * - A widget: drag it onto the canvas (the drop puts the center of the widget under the pointer,
 *   on the panel or beside it), or click it (or press Enter on it) to add the widget at the first
 *   free place of the panel, or beside the frame when the panel is full.
 */
export function CanvasDock() {
  const { meta } = useDashboardEditor();
  const { tool, setTool } = useCanvasTool();
  const widgets = meta.registry.list();

  // V and H select the tool, as in a design tool; not while the user types in a field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      const key = event.key.toLowerCase();
      if (key === 'v') setTool('select');
      else if (key === 'h') setTool('hand');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setTool]);

  return (
    <div className="canvas-dock" role="toolbar" aria-label="Canvas tools and widgets">
      <div className="dock-tools" role="radiogroup" aria-label="Tool">
        <ToolButton tool="select" current={tool} label="Select" shortcut="V" onSelect={setTool}>
          <path d="M4 2.5l8.5 6-4 .8-2 3.7z" />
        </ToolButton>
        <ToolButton tool="hand" current={tool} label="Hand" shortcut="H" onSelect={setTool}>
          <path d="M5.5 8.5v-4a1 1 0 0 1 2 0v3.5M7.5 7.5v-5a1 1 0 0 1 2 0v5M9.5 7.5v-4a1 1 0 0 1 2 0v5.5a4.5 4.5 0 0 1-4.5 4.5h-.3a4 4 0 0 1-3.2-1.6l-1.8-2.4a1 1 0 0 1 1.5-1.3l1.6 1.3" />
        </ToolButton>
      </div>
      <span className="dock-divider" aria-hidden="true" />
      <ul className="dock-widgets" aria-label="Widgets">
        {widgets.map((widget) => (
          <li key={widget.id}>
            <DockWidget widget={widget} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ToolButton({ tool, current, label, shortcut, onSelect, children }: { tool: CanvasTool; current: CanvasTool; label: string; shortcut: string; onSelect: (tool: CanvasTool) => void; children: React.ReactNode }) {
  const checked = tool === current;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={`${label} (${shortcut})`}
      className={checked ? 'dock-tool dock-tool-checked' : 'dock-tool'}
      onClick={() => onSelect(tool)}
    >
      <svg width={18} height={18} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {children}
      </svg>
    </button>
  );
}

function DockWidget({ widget }: { widget: AnyWidget }) {
  const { state, actions, meta } = useDashboardEditor();
  const dragged = usePaletteDrag() === widget.id;
  const { attributes, listeners, setNodeRef } = useDraggable({ id: paletteDragId(widget.id), disabled: !state.editable });
  // The keyboard adds with a click (Enter or Space on the button), not with a keyboard drag: a
  // keyboard user has no pointer to aim at a place.
  const pointerListeners = Object.fromEntries(Object.entries(listeners ?? {}).filter(([name]) => name !== 'onKeyDown'));
  const size = defaultSizeOf(widget);
  return (
    <button
      ref={setNodeRef}
      type="button"
      className={dragged ? 'dock-widget dock-widget-dragged' : 'dock-widget'}
      {...attributes}
      {...pointerListeners}
      aria-label={`Add ${widget.name.en}`}
      title={`${widget.name.en} · ${String(size.w)} × ${String(size.h)} · drag onto the canvas, or click to add`}
      disabled={!state.editable}
      onClick={() => actions.dispatch({ type: 'add', widget, providers: meta.providers })}
    >
      <WidgetGlyph w={size.w} h={size.h} />
      <span className="dock-widget-name">{widget.name.en}</span>
    </button>
  );
}

/** A small mark of the shape of the widget: a box with its default aspect ratio. */
function WidgetGlyph({ w, h }: { w: number; h: number }) {
  const scale = Math.min(26 / w, 18 / h);
  return (
    <span className="dock-glyph" aria-hidden="true">
      <span style={{ width: Math.max(4, Math.round(w * scale)), height: Math.max(4, Math.round(h * scale)) }} />
    </span>
  );
}
