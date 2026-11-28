import type { ReactNode } from 'react';
import { annotationLabel } from '@/features/canvas/annotations';
import { useMediaQuery } from '@/app/useMediaQuery';
import type { Topology } from '@/model';
import { useEditor } from '@/model/react';
import { FloatingWindow } from '@/ui/floating-window';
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

function WindowContent({ win, topology }: { win: ConfigWindow; topology: Topology }) {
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
      <Frame win={win} title={title}>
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
      <Frame win={win} title={title}>
        <LinkInspector link={link} topology={topology} />
      </Frame>
    );
  }
  const annotation = topology.annotations[target.id];
  if (!annotation) return null;
  return (
    <Frame win={win} title={annotationLabel(annotation)}>
      <AnnotationInspector annotation={annotation} />
    </Frame>
  );
}

function Frame({
  win,
  title,
  children,
}: {
  win: ConfigWindow;
  title: ReactNode;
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
  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      {windows.map((win) => (
        <WindowContent key={win.target.id} win={win} topology={topology} />
      ))}
    </div>
  );
}
