import { XIcon } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { Button } from './button';
import { cn } from './cn';

export type Size = { width: number; height: number };
export type Rect = Size & { x: number; y: number };

const MARGIN = 8;

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}
const viewportKey = () => `${window.innerWidth}x${window.innerHeight}`;

function useViewport(): Size {
  const [width, height] = useSyncExternalStore(subscribeResize, viewportKey).split('x').map(Number);
  return { width: width!, height: height! };
}

/** Fits a window inside the viewport, shrinking it only when the viewport is smaller. */
function clamp(rect: Rect, min: Size, viewport: Size): Rect {
  const fit = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
  const width = fit(rect.width, Math.min(min.width, viewport.width), viewport.width - 2 * MARGIN);
  const height = fit(
    rect.height,
    Math.min(min.height, viewport.height),
    viewport.height - 2 * MARGIN,
  );
  return {
    width,
    height,
    x: fit(rect.x, MARGIN, viewport.width - width - MARGIN),
    y: fit(rect.y, MARGIN, viewport.height - height - MARGIN),
  };
}

type Props = {
  /** Names the window in the DOM as `data-window`, for tests. */
  name: string;
  title: ReactNode;
  rect: Rect;
  minSize: Size;
  z: number;
  /** Below phone width the window fills the screen like a sheet and does not move. */
  fill: boolean;
  /** Changes each time the window is asked to take focus. */
  focusRequest: number;
  onRaise: () => void;
  onClose: () => void;
  onRectChange: (rect: Rect) => void;
  className?: string;
  children: ReactNode;
};

/**
 * A non-modal window over the page: drag it by its title bar, resize it from its corner, and close
 * it with Esc or its close button. It never traps focus, so the page behind stays usable.
 */
export function FloatingWindow({
  name,
  title,
  rect,
  minSize,
  z,
  fill,
  focusRequest,
  onRaise,
  onClose,
  onRectChange,
  className,
  children,
}: Props) {
  const titleId = useId();
  const root = useRef<HTMLElement>(null);
  const viewport = useViewport();
  const [live, setLive] = useState<Rect | null>(null);
  const shown = clamp(live ?? rect, minSize, viewport);

  // Focus moves in on open, to a terminal the window shows if it has one.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const element = root.current;
      if (!element || element.contains(document.activeElement)) return;
      const terminal = element.querySelector<HTMLElement>('.xterm-helper-textarea');
      (terminal ?? element).focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  const startGesture = (mode: 'move' | 'resize') => (event: PointerEvent<HTMLElement>) => {
    if (fill || event.button !== 0) return;
    if (mode === 'move' && (event.target as Element).closest('button')) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const start = shown;
    const origin = { x: event.clientX, y: event.clientY };
    let last = start;
    const move = (next: globalThis.PointerEvent) => {
      const dx = next.clientX - origin.x;
      const dy = next.clientY - origin.y;
      last =
        mode === 'move'
          ? { ...start, x: start.x + dx, y: start.y + dy }
          : {
              ...start,
              width: Math.min(start.width + dx, window.innerWidth - start.x - MARGIN),
              height: Math.min(start.height + dy, window.innerHeight - start.y - MARGIN),
            };
      setLive(last);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      setLive(null);
      if (last !== start) onRectChange(clamp(last, minSize, viewport));
    };
    handle.setPointerCapture(event.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };

  // Esc a control inside already used (a field reverting, a terminal) is left to it, as are keys
  // from portalled menus, which React bubbles here though they sit outside the window.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (!root.current?.contains(event.target as Node)) return;
    event.preventDefault();
    onClose();
  };

  return (
    <section
      ref={root}
      role="dialog"
      data-window={name}
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      onPointerDownCapture={onRaise}
      onFocusCapture={onRaise}
      onKeyDown={onKeyDown}
      style={
        fill
          ? { zIndex: z }
          : { zIndex: z, left: shown.x, top: shown.y, width: shown.width, height: shown.height }
      }
      className={cn(
        'pointer-events-auto fixed flex flex-col bg-surface-1 text-fg-1 outline-none',
        fill ? 'inset-0' : 'rounded-xl border border-line shadow-pop',
        className,
      )}
    >
      <header
        onPointerDown={startGesture('move')}
        className={cn(
          'flex h-9 shrink-0 items-center gap-2 border-b border-line bg-surface-2/60 pr-1 pl-3 select-none',
          !fill && 'touch-none rounded-t-xl',
        )}
      >
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-xs font-semibold text-fg-1">
          {title}
        </h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close window" onClick={onClose}>
          <XIcon />
        </Button>
      </header>
      <div className={cn('flex min-h-0 flex-1 flex-col overflow-hidden', !fill && 'rounded-b-xl')}>
        {children}
      </div>
      {!fill && (
        <div
          aria-hidden="true"
          onPointerDown={startGesture('resize')}
          className="absolute -right-1 -bottom-1 z-20 size-5 cursor-nwse-resize touch-none"
        />
      )}
    </section>
  );
}
