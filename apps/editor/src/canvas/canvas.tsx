import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
} from '@dnd-kit/core';
import { fileTheme } from '@magicdashboard/display';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { useState } from 'react';

import { summaryLabel } from './data-states';
import { CANVAS_HEIGHT, CANVAS_WIDTH, movedLayout, resizedLayout, type DraftInstance, type Layout } from './document';
import { useDashboardEditor } from './editor-context';
import { WidgetTile } from './widget-tile';

/**
 * The 800×480 canvas at 1:1 (card 1.29). Drag and resize with dnd-kit [PROPOSED, ADR-0018, row
 * "Drag and resize"]: the box of a widget is a draggable (move), and the selected box has a
 * second draggable in its bottom-right corner (resize). Both work with a pointer and with the
 * keyboard (Space or Enter to pick up, the arrow keys, Space or Enter to drop, Escape to cancel).
 * While a drag is active, only the box on the screen changes; the drop makes one history entry.
 */

type Drag = { readonly key: string; readonly kind: 'move' | 'resize'; readonly dx: number; readonly dy: number };

const dragIdOf = (kind: Drag['kind'], key: string) => `${kind}:${key}`;

const parseDragId = (id: string | number): { kind: Drag['kind']; key: string } | null => {
  const text = String(id);
  const separator = text.indexOf(':');
  const kind = text.slice(0, separator);
  if (kind !== 'move' && kind !== 'resize') return null;
  return { kind, key: text.slice(separator + 1) };
};

/** The layout on the screen: the saved layout plus the active drag, with the same limits as the drop. */
const shownLayout = (instance: DraftInstance, widget: AnyWidget | undefined, drag: Drag | null): Layout => {
  const { layout } = instance;
  if (drag === null || drag.key !== instance.key) return layout;
  if (drag.kind === 'move') return movedLayout(layout, { x: layout.x + drag.dx, y: layout.y + drag.dy });
  if (widget === undefined) return layout;
  return resizedLayout(layout, widget, { w: layout.w + drag.dx, h: layout.h + drag.dy });
};

const widgetName = (instance: DraftInstance, widget: AnyWidget | undefined) => widget?.name.en ?? instance.widgetType;

function ResizeHandle({ instance, label, disabled }: { instance: DraftInstance; label: string; disabled: boolean }) {
  const { attributes, listeners, setNodeRef } = useDraggable({ id: dragIdOf('resize', instance.key), disabled });
  return <div ref={setNodeRef} className="widget-resize" {...attributes} {...listeners} aria-label={`Resize ${label}`} />;
}

function WidgetBox({ instance, drag }: { instance: DraftInstance; drag: Drag | null }) {
  const { state, actions, meta } = useDashboardEditor();
  const widget = meta.widgetOf(instance.widgetType);
  const { attributes, listeners, setNodeRef } = useDraggable({ id: dragIdOf('move', instance.key), disabled: !state.editable });
  const layout = shownLayout(instance, widget, drag);
  const selected = state.selected === instance.key;
  const label = widgetName(instance, widget);
  const view = state.dataViews.get(instance.key);
  const summary = view?.summary ?? null;
  return (
    <div
      className={selected ? 'widget-frame widget-frame-selected' : 'widget-frame'}
      data-testid="widget-frame"
      data-widget-type={instance.widgetType}
      data-data-state={summary?.status ?? 'ok'}
      style={{ left: layout.x, top: layout.y, width: layout.w, height: layout.h, zIndex: layout.zIndex }}
    >
      <div
        ref={setNodeRef}
        className="widget-move"
        {...attributes}
        {...listeners}
        aria-label={`${label}, x ${layout.x}, y ${layout.y}, ${layout.w} by ${layout.h}, layer ${layout.zIndex}`}
        aria-pressed={selected}
        onClick={() => actions.dispatch({ type: 'select', key: instance.key })}
      >
        {widget === undefined || view === undefined ? (
          <div className="widget-missing">This editor does not have the widget “{instance.widgetType}”.</div>
        ) : (
          <WidgetTile instance={instance} widget={widget} data={view.data} w={layout.w} h={layout.h} ctx={meta.ctx} />
        )}
      </div>
      {/* Editor marks outside the widget drawing (card 1.33): the state of the data of the widget. */}
      {summary === null ? null : (
        <span className={`data-state-badge data-state-${summary.status}`} data-testid="data-state">
          {summaryLabel(summary)}
        </span>
      )}
      {selected && widget !== undefined ? <ResizeHandle instance={instance} label={label} disabled={!state.editable} /> : null}
    </div>
  );
}

export function Canvas() {
  const { state, actions, meta } = useDashboardEditor();
  const [drag, setDrag] = useState<Drag | null>(null);
  // A pointer must move 4 px before a drag starts: a click selects the widget.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor));

  const onDragMove = (event: DragMoveEvent) => {
    const parsed = parseDragId(event.active.id);
    if (parsed !== null) setDrag({ ...parsed, dx: event.delta.x, dy: event.delta.y });
  };
  const onDragEnd = (event: DragEndEvent) => {
    setDrag(null);
    const parsed = parseDragId(event.active.id);
    const instance = state.document.widgets.find((candidate) => candidate.key === parsed?.key);
    if (parsed === null || instance === undefined) return;
    const { layout } = instance;
    if (parsed.kind === 'move') {
      actions.dispatch({ type: 'move', key: instance.key, x: layout.x + event.delta.x, y: layout.y + event.delta.y });
      return;
    }
    const widget = meta.widgetOf(instance.widgetType);
    if (widget !== undefined) actions.dispatch({ type: 'resize', key: instance.key, widget, w: layout.w + event.delta.x, h: layout.h + event.delta.y });
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(event) => {
        const parsed = parseDragId(event.active.id);
        if (parsed !== null) actions.dispatch({ type: 'select', key: parsed.key });
      }}
      onDragMove={onDragMove}
      onDragEnd={onDragEnd}
      onDragCancel={() => setDrag(null)}
    >
      <div
        className="canvas"
        role="region"
        aria-label="Canvas"
        style={{ width: CANVAS_WIDTH, height: CANVAS_HEIGHT, backgroundColor: fileTheme.colors[state.document.canvas.background] }}
        onClick={(event) => {
          if (event.target === event.currentTarget) actions.dispatch({ type: 'select', key: null });
        }}
      >
        {state.document.widgets.map((instance) => (
          <WidgetBox key={instance.key} instance={instance} drag={drag} />
        ))}
      </div>
    </DndContext>
  );
}
