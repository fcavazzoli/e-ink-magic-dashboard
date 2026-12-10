import {
  DndContext,
  getClientRect,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type ClientRect as DndClientRect,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
  type MeasuringConfiguration,
} from '@dnd-kit/core';
import { fileTheme } from '@magicdashboard/display';
import type { AnyWidget } from '@magicdashboard/sdk/widget';
import { PASTEBOARD, isOnPanel } from '@magicdashboard/types';
import { createContext, use, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';

import { summaryLabel } from './data-states';
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  GRID_CELL,
  dropPlaceFor,
  isFree,
  movedLayout,
  resizeEdges,
  resizedFrom,
  type DraftInstance,
  type EditorDocument,
  type Layout,
  type ResizeEdge,
} from './document';
import { useDashboardEditor } from './editor-context';
import { SelectionToolbar } from './selection-toolbar';
import { WidgetTile } from './widget-tile';

/**
 * The canvas of the editor, as the canvas of a design tool [PROPOSED, ADR-0026]: a pasteboard of
 * 2400 × 1440 px at 1:1, with the 800 × 480 frame of the panel in the middle (card 1.29, ADR-0024
 * grid of 20 px). The view opens on the frame. A widget can go anywhere on the pasteboard; only a
 * widget that is fully inside the frame is on the panel, and two widgets on the panel never
 * overlap (ADR-0023). A widget off the panel shows dimmed, with "Not on the panel".
 *
 * Drag with dnd-kit [PROPOSED, ADR-0018, row "Drag and resize"]: the box of a widget is a
 * draggable (move), the selected box has a draggable on each corner and each edge (resize from
 * that side), and each card of the widget palette is a draggable (a new widget: the drop puts its
 * center under the pointer). Moves and resizes work with a pointer and with the keyboard (Space
 * or Enter to pick up, the arrow keys move one cell, Space or Enter to drop, Escape to cancel); a
 * palette card adds its widget with a click or Enter. While a drag is active, only the box on the
 * screen changes: it snaps to the cells, and it shows as blocked over a different box on the
 * panel. The drop makes one history entry, or none when the place is taken.
 */

/** The size of the pasteboard, and the place of the frame on it. */
const BOARD_WIDTH = PASTEBOARD.maxX - PASTEBOARD.minX;
const BOARD_HEIGHT = PASTEBOARD.maxY - PASTEBOARD.minY;
const FRAME_LEFT = -PASTEBOARD.minX;
const FRAME_TOP = -PASTEBOARD.minY;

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

/** A drag moves the box (`move`) or one edge or corner of it (a `ResizeEdge`), or brings a new widget from the palette. */
type DragKind = 'move' | ResizeEdge;
type Drag =
  | { readonly kind: DragKind; readonly key: string; readonly dx: number; readonly dy: number }
  /** `at`: the place of the new widget under the pointer, `null` while the pointer is not over the canvas. */
  | { readonly kind: 'new'; readonly widgetType: string; readonly at: Layout | null; readonly free: boolean };

const dragIdOf = (kind: DragKind, key: string) => `${kind}:${key}`;
/** The id of the draggable of a palette card. */
export const paletteDragId = (widgetType: string) => `new:${widgetType}`;

const isDragKind = (text: string): text is DragKind => text === 'move' || (resizeEdges as readonly string[]).includes(text);

type ParsedId = { kind: DragKind; key: string } | { kind: 'new'; widgetType: string };

const parseDragId = (id: string | number): ParsedId | null => {
  const text = String(id);
  const separator = text.indexOf(':');
  const kind = text.slice(0, separator);
  const rest = text.slice(separator + 1);
  if (kind === 'new') return { kind, widgetType: rest };
  if (!isDragKind(kind)) return null;
  return { kind, key: rest };
};

/**
 * The tool of the canvas [PROPOSED, ADR-0029], as in a design tool: `select` selects, moves and
 * resizes the widgets; `hand` moves the view of the canvas with a drag, and does not change the
 * document.
 */
export type CanvasTool = 'select' | 'hand';

type DragContextValue = {
  readonly drag: Drag | null;
  readonly tool: CanvasTool;
  readonly setTool: (tool: CanvasTool) => void;
  /** The pasteboard element and its scroll container: a drop from the palette needs their place on the screen. */
  readonly board: RefObject<HTMLDivElement | null>;
  readonly viewport: RefObject<HTMLDivElement | null>;
};

