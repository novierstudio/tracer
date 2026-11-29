import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { readJson, safeStorage } from '../storage';
import { useMediaQuery } from '../useMediaQuery';

const KEY = 'tracer.layout.sidebar';
/** Where the Events/Terminal panel kept its size while it sat under the canvas. Read once. */
const BOTTOM_KEY = 'tracer.layout.bottom';
const DEFAULT_WIDTH = 400;
const MIN_WIDTH = 300;
const MAX_WIDTH = 720;
const KEY_STEP = 16;
/** The canvas keeps at least this much room beside the sidebar. */
const CANVAS_MIN = 360;
/** Below this width the sidebar is a sheet over the canvas. */
const PHONE_QUERY = '(max-width: 639px)';

type SidebarLayout = { open: boolean; width: number };

const clampWidth = (width: number) => Math.round(Math.min(Math.max(width, MIN_WIDTH), MAX_WIDTH));

function parseLayout(value: unknown): SidebarLayout | undefined {
  const { open, width } = (value ?? {}) as Partial<Record<keyof SidebarLayout, unknown>>;
  if (typeof open !== 'boolean' || typeof width !== 'number') return undefined;
  return { open, width: clampWidth(width) };
}

/**
 * The saved layout. The first load after the panel moved here carries over whether the bottom
 * panel was open, then drops its old layout, so this runs once.
 */
function loadLayout(): SidebarLayout {
  const saved = readJson(KEY, parseLayout);
  if (saved) return saved;
  const bottom = readJson(BOTTOM_KEY, (value) => {
    const size = (value as { bottom?: unknown } | null)?.bottom;
    return typeof size === 'number' ? size : undefined;
  });
  safeStorage.removeItem(BOTTOM_KEY);
  const layout = { open: (bottom ?? 0) > 0, width: DEFAULT_WIDTH };
  safeStorage.setItem(KEY, JSON.stringify(layout));
  return layout;
}

/** Whether the sidebar is open and how wide it is, remembered across visits. */
export function useSidebar() {
  const [layout, setLayout] = useState(loadLayout);
  useEffect(() => safeStorage.setItem(KEY, JSON.stringify(layout)), [layout]);
  return {
    ...layout,
    setOpen: (open: boolean) => setLayout((current) => ({ ...current, open })),
    toggle: () => setLayout((current) => ({ ...current, open: !current.open })),
    setWidth: (width: number) => setLayout((current) => ({ ...current, width: clampWidth(width) })),
  };
}

type Sidebar = ReturnType<typeof useSidebar>;

type ResizeEdgeProps = {
  sidebar: Sidebar;
  /** The width while a drag is on, or null once it ends. */
  onDrag: (width: number | null) => void;
};

/**
 * The sidebar's left edge: drag it, or focus it and use ← →, Home and End, to resize. A drag
 * resizes only the sidebar as it goes and saves the width when it ends, so the shell renders once
 * per drag.
 */
function ResizeEdge({ sidebar, onDrag }: ResizeEdgeProps) {
  const [dragging, setDragging] = useState(false);
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const edge = event.currentTarget;
    const startX = event.clientX;
    // The shown width, which the viewport may hold below the saved one.
    const startWidth = edge.parentElement!.getBoundingClientRect().width;
    edge.setPointerCapture(event.pointerId);
    setDragging(true);
    let width = startWidth;
    const move = (moved: globalThis.PointerEvent) => {
      width = clampWidth(startWidth + startX - moved.clientX);
      onDrag(width);
    };
    const stop = () => {
      setDragging(false);
      sidebar.setWidth(width);
      onDrag(null);
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('lostpointercapture', stop);
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('lostpointercapture', stop);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const width = {
      ArrowLeft: sidebar.width + KEY_STEP,
      ArrowRight: sidebar.width - KEY_STEP,
      Home: MIN_WIDTH,
      End: MAX_WIDTH,
    }[event.key];
    if (width === undefined) return;
    event.preventDefault();
    sidebar.setWidth(width);
  };
  return (
    <div
      role="separator"
      aria-label="Resize sidebar"
      aria-orientation="vertical"
      aria-valuenow={sidebar.width}
      aria-valuemin={MIN_WIDTH}
      aria-valuemax={MAX_WIDTH}
      tabIndex={0}
      data-active={dragging || undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className="absolute inset-y-0 -left-1 z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-px after:transition-colors after:duration-150 hover:after:bg-accent focus-visible:after:bg-accent data-active:after:bg-accent"
    />
  );
}

type SidebarProps = { sidebar: Sidebar; inert: boolean; children: ReactNode };

/**
 * The fixed panel on the canvas's right, from the top bar to the status bar. Its content unmounts
 * while it is closed. At phone width it is a sheet over the canvas, under the top bar, so the top
 * bar's toggle still closes it.
 */
export function Sidebar({ sidebar, inert, children }: SidebarProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  if (!sidebar.open || (phone && inert)) return null;
  if (phone) {
    return (
      <div className="fixed inset-x-0 top-12 bottom-0 z-40 flex animate-fade-in flex-col border-t border-line bg-surface-1 shadow-pop">
        {children}
      </div>
    );
  }
  return (
    <div
      inert={inert}
      style={{
        width: `clamp(${MIN_WIDTH}px, ${dragWidth ?? sidebar.width}px, calc(100vw - ${CANVAS_MIN}px))`,
      }}
      className="relative flex shrink-0 flex-col border-l border-line"
    >
      <ResizeEdge sidebar={sidebar} onDrag={setDragWidth} />
      {children}
    </div>
  );
}
