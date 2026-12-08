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
import { CANVAS_HEIGHT, CANVAS_WIDTH, GRID_CELL, isFree, movedLayout, resizeEdges, resizedFrom, type DraftInstance, type EditorDocument, type Layout, type ResizeEdge } from './document';
import { useDashboardEditor } from './editor-context';
import { WidgetTile } from './widget-tile';

/**
 * The 800×480 canvas at 1:1 (card 1.29), on a grid of 20 px cells with a dot on each corner of a
 * cell, as the canvas of a design tool [PROPOSED, ADR-0024]. Drag and resize with dnd-kit
 * [PROPOSED, ADR-0018, row "Drag and resize"]: the box of a widget is a draggable (move), and the
 * selected box has a draggable on each corner and each edge (resize from that side; the opposite
 * side does not move). All work with a pointer and with the keyboard (Space or Enter to pick up,
 * the arrow keys move one cell, Space or Enter to drop, Escape to cancel). While a drag is active,
 * only the box on the screen changes: it snaps to the cells, and it shows as blocked over a
 * different box. The drop makes one history entry, or none when the place is taken.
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

/** A drag moves the box (`move`) or one edge or corner of it (a `ResizeEdge`). */
type DragKind = 'move' | ResizeEdge;
type Drag = { readonly key: string; readonly kind: DragKind; readonly dx: number; readonly dy: number };

const dragIdOf = (kind: DragKind, key: string) => `${kind}:${key}`;

const isDragKind = (text: string): text is DragKind => text === 'move' || (resizeEdges as readonly string[]).includes(text);

const parseDragId = (id: string | number): { kind: DragKind; key: string } | null => {
  const text = String(id);
  const separator = text.indexOf(':');
  const kind = text.slice(0, separator);
  if (!isDragKind(kind)) return null;
  return { kind, key: text.slice(separator + 1) };
};

/** The layout on the screen: the saved layout plus the active drag, with the same limits as the drop. */
const shownLayout = (instance: DraftInstance, widget: AnyWidget | undefined, drag: Drag | null): Layout => {
  const { layout } = instance;
  if (drag === null || drag.key !== instance.key) return layout;
  if (drag.kind === 'move') return movedLayout(layout, { x: layout.x + drag.dx, y: layout.y + drag.dy });
  if (widget === undefined) return layout;
  return resizedFrom(layout, widget, drag.kind, drag);
};

const widgetName = (instance: DraftInstance, widget: AnyWidget | undefined) => widget?.name.en ?? instance.widgetType;

/** The words of each edge and corner, for the label of its handle. */
const edgeNames: Record<ResizeEdge, string> = {
  n: 'top edge',
  ne: 'top-right corner',
  e: 'right edge',
  se: 'bottom-right corner',
  s: 'bottom edge',
  sw: 'bottom-left corner',
  w: 'left edge',
  nw: 'top-left corner',
};

function ResizeHandle({ instance, edge, label, disabled }: { instance: DraftInstance; edge: ResizeEdge; label: string; disabled: boolean }) {
  const { attributes, listeners, setNodeRef } = useDraggable({ id: dragIdOf(edge, instance.key), disabled });
  return (
    <div
      ref={setNodeRef}
      className={`widget-resize widget-resize-${edge}`}
      data-edge={edge}
      {...attributes}
      {...listeners}
      aria-label={`Resize ${label} from the ${edgeNames[edge]}`}
    />
  );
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
        aria-label={`${label}, x ${layout.x}, y ${layout.y}, ${layout.w} by ${layout.h} px`}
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
        <span className={blocked ? 'size-label size-label-blocked' : 'size-label'} aria-hidden="true">
          {blocked ? 'Place taken' : `${String(layout.w)} × ${String(layout.h)}`}
        </span>
      ) : null}
      {selected && widget !== undefined
        ? resizeEdges.map((edge) => <ResizeHandle key={edge} instance={instance} edge={edge} label={label} disabled={!state.editable} />)
        : null}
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
    if (widget !== undefined) actions.dispatch({ type: 'resizeFrom', key: instance.key, widget, edge: parsed.kind, dx: event.delta.x, dy: event.delta.y });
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