const DragContext = createContext<DragContextValue | null>(null);

const useDrag = (): DragContextValue => {
  const value = use(DragContext);
  if (value === null) throw new Error('EditorDragProvider is missing');
  return value;
};

/** `true` while the drag is the drag of the box of `key`. */
const isDragOf = (drag: Drag | null, key: string): drag is Drag & { kind: DragKind; key: string } => drag !== null && drag.kind !== 'new' && drag.key === key;

type Point = { x: number; y: number };

/** The pointer at the start of a drag; `null` for a keyboard drag. */
const startOf = (event: DragMoveEvent | DragEndEvent): Point | null => {
  const start = event.activatorEvent;
  return start instanceof PointerEvent || start instanceof MouseEvent ? { x: start.clientX, y: start.clientY } : null;
};

/**
 * The drag and drop of the editor: around the widget palette and the canvas, so a palette card
 * can drop on the canvas. The canvas reads the active drag to draw the box where it will go.
 */
export function EditorDragProvider({ children }: { children: ReactNode }) {
  const { state, actions, meta } = useDashboardEditor();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [tool, setTool] = useState<CanvasTool>('select');
  const board = useRef<HTMLDivElement | null>(null);
  const viewport = useRef<HTMLDivElement | null>(null);
  // A pointer must move 4 px before a drag starts: a click selects the widget (or adds it, on a palette card).
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: oneCell }));
  // The last pointer position, from the browser events. The `delta` of dnd-kit comes from its last
  // render: after a fast move and a release before the next render, it is behind the pointer, and
  // the box dropped short of the pointer. A drop reads the real pointer, as a design tool does.
  const pointer = useRef<Point | null>(null);
  // The scroll of the canvas at the start of a drag: a box moves with the canvas when it scrolls.
  const scrollAtStart = useRef<Point>({ x: 0, y: 0 });
  // `true` from the start to the end of a drag: during a keyboard drag, the arrow keys are for dnd-kit.
  const dragging = useRef(false);
  // The rect of each dragged node at the start of its drag. dnd-kit expects a dragged node to stay
  // in its place (a library moves it with a transform), and it takes a change of its measured rect
  // for a layout shift that it subtracts from the move. The editor moves the box itself (its
  // `left` and `top`, snapped to the cells), so a measure during the drag (for example after the
  // selection toolbar goes away, a change of the DOM above the box) cancelled the move: a keyboard
  // move went back to its start. During a drag, dnd-kit gets the rect of the start.
  const startRects = useRef(new Map<HTMLElement, DndClientRect>());
  const measuring = useMemo<MeasuringConfiguration>(
    () => ({
      draggable: {
        measure: (node) => {
          if (!dragging.current) return getClientRect(node, { ignoreTransform: true });
          let rect = startRects.current.get(node);
          if (rect === undefined) {
            rect = getClientRect(node, { ignoreTransform: true });
            startRects.current.set(node, rect);
          }
          return rect;
        },
      },
    }),
    [],
  );
  const endDrag = () => {
    dragging.current = false;
    startRects.current.clear();
    setDrag(null);
  };

  // The arrow keys move the selected widget by one cell, Shift and an arrow by 5 cells, as in a
  // design tool: one `move` for each key, so one undo for each key. A move that would cover a
  // different widget on the panel does nothing (`moveInstance`). Not while the focus is in a text
  // field, a select or a menu of radios (the arrows choose a value there), and not during a drag.
  const { selected, document: editorDocument } = state;
  const { dispatch } = actions;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step = NUDGE[event.key];
      if (step === undefined || selected === null || dragging.current || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('[role="radiogroup"], [role="menu"], [role="listbox"]') !== null)) return;
      const instance = editorDocument.widgets.find((candidate) => candidate.key === selected);
      if (instance === undefined) return;
      event.preventDefault();
      const cells = event.shiftKey ? 5 : 1;
      dispatch({ type: 'move', key: selected, x: instance.layout.x + step.x * cells * GRID_CELL, y: instance.layout.y + step.y * cells * GRID_CELL });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, editorDocument, dispatch]);
  useEffect(() => {
    const track = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY };
    };
    window.addEventListener('pointermove', track, true);
    window.addEventListener('pointerup', track, true);
    return () => {
      window.removeEventListener('pointermove', track, true);
      window.removeEventListener('pointerup', track, true);
    };
  }, []);
  /** The pointer now, for a pointer drag; `null` for a keyboard drag. */
  const pointerOf = (event: DragMoveEvent | DragEndEvent): Point | null => (startOf(event) === null ? null : pointer.current);
  /** The move of the pointer since the start, with the scroll of the canvas; `delta` of dnd-kit for a keyboard drag. */
  const deltaOf = (event: DragEndEvent): Point => {
    const start = startOf(event);
    const now = pointer.current;
    const view = viewport.current;
    if (start === null || now === null) return event.delta;
    const scroll = view === null ? { x: 0, y: 0 } : { x: view.scrollLeft - scrollAtStart.current.x, y: view.scrollTop - scrollAtStart.current.y };
    return { x: now.x - start.x + scroll.x, y: now.y - start.y + scroll.y };
  };

  /** The place of a new widget whose center is under `pointer`, in the coordinates of the panel; `null` off the visible canvas. */
  const dropAt = (widgetType: string, pointer: { x: number; y: number } | null): { at: Layout | null; free: boolean } => {
    const widget = meta.widgetOf(widgetType);
    const boardRect = board.current?.getBoundingClientRect();
    const viewRect = viewport.current?.getBoundingClientRect();
    if (widget === undefined || pointer === null || boardRect === undefined || viewRect === undefined) return { at: null, free: false };
    const inView = pointer.x >= viewRect.left && pointer.x <= viewRect.right && pointer.y >= viewRect.top && pointer.y <= viewRect.bottom;
    if (!inView) return { at: null, free: false };
    const center = { x: pointer.x - boardRect.left + PASTEBOARD.minX, y: pointer.y - boardRect.top + PASTEBOARD.minY };
    const at = dropPlaceFor(state.document, widget, center);
    if (at !== null) return { at, free: true };
    // A taken place on the panel: show the box there, blocked.
    const fallback = dropPlaceFor({ ...state.document, widgets: [] }, widget, center);
    return { at: fallback, free: false };
  };

  const onDragStart = (event: DragStartEvent) => {
    dragging.current = true;
    const view = viewport.current;
    scrollAtStart.current = view === null ? { x: 0, y: 0 } : { x: view.scrollLeft, y: view.scrollTop };
    const parsed = parseDragId(event.active.id);
    if (parsed === null) return;
    if (parsed.kind === 'new') setDrag({ kind: 'new', widgetType: parsed.widgetType, at: null, free: false });
    else actions.dispatch({ type: 'select', key: parsed.key });
  };
  const onDragMove = (event: DragMoveEvent) => {
    const parsed = parseDragId(event.active.id);
    if (parsed === null) return;
    if (parsed.kind === 'new') setDrag({ kind: 'new', widgetType: parsed.widgetType, ...dropAt(parsed.widgetType, pointerOf(event)) });
    else setDrag({ ...parsed, dx: event.delta.x, dy: event.delta.y });
  };
  const onDragEnd = (event: DragEndEvent) => {
    endDrag();
    const parsed = parseDragId(event.active.id);
    if (parsed === null) return;
    if (parsed.kind === 'new') {
      const widget = meta.widgetOf(parsed.widgetType);
      const { at, free } = dropAt(parsed.widgetType, pointerOf(event));
      if (widget !== undefined && at !== null && free) actions.dispatch({ type: 'add', widget, providers: meta.providers, at });
      return;
    }
    const instance = state.document.widgets.find((candidate) => candidate.key === parsed.key);
    if (instance === undefined) return;
    const { layout } = instance;
    const delta = deltaOf(event);
    if (parsed.kind === 'move') {
      actions.dispatch({ type: 'move', key: instance.key, x: layout.x + delta.x, y: layout.y + delta.y });
      return;
    }
    const widget = meta.widgetOf(instance.widgetType);
    if (widget !== undefined) actions.dispatch({ type: 'resizeFrom', key: instance.key, widget, edge: parsed.kind, dx: delta.x, dy: delta.y });
  };

  const value = useMemo(() => ({ drag, tool, setTool, board, viewport }), [drag, tool]);
  return (
    // Auto-scroll only near the edge of the pasteboard (5 %, the default is 20 %): with the frame
    // near the edge of a small window, a resize of a widget at the frame edge scrolled by itself.
    <DndContext sensors={sensors} measuring={measuring} autoScroll={AUTO_SCROLL} onDragStart={onDragStart} onDragMove={onDragMove} onDragEnd={onDragEnd} onDragCancel={endDrag}>
      <DragContext value={value}>{children}</DragContext>
    </DndContext>
  );
}

