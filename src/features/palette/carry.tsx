import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import type { DeviceModel, DeviceModelId } from '@/devices/catalog';
import { nextHostname } from '@/devices/create';
import { DeviceSprite } from '@/devices/icons';
import { canvasZoom, dropDevice, isOverCanvas } from '@/features/canvas/controller';
import { LABEL_GAP, TILE } from '@/features/canvas/geometry';
import { editorStore } from '@/model/store';

type Point = { x: number; y: number };

/** How far the pointer moves before a press on a tile becomes a carry; less is a click. */
const THRESHOLD = 4;
/** A carried device is lifted to 90%, as one dragged on the canvas is. */
const LIFT = 0.9;
/** The sprite overhangs the tile by 4px each side, as on the canvas. */
const SPRITE = TILE + 8;
/** The tile's own sprite, which a cancelled carry shrinks back into. */
const TILE_SPRITE = 40;
const RETURN_MS = 200;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** Over the canvas the carried device is drawn at the canvas's zoom, as it will land. */
const scaleAt = (point: Point) => LIFT * (isOverCanvas(point) ? canvasZoom() : 1);

/** Places the overlay so the tile's centre, which is the device's centre, sits on `point`. */
const translate = ({ x, y }: Point) => `translate3d(${x - TILE / 2}px, ${y - TILE / 2}px, 0)`;

type Gesture = {
  pointer: number;
  start: Point;
  at: Point;
  tile: HTMLElement;
  /** Set once the pointer passes the threshold. */
  carrying: boolean;
  /** Set once the carry is let go, dropped or called off. */
  done: boolean;
};

/**
 * The device as it will look on the canvas, sprite and name label, fully opaque in a fixed layer
 * over the page. The pointer handlers move it every frame by writing its transform directly.
 */
function CarriedDevice({
  model,
  hostname,
  outer,
  body,
}: {
  model: DeviceModel;
  hostname: string;
  outer: Ref<HTMLDivElement>;
  body: Ref<HTMLDivElement>;
}) {
  return createPortal(
    <div
      ref={outer}
      aria-hidden
      data-testid="carried-device"
      className="pointer-events-none fixed top-0 left-0 z-50 will-change-transform"
    >
      <div
        ref={body}
        className="relative size-12 transition-[scale] duration-150 ease-out motion-reduce:transition-none"
      >
        <DeviceSprite
          name={model.icon}
          className="absolute -top-1 -left-1 size-14 max-w-none [filter:drop-shadow(0_10px_10px_hsl(var(--shadow-color)/0.4))]"
        />
        <div
          className="absolute top-full left-1/2 flex w-0 flex-col items-center whitespace-nowrap"
          style={{ marginTop: LABEL_GAP }}
        >
          <span className="rounded-[4px] bg-surface-0/85 px-1 py-px text-xs leading-4 font-semibold text-fg-1">
            {hostname}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Carrying a model from a palette tile onto the canvas with the pointer, for mouse, pen and touch.
 * A press that moves less than the threshold stays a click. While carried, the device follows the
 * pointer; let go over the canvas, it lands under the pointer and springs to full size, and let go
 * anywhere else, or on Esc, it shrinks back into its tile.
 *
 * Returns the tile's handlers and the overlay to render while a carry is on.
 */
export function useCarry(model: DeviceModel) {
  const [hostname, setHostname] = useState<string | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const outer = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef(0);
  // A carry ends with a pointerup on the tile, which the browser follows with a click.
  const swallowClick = useRef(false);

  const place = (point: Point) => {
    if (outer.current) outer.current.style.transform = translate(point);
    if (body.current) body.current.style.scale = String(scaleAt(point));
  };

  // The overlay mounts under the pointer at the frame the carry starts.
  useLayoutEffect(() => {
    if (hostname !== null && gesture.current) place(gesture.current.at);
  }, [hostname]);

  const finish = () => {
    cancelAnimationFrame(frame.current);
    delete document.documentElement.dataset.cursor;
    gesture.current = null;
    setHostname(null);
  };

  /** Shrinks the device back into its tile and fades it, or just removes it with reduced motion. */
  const sendBack = (current: Gesture) => {
    const element = outer.current;
    if (!element || !body.current || reducedMotion()) return finish();
    const tile = current.tile.querySelector('img, svg')?.getBoundingClientRect();
    const home = tile
      ? { x: tile.left + tile.width / 2, y: tile.top + tile.height / 2 }
      : current.start;
    const options = { duration: RETURN_MS, easing: 'ease-in', fill: 'forwards' } as const;
    element.animate(
      [{ transform: element.style.transform }, { transform: translate(home) }],
      options,
    );
    body.current
      .animate(
        [
          { scale: body.current.style.scale, opacity: 1 },
          { scale: String(TILE_SPRITE / SPRITE), opacity: 0 },
        ],
        options,
      )
      .addEventListener('finish', finish);
  };

  const end = (drop: boolean) => {
    const current = gesture.current;
    if (!current || current.done) return;
    current.done = true;
    if (!current.carrying) {
      gesture.current = null;
      return;
    }
    swallowClick.current = true;
    if (drop && isOverCanvas(current.at)) {
      dropDevice(model.id as DeviceModelId, current.at, { lifted: LIFT, onLanded: finish });
    } else {
      sendBack(current);
    }
  };

  // Esc calls a carry off. It listens first, so the shell's own Esc does nothing else.
  useEffect(() => {
    if (hostname === null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  // A tile that unmounts mid-carry, as when the strip is hidden, leaves no cursor behind.
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      if (gesture.current?.carrying) delete document.documentElement.dataset.cursor;
    },
    [],
  );

  const handlers = {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (!event.isPrimary || event.button !== 0 || gesture.current) return;
      swallowClick.current = false;
      const at = { x: event.clientX, y: event.clientY };
      gesture.current = {
        pointer: event.pointerId,
        start: at,
        at,
        tile: event.currentTarget,
        carrying: false,
        done: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const current = gesture.current;
      if (!current || current.done || event.pointerId !== current.pointer) return;
      current.at = { x: event.clientX, y: event.clientY };
      if (!current.carrying) {
        const moved = Math.hypot(current.at.x - current.start.x, current.at.y - current.start.y);
        if (moved < THRESHOLD) return;
        current.carrying = true;
        document.documentElement.dataset.cursor = 'grabbing';
        const names = Object.values(editorStore.getState().topology.devices).map(
          (device) => device.config.hostname,
        );
        setHostname(nextHostname(model.hostnamePrefix, names));
        return;
      }
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => place(current.at));
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      if (event.pointerId !== gesture.current?.pointer) return;
      gesture.current.at = { x: event.clientX, y: event.clientY };
      end(true);
    },
    onPointerCancel: () => end(false),
    onLostPointerCapture: () => end(false),
    onClickCapture(event: MouseEvent) {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      event.stopPropagation();
    },
  };

  return {
    handlers,
    overlay: hostname !== null && (
      <CarriedDevice model={model} hostname={hostname} outer={outer} body={body} />
    ),
  };
}
