import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { fileTheme } from '@magicdashboard/display';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { useState } from 'react';

import { summaryLabel } from './data-states';
import { CANVAS_HEIGHT, CANVAS_WIDTH, GRID_CELL, isFree, movedLayout, resizedLayout, type DraftInstance, type EditorDocument, type Layout } from './document';
import { useDashboardEditor } from './editor-context';
import { WidgetTile } from './widget-tile';

/**
 * The 800×480 canvas at 1:1 (card 1.29), on a grid of 80 px cells [PROPOSED, ADR-0023]. Drag and
 * resize with dnd-kit [PROPOSED, ADR-0018, row "Drag and resize"]: the box of a widget is a
 * draggable (move), and the selected box has a second draggable in its bottom-right corner
 * (resize). Both work with a pointer and with the keyboard (Space or Enter to pick up, the arrow
 * keys move one cell, Space or Enter to drop, Escape to cancel). While a drag is active, only the
 * box on the screen changes: it snaps to the cells, and it shows as blocked over a different box.
 * The drop makes one history entry, or none when the place is taken.
 */

/** The arrow keys move a drag by one cell (the default step of dnd-kit is 25 px). */
const oneCell: KeyboardCoordinateGetter = (event, { currentCoordinates }) => {
  switch (event.code) {
    case 'ArrowRight':
      return { ...currentCoordinates, x: currentCoordinates.x + GRID_CELL };
    case 'ArrowLeft':
      return { ...currentCoordinates, x: currentCoordinates.x - GRID_CELL };
    case 'ArrowDown':
      return { ...currentCoordinates, y: currentCoordinates.y + GRID_CELL };
    case 'ArrowUp':
      return { ...currentCoordinates, y: currentCoordinates.y - GRID_CELL };
    default:
      return undefined;
  }
};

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

function WidgetBox({ instance, drag, document }: { instance: DraftInstance; drag: Drag | null; document: EditorDocument }) {
  const { state, actions, meta } = useDashboardEditor();
  const widget = meta.widgetOf(instance.widgetType);
  const { attributes, listeners, setNodeRef } = useDraggable({ id: dragIdOf('move', instance.key), disabled: !state.editable });
  const layout = shownLayout(instance, widget, drag);
  const blocked = drag !== null && drag.key === instance.key && !isFree(document, layout, instance.key);
  const selected = state.selected === instance.key;
  const label = widgetName(instance, widget);
  const view = state.dataViews.get(instance.key);
  const summary = view?.summary ?? null;
  return (
    <div
      className={['widget-frame', selected ? 'widget-frame-selected' : '', blocked ? 'widget-frame-blocked' : ''].filter(Boolean).join(' ')}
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
        aria-label={`${label}, column ${layout.x / GRID_CELL + 1}, row ${layout.y / GRID_CELL + 1}, ${layout.w / GRID_CELL} by ${layout.h / GRID_CELL} cells`}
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
      {selected ? (
        <>
          {/* The selection marks of a design tool: decoration, the resize handle is the real control. */}
          <span className="handle handle-tl" aria-hidden="true" />
          <span className="handle handle-tr" aria-hidden="true" />
          <span className="handle handle-bl" aria-hidden="true" />
          <span className={blocked ? 'size-label size-label-blocked' : 'size-label'} aria-hidden="true">
            {blocked ? 'Place taken' : `${String(layout.w)} × ${String(layout.h)}`}
          </span>
        </>
      ) : null}
      {selected && widget !== undefined ? <ResizeHandle instance={instance} label={label} disabled={!state.editable} /> : null}
    </div>
  );
}

export function Canvas() {
  const { state, actions, meta } = useDashboardEditor();
  const [drag, setDrag] = useState<Drag | null>(null);
  // A pointer must move 4 px before a drag starts: a click selects the widget.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: oneCell }));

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
      <div className="artboard">
      <p className="artboard-label">
        <span className="artboard-name">{state.document.name}</span>
        <span>
          {CANVAS_WIDTH} × {CANVAS_HEIGHT}
        </span>
      </p>
      <div
        className={drag === null ? 'canvas' : 'canvas canvas-dragging'}
        role="region"
        aria-label="Canvas"
        style={{ width: CANVAS_WIDTH, height: CANVAS_HEIGHT, backgroundColor: fileTheme.colors[state.document.canvas.background] }}
        // A press that starts on a free cell clears the selection. Not a click: a drag that ends
        // over a free cell (a resize that snaps to a smaller box) must not clear it.
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) actions.dispatch({ type: 'select', key: null });
        }}
      >
        {state.document.widgets.map((instance) => (
          <WidgetBox key={instance.key} instance={instance} drag={drag} document={state.document} />
        ))}
      </div>
      </div>
    </DndContext>
  );
}