const AUTO_SCROLL = { threshold: { x: 0.05, y: 0.05 } };

/** The direction of each arrow key, in cells. */
const NUDGE: Readonly<Record<string, Point>> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };

/** The tool of the canvas and the function that changes it: for the dock. */
export const useCanvasTool = (): { tool: CanvasTool; setTool: (tool: CanvasTool) => void } => {
  const { tool, setTool } = useDrag();
  return { tool, setTool };
};

/** `true` while a palette card is dragged: the palette marks it. */
export const usePaletteDrag = (): string | null => {
  const { drag } = useDrag();
  return drag?.kind === 'new' ? drag.widgetType : null;
};

/** The layout on the screen: the saved layout plus the active drag, with the same limits as the drop. */
const shownLayout = (instance: DraftInstance, widget: AnyWidget | undefined, drag: Drag | null): Layout => {
  const { layout } = instance;
  if (!isDragOf(drag, instance.key)) return layout;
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

/** The place of a box on the pasteboard element. */
const boardStyle = (layout: Pick<Layout, 'x' | 'y' | 'w' | 'h'>) => ({ left: layout.x - PASTEBOARD.minX, top: layout.y - PASTEBOARD.minY, width: layout.w, height: layout.h });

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

function WidgetBox({ instance, drag, document, background }: { instance: DraftInstance; drag: Drag | null; document: EditorDocument; background: string }) {
  const { state, actions, meta } = useDashboardEditor();
  const widget = meta.widgetOf(instance.widgetType);
  const { attributes, listeners, setNodeRef } = useDraggable({ id: dragIdOf('move', instance.key), disabled: !state.editable });
  const frameRef = useRef<HTMLDivElement | null>(null);
  const layout = shownLayout(instance, widget, drag);
  const blocked = isDragOf(drag, instance.key) && !isFree(document, layout, instance.key);
  const onPanel = isOnPanel(layout);
  const selected = state.selected === instance.key;
  const label = widgetName(instance, widget);
  const view = state.dataViews.get(instance.key);
  const summary = view?.summary ?? null;

  // A widget that becomes selected (a click in the layers list, a new widget beside the frame)
  // comes into the view.
  useEffect(() => {
    if (selected && drag === null) frameRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // Only a change of the selection, not each drag step: `drag` is read, not a dependency.
  }, [selected]);

  return (
    <div
      ref={frameRef}
      className={['widget-frame', selected ? 'widget-frame-selected' : '', blocked ? 'widget-frame-blocked' : '', onPanel ? '' : 'widget-frame-off-panel'].filter(Boolean).join(' ')}
      data-testid="widget-frame"
      data-widget-type={instance.widgetType}
      data-data-state={summary?.status ?? 'ok'}
      data-on-panel={onPanel}
      style={{ ...boardStyle(layout), zIndex: layout.zIndex + 2, backgroundColor: background }}
    >
      <div
        ref={setNodeRef}
        className="widget-move"
        {...attributes}
        {...listeners}
        aria-label={`${label}, x ${layout.x}, y ${layout.y}, ${layout.w} by ${layout.h} px${onPanel ? '' : ', not on the panel'}`}
        aria-pressed={selected}
        onClick={() => actions.dispatch({ type: 'select', key: instance.key })}
      >
        {widget === undefined || view === undefined ? (
          <div className="widget-missing">This editor does not have the widget “{instance.widgetType}”.</div>
        ) : (
          <WidgetTile instance={instance} widget={widget} data={view.data} w={layout.w} h={layout.h} ctx={meta.ctx} />
        )}
      </div>
      {/* Editor marks outside the widget drawing: off the panel, and the state of its data (card 1.33). */}
      {onPanel ? null : (
        <span className="off-panel-badge" data-testid="off-panel">
          Not on the panel
        </span>
      )}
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

/** The box of a new widget from the palette, where the drop puts it. */
function DropPreview({ drag }: { drag: Drag | null }) {
  const { meta } = useDashboardEditor();
  if (drag?.kind !== 'new' || drag.at === null) return null;
  const name = meta.widgetOf(drag.widgetType)?.name.en ?? drag.widgetType;
  return (
    <div className={drag.free ? 'drop-preview' : 'drop-preview drop-preview-blocked'} style={boardStyle(drag.at)} aria-hidden="true">
      <span>{drag.free ? `${name} · ${String(drag.at.w)} × ${String(drag.at.h)}` : 'Place taken'}</span>
    </div>
  );
}

/** The toolbar of the selected widget, at the place of its box on the screen; none while a drag is active. */
function SelectedToolbar({ drag }: { drag: Drag | null }) {
  const { state, meta } = useDashboardEditor();
  const instance = state.document.widgets.find((candidate) => candidate.key === state.selected);
  const widget = instance === undefined ? undefined : meta.widgetOf(instance.widgetType);
  if (instance === undefined || widget === undefined || drag !== null) return null;
  return <SelectionToolbar instance={instance} widget={widget} layout={instance.layout} />;
}

/**
 * With the hand tool, a layer over the canvas: a drag scrolls the view, as the hand of a design
 * tool. The widgets under it do not get the pointer, so the hand never changes the document.
 */
function HandLayer({ viewport }: { viewport: RefObject<HTMLDivElement | null> }) {
  const start = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  return (
    <div
      className={grabbing ? 'hand-layer hand-layer-grabbing' : 'hand-layer'}
      data-testid="hand-layer"
      onPointerDown={(event) => {
        const view = viewport.current;
        if (view === null) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, y: event.clientY, left: view.scrollLeft, top: view.scrollTop };
        setGrabbing(true);
      }}
      onPointerMove={(event) => {
        const view = viewport.current;
        if (view === null || start.current === null) return;
        view.scrollLeft = start.current.left - (event.clientX - start.current.x);
        view.scrollTop = start.current.top - (event.clientY - start.current.y);
      }}
      onPointerUp={() => {
        start.current = null;
        setGrabbing(false);
      }}
      onPointerCancel={() => {
        start.current = null;
        setGrabbing(false);
      }}
    />
  );
}

export function Canvas() {
  const { state, actions } = useDashboardEditor();
  const { drag, tool, board, viewport } = useDrag();
  const background = fileTheme.colors[state.document.canvas.background];

  // The view opens on the frame of the panel, in the middle of the pasteboard.
  useLayoutEffect(() => {
    const view = viewport.current;
    if (view === null) return;
    view.scrollLeft = FRAME_LEFT + CANVAS_WIDTH / 2 - view.clientWidth / 2;
    // Centered, with at least 48 px above the frame for its label.
    view.scrollTop = FRAME_TOP - Math.max(48, (view.clientHeight - CANVAS_HEIGHT) / 2);
  }, [viewport]);

  const dragging = drag !== null;
  return (
    // The hand layer is outside the scroll container, over the visible part of the canvas.
    <div className="canvas-area">
    <div className="pasteboard-view" ref={viewport} data-testid="pasteboard">
      <div
        ref={board}
        className={dragging ? 'pasteboard pasteboard-dragging' : 'pasteboard'}
        role="region"
        aria-label="Canvas"
        style={{ width: BOARD_WIDTH, height: BOARD_HEIGHT }}
        // A press on the free pasteboard clears the selection. Not a click: a drag that ends over a
        // free place (a resize that snaps to a smaller box) must not clear it.
        onPointerDown={(event) => {
          const target = event.target as HTMLElement;
          if (target === event.currentTarget || target.dataset['frame'] === 'true') actions.dispatch({ type: 'select', key: null });
        }}
      >
        <p className="artboard-label" style={{ left: FRAME_LEFT, top: FRAME_TOP - 22, width: CANVAS_WIDTH }}>
          <span className="artboard-name">{state.document.name}</span>
          <span>
            Panel · {CANVAS_WIDTH} × {CANVAS_HEIGHT}
          </span>
        </p>
        {/* The frame of the panel: what the e-paper shows. */}
        <div
          className="panel-frame"
          data-frame="true"
          data-testid="panel-frame"
          style={{ left: FRAME_LEFT, top: FRAME_TOP, width: CANVAS_WIDTH, height: CANVAS_HEIGHT, backgroundColor: background }}
        />
        {state.document.widgets.map((instance) => (
          <WidgetBox key={instance.key} instance={instance} drag={drag} document={state.document} background={background} />
        ))}
        <DropPreview drag={drag} />
        {tool === 'select' ? <SelectedToolbar drag={drag} /> : null}
      </div>
    </div>
    {tool === 'hand' ? <HandLayer viewport={viewport} /> : null}
    </div>
  );
}
