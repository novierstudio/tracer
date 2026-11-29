import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import { canvasBounds, focusCanvas } from '@/features/canvas/controller';
import type { AnnotationId, DeviceId, LinkId, Topology } from '@/model';
import { editorStore } from '@/model/store';
import type { Rect, Size } from '@/ui/floating-window';
import type { DeviceTab } from './DeviceInspector';

/** What a config window shows. Ids carry their kind's prefix, so an id alone names a window. */
export type WindowTarget =
  | { kind: 'device'; id: DeviceId }
  | { kind: 'link'; id: LinkId }
  | { kind: 'annotation'; id: AnnotationId };

export type ConfigWindow = {
  target: WindowTarget;
  rect: Rect;
  /** Stacking order: the highest is in front. */
  z: number;
  tab: DeviceTab;
  /** Focus the CLI when it mounts: the window just opened on it, or someone picked its tab. */
  focusConsole: boolean;
  /** Bumped on every open, so asking for a window that is already up focuses it again. */
  opened: number;
};

type WindowState = {
  /** In the order they opened, which is also their DOM order: moving a node would reload iframes. */
  windows: ConfigWindow[];
  /** Each item's last window rect, kept for the session. */
  rects: Record<string, Rect>;
  seq: number;
};

// A device window is as tall as the viewport allows, as the inspector pane was, so the CLI shows a
// screenful of output before IOS pages it.
export const DEFAULT_SIZES: Record<WindowTarget['kind'], Size> = {
  device: { width: 640, height: Number.POSITIVE_INFINITY },
  link: { width: 380, height: 520 },
  annotation: { width: 340, height: 500 },
};

export const MIN_SIZES: Record<WindowTarget['kind'], Size> = {
  device: { width: 380, height: 320 },
  link: { width: 300, height: 240 },
  annotation: { width: 280, height: 240 },
};

const CASCADE_STEP = 28;
const CASCADE_STEPS = 8;
const TOP = 8;
const EDGE = 16;

/**
 * New windows open at the canvas's right, each one step down and left of the last, so the middle
 * of the canvas stays in view. They stay inside the canvas, clear of the sidebar and the strip.
 */
function cascade(kind: WindowTarget['kind'], open: number): Rect {
  const area = canvasBounds();
  const step = (open % CASCADE_STEPS) * CASCADE_STEP;
  const width = Math.min(DEFAULT_SIZES[kind].width, area.right - area.left - 2 * EDGE);
  const y = area.top + TOP + step;
  return {
    width,
    height: Math.min(DEFAULT_SIZES[kind].height, area.bottom - y - EDGE),
    x: Math.max(area.left + EDGE, area.right - width - EDGE - step),
    y,
  };
}

export const windowStore = createStore<WindowState>(() => ({ windows: [], rects: {}, seq: 0 }));

export const useWindows = () => useStore(windowStore, (state) => state.windows);

const update = (id: string, edit: (win: ConfigWindow) => ConfigWindow) =>
  windowStore.setState(({ windows }) => ({
    windows: windows.map((win) => (win.target.id === id ? edit(win) : win)),
  }));

/**
 * Opens an item's window in front, or brings its open one forward. A `tab` switches a device's
 * window to it; a new device window starts on its CLI, Desktop or GUI, or Config when it has none.
 */
export function openWindow(target: WindowTarget, tab?: DeviceTab) {
  windowStore.setState(({ windows, rects, seq }) => {
    const next = seq + 1;
    const existing = windows.find((win) => win.target.id === target.id);
    if (existing) {
      return {
        seq: next,
        windows: windows.map((win) =>
          win === existing
            ? {
                ...win,
                z: next,
                opened: next,
                ...(tab && { tab, focusConsole: tab === 'console' }),
              }
            : win,
        ),
      };
    }
    const win: ConfigWindow = {
      target,
      rect: rects[target.id] ?? cascade(target.kind, windows.length),
      z: next,
      tab: tab ?? 'console',
      focusConsole: true,
      opened: next,
    };
    return { seq: next, windows: [...windows, win] };
  });
}

export function raiseWindow(id: string) {
  windowStore.setState(({ windows, seq }) => {
    const top = Math.max(...windows.map((win) => win.z));
    const win = windows.find((candidate) => candidate.target.id === id);
    if (!win || win.z === top) return {};
    const next = seq + 1;
    return {
      seq: next,
      windows: windows.map((current) =>
        current.target.id === id ? { ...current, z: next } : current,
      ),
    };
  });
}

export function closeWindow(id: string) {
  windowStore.setState(({ windows }) => ({
    windows: windows.filter((win) => win.target.id !== id),
  }));
  focusCanvas();
}

export function closeAllWindows() {
  if (windowStore.getState().windows.length === 0) return;
  windowStore.setState({ windows: [] });
  focusCanvas();
}

export function moveWindow(id: string, rect: Rect) {
  windowStore.setState(({ rects }) => ({ rects: { ...rects, [id]: rect } }));
  update(id, (win) => ({ ...win, rect }));
}

export function setWindowTab(id: string, tab: DeviceTab) {
  update(id, (win) => ({ ...win, tab, focusConsole: tab === 'console' }));
}

/** The one selected device, link or annotation, if exactly one thing is selected. */
function selectedTarget(): WindowTarget | undefined {
  const { devices, links, annotations } = editorStore.getState().selection;
  if (devices.length + links.length + annotations.length !== 1) return undefined;
  if (devices[0]) return { kind: 'device', id: devices[0] };
  if (links[0]) return { kind: 'link', id: links[0] };
  if (annotations[0]) return { kind: 'annotation', id: annotations[0] };
  return undefined;
}

export const canOpenSelected = () => selectedTarget() !== undefined;

export function openSelectedWindow() {
  const target = selectedTarget();
  if (target) openWindow(target);
}

/** Selects the device and opens its window on the CLI or Desktop tab. */
export function openDeviceConsole(device: DeviceId) {
  editorStore.getState().select({ devices: [device], links: [] });
  openWindow({ kind: 'device', id: device }, 'console');
}

const exists = (topology: Topology, target: WindowTarget) =>
  target.kind === 'device'
    ? !!topology.devices[target.id]
    : target.kind === 'link'
      ? !!topology.links[target.id]
      : !!topology.annotations[target.id];

// A window closes with its item, and every window closes when another lab opens, since its ids may
// name different things there.
editorStore.subscribe((state, previous) => {
  if (state.topology === previous.topology && state.generation === previous.generation) return;
  const { windows } = windowStore.getState();
  if (
    state.generation !== previous.generation ||
    state.topology.meta.createdAt !== previous.topology.meta.createdAt
  ) {
    windowStore.setState({ windows: [], rects: {} });
    return;
  }
  const kept = windows.filter((win) => exists(state.topology, win.target));
  if (kept.length !== windows.length) windowStore.setState({ windows: kept });
});
