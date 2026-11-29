import { useEffect, useState, type ReactNode } from 'react';
import { annotationLabel } from '@/features/canvas/annotations';
import { canvasBounds } from '@/features/canvas/controller';
import { useMediaQuery } from '@/app/useMediaQuery';
import type { Topology } from '@/model';
import { useEditor } from '@/model/react';
import { FloatingWindow, type Bounds } from '@/ui/floating-window';
import { AnnotationInspector } from './AnnotationInspector';
import { DeviceInspector } from './DeviceInspector';
import './devHandle';
import { LinkInspector } from './LinkInspector';
import { CABLE_LABELS, describeModel, shortPortName } from './view';
import {
  closeWindow,
  MIN_SIZES,
  moveWindow,
  raiseWindow,
  setWindowTab,
  useWindows,
  type ConfigWindow,
} from './windows';

const PHONE_QUERY = '(max-width: 639px)';

function WindowContent({
  win,
  topology,
  bounds,
}: {
  win: ConfigWindow;
  topology: Topology;
  bounds: Bounds;
}) {
  const { target } = win;
  if (target.kind === 'device') {
    const device = topology.devices[target.id];
    if (!device) return null;
    const title = (
      <>
        {device.config.hostname}
        <span className="font-normal text-fg-3"> · {describeModel(device).name}</span>
      </>
    );
    return (
      <Frame win={win} title={title} bounds={bounds}>
        <DeviceInspector
          device={device}
          topology={topology}
          tab={win.tab}
          onTabChange={(tab) => setWindowTab(target.id, tab)}
          focusConsole={win.focusConsole}
        />
      </Frame>
    );
  }
  if (target.kind === 'link') {
    const link = topology.links[target.id];
    if (!link) return null;
    const end = ({ device, port }: typeof link.a) =>
      `${topology.devices[device]?.config.hostname ?? '?'} ${shortPortName(port)}`;
    const title = (
      <>
        {end(link.a)} – {end(link.b)}
        <span className="font-normal text-fg-3"> · {CABLE_LABELS[link.cable]}</span>
      </>
    );
    return (
      <Frame win={win} title={title} bounds={bounds}>
        <LinkInspector link={link} topology={topology} />
      </Frame>
    );
  }
  const annotation = topology.annotations[target.id];
  if (!annotation) return null;
  return (
    <Frame win={win} title={annotationLabel(annotation)} bounds={bounds}>
      <AnnotationInspector annotation={annotation} />
    </Frame>
  );
}

function useCanvasBounds(): Bounds {
  const [bounds, setBounds] = useState<Bounds>(canvasBounds);
  useEffect(() => {
    const update = () => {
      const next = canvasBounds();
      setBounds((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.right === next.right &&
        prev.bottom === next.bottom
          ? prev
          : next,
      );
    };
    update();
    window.addEventListener('resize', update);
    const canvas = document.querySelector('[aria-label="Canvas"]');
    const observer = canvas ? new ResizeObserver(update) : undefined;
    if (canvas && observer) observer.observe(canvas);
    return () => {
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, []);
  return bounds;
}

function Frame({
  win,
  title,
  bounds,
  children,
}: {
  win: ConfigWindow;
  title: ReactNode;
  bounds: Bounds;
  children: ReactNode;
}) {
  const fill = useMediaQuery(PHONE_QUERY);
  const id = win.target.id;
  return (
    <FloatingWindow
      name={id}
      title={title}
      rect={win.rect}
      minSize={MIN_SIZES[win.target.kind]}
      bounds={bounds}
      z={win.z}
      fill={fill}
      focusRequest={win.opened}
      onRaise={() => raiseWindow(id)}
      onClose={() => closeWindow(id)}
      onRectChange={(rect) => moveWindow(id, rect)}
    >
      <div className="flex min-h-0 flex-1 flex-col pt-3">{children}</div>
    </FloatingWindow>
  );
}

/** Every open config window, floating over the canvas. */
export function ConfigWindows() {
  const windows = useWindows();
  const topology = useEditor((state) => state.topology);
  const bounds = useCanvasBounds();
  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      {windows.map((win) => (
        <WindowContent key={win.target.id} win={win} topology={topology} bounds={bounds} />
      ))}
    </div>
  );
}
