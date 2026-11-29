import { useEffect, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { readJson, safeStorage } from '../storage';
import { useMediaQuery } from '../useMediaQuery';

const SIDEBAR_KEY = 'tracer.layout.sidebar';
const PALETTE_KEY = 'tracer.layout.deviceStrip';
/** Where the Events/Terminal panel kept its size while it sat under the canvas. Read once. */
const BOTTOM_KEY = 'tracer.layout.bottom';
const KEY_STEP = 16;
/** The canvas keeps at least this much room beside the sidebar. */
const CANVAS_MIN = 360;
/** Below this width the sidebar is a sheet over the canvas. */
const PHONE_QUERY = '(max-width: 639px)';

type SidebarLayout = { open: boolean; width: number };
export type SidebarSide = 'left' | 'right';

type SidebarSpec = {
  storageKey: string;
  defaultOpen: boolean;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  resizeLabel: string;
  migrateLegacyBottom?: boolean;
};

const RIGHT_SIDEBAR_SPEC: SidebarSpec = {
  storageKey: SIDEBAR_KEY,
  defaultOpen: false,
  defaultWidth: 400,
  minWidth: 300,
  maxWidth: 720,
  resizeLabel: 'Resize sidebar',
  migrateLegacyBottom: true,
};

const PALETTE_SIDEBAR_SPEC: SidebarSpec = {
  storageKey: PALETTE_KEY,
  defaultOpen: true,
  defaultWidth: 316,
  minWidth: 248,
  maxWidth: 460,
  resizeLabel: 'Resize device palette',
};

const clampWidth = (width: number, min: number, max: number) =>
  Math.round(Math.min(Math.max(width, min), max));

function parseLayout(value: unknown, spec: SidebarSpec): SidebarLayout | undefined {
  // Handle legacy boolean persistence when switching from toggle-only strip to resizable sidebar.
  if (typeof value === 'boolean') return { open: value, width: spec.defaultWidth };
  const { open, width } = (value ?? {}) as Partial<Record<keyof SidebarLayout, unknown>>;
  if (typeof open !== 'boolean' || typeof width !== 'number') return undefined;
  return { open, width: clampWidth(width, spec.minWidth, spec.maxWidth) };
}

/**
 * The saved layout for a collapsible dockable panel. When migrating the right Events/Terminal
 * panel from the old bottom strip, carries over whether it was open once then drops that key.
 */
function loadLayout(spec: SidebarSpec): SidebarLayout {
  const saved = readJson(spec.storageKey, (value) => parseLayout(value, spec));
  if (saved) return saved;
  const phone = typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches;
  let open = spec.storageKey === PALETTE_KEY && phone ? false : spec.defaultOpen;
  if (spec.migrateLegacyBottom) {
    const bottom = readJson(BOTTOM_KEY, (value) => {
      const size = (value as { bottom?: unknown } | null)?.bottom;
      return typeof size === 'number' ? size : undefined;
    });
    safeStorage.removeItem(BOTTOM_KEY);
    open = (bottom ?? 0) > 0;
  }
  const layout = { open, width: spec.defaultWidth };
  safeStorage.setItem(spec.storageKey, JSON.stringify(layout));
  return layout;
}

function useDockedSidebar(spec: SidebarSpec) {
  const [layout, setLayout] = useState(() => loadLayout(spec));
  useEffect(() => safeStorage.setItem(spec.storageKey, JSON.stringify(layout)), [spec.storageKey, layout]);
  return {
    ...layout,
    spec,
    setOpen: (open: boolean) => setLayout((current) => ({ ...current, open })),
    toggle: () => setLayout((current) => ({ ...current, open: !current.open })),
    setWidth: (width: number) =>
      setLayout((current) => ({ ...current, width: clampWidth(width, spec.minWidth, spec.maxWidth) })),
  };
}

/** Whether the right sidebar is open and how wide it is, remembered across visits. */
export function useSidebar() {
  return useDockedSidebar(RIGHT_SIDEBAR_SPEC);
}

/** Whether the left device palette is open and how wide it is, remembered across visits. */
export function usePaletteSidebar() {
  return useDockedSidebar(PALETTE_SIDEBAR_SPEC);
}

type SidebarState = ReturnType<typeof useDockedSidebar>;

type ResizeEdgeProps = {
  sidebar: SidebarState;
  side: SidebarSide;
  /** The width while a drag is on, or null once it ends. */
  onDrag: (width: number | null) => void;
};

/**
 * The sidebar's inner edge: drag it, or focus it and use ← →, Home and End, to resize. A drag
 * resizes only the sidebar as it goes and saves the width when it ends, so the shell renders once
 * per drag.
 */
function ResizeEdge({ sidebar, side, onDrag }: ResizeEdgeProps) {
  const { minWidth, maxWidth, resizeLabel } = sidebar.spec;
  const dir = side === 'left' ? 1 : -1;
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
      width = clampWidth(startWidth + dir * (moved.clientX - startX), minWidth, maxWidth);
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
      ArrowLeft: sidebar.width - dir * KEY_STEP,
      ArrowRight: sidebar.width + dir * KEY_STEP,
      Home: minWidth,
      End: maxWidth,
    }[event.key];
    if (width === undefined) return;
    event.preventDefault();
    sidebar.setWidth(width);
  };
  const edgePosition =
    side === 'left' ? '-right-1 after:right-[3px]' : '-left-1 after:left-[3px]';
  return (
    <div
      role="separator"
      aria-label={resizeLabel}
      aria-orientation="vertical"
      aria-valuenow={sidebar.width}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      tabIndex={0}
      data-active={dragging || undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={`absolute inset-y-0 ${edgePosition} z-10 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:w-px after:transition-colors after:duration-150 hover:after:bg-accent focus-visible:after:bg-accent data-active:after:bg-accent`}
    />
  );
}

type SidebarProps = {
  sidebar: SidebarState;
  side?: SidebarSide;
  inert: boolean;
  children: ReactNode;
};

/**
 * A collapsible, resizable panel docked to the left or right of the canvas. Its content unmounts
 * while it is closed. At phone width it is a sheet over the canvas, under the top bar, so the top
 * bar's toggle still closes it.
 */
export function Sidebar({ sidebar, side = 'right', inert, children }: SidebarProps) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  if (!sidebar.open || (phone && inert)) return null;
  if (phone) {
    const zClass = side === 'left' ? 'z-30' : 'z-40';
    return (
      <div
        className={`fixed inset-x-0 top-12 bottom-0 ${zClass} flex animate-fade-in flex-col border-t border-line bg-surface-1 shadow-pop`}
      >
        {children}
      </div>
    );
  }
  const { minWidth } = sidebar.spec;
  const borderClass = side === 'left' ? 'border-r border-line' : 'border-l border-line';
  return (
    <div
      inert={inert}
      style={{
        width: `clamp(${minWidth}px, ${dragWidth ?? sidebar.width}px, calc(100vw - ${CANVAS_MIN}px))`,
      }}
      className={`relative flex shrink-0 flex-col ${borderClass}`}
    >
      <ResizeEdge sidebar={sidebar} side={side} onDrag={setDragWidth} />
      {children}
    </div>
  );
}
