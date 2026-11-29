import {
  ListIcon,
  MailIcon,
  PanelRightCloseIcon,
  PlayIcon,
  PowerIcon,
  TerminalIcon,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { formatShortcut } from '@/app/shell/shortcuts';
import { HostPrompt } from '@/features/desktop/HostPrompt';
import { DeviceTerminal } from '@/features/terminal/Terminal';
import type { Device, DeviceId } from '@/model';
import { useEditor } from '@/model/react';
import { editorStore, type EditorState } from '@/model/store';
import { Button } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/tabs';
import { Tooltip } from '@/ui/tooltip';
import { simulation } from './controller';
import { EventList } from './EventList';
import { selectedFrame, useSimulation } from './store';
import { Timeline } from './Timeline';

// Most sessions never open a packet, so the inspector loads on first use.
const PduInspector = lazy(() =>
  import('./PduInspector').then(({ PduInspector }) => ({ default: PduInspector })),
);

const emptyClass =
  'flex flex-col items-center justify-center gap-1 overflow-y-auto px-6 pb-4 text-center text-xs text-balance text-fg-2';

type Tab = 'events' | 'terminal';

// The shell unmounts this panel while it is closed; reopening it returns to the last tab.
let lastTab: Tab = 'events';

/** The one selected device, whose console or Command Prompt the Terminal tab shows. */
function consoleDevice({ topology, selection }: EditorState) {
  const [id, ...others] = selection.devices;
  if (!id || others.length > 0 || selection.links.length > 0) return undefined;
  return topology.devices[id];
}

const isCliDevice = (device: Device) =>
  device.kind === 'router' || device.kind === 'switch' || device.kind === 'firewall';

const isPromptDevice = (device: Device) =>
  (device.kind === 'pc' && !device.config.iot) || device.kind === 'server';

type SidePanelProps = { onCollapse: () => void; collapseShortcut: string };

function SimulationEvents() {
  const empty = useSimulation((state) => state.frames.length === 0);
  const selected = useSimulation(selectedFrame);
  return (
    <>
      <Timeline />
      {empty ? (
        <div className={cn(emptyClass, 'flex-1')}>
          <span className="mb-1 flex size-9 items-center justify-center rounded-full border border-line bg-surface-2 text-fg-2">
            <MailIcon className="size-4" aria-hidden="true" />
          </span>
          <p className="font-medium text-fg-1">No packets yet</p>
          <p>
            Click <span className="font-medium text-fg-1">Add simple PDU</span> above, or ping from
            a device, then step forward with → or press Play.
          </p>
        </div>
      ) : (
        // The sidebar is narrow, so an opened packet stacks under the list rather than beside it.
        <div className="flex min-h-0 flex-1 flex-col">
          <div
            className={cn(
              'flex min-h-0 flex-col',
              selected ? 'h-[38%] min-h-32 shrink-0 border-b border-line' : 'flex-1',
            )}
          >
            <EventList />
          </div>
          {selected && (
            <Suspense>
              <PduInspector key={selected.id} event={selected} />
            </Suspense>
          )}
        </div>
      )}
    </>
  );
}

function RealtimeEvents() {
  return (
    <div className={cn(emptyClass, 'flex-1')}>
      <p className="font-medium text-fg-1">Events are captured in Simulation mode</p>
      <p>
        Simulation pauses the network so you can step through every frame, hop by hop, and step
        back. Switch with {formatShortcut('toggleMode')}.
      </p>
      <Button size="sm" className="mt-2" onClick={() => simulation.setMode('simulation')}>
        <PlayIcon />
        Switch to Simulation
      </Button>
    </div>
  );
}

export function SidePanel({ onCollapse, collapseShortcut }: SidePanelProps) {
  const [tab, setTab] = useState(lastTab);
  const mode = useSimulation((state) => state.mode);
  const device = useEditor(consoleDevice);
  // Focus follows the terminal only when someone picks its tab, not when the panel reopens or
  // the selection changes.
  const [focusFor, setFocusFor] = useState<DeviceId>();

  const selectTab = (next: string) => {
    lastTab = next === 'terminal' ? 'terminal' : 'events';
    setTab(lastTab);
    setFocusFor(lastTab === 'terminal' ? device?.id : undefined);
  };

  return (
    <section aria-label="Sidebar" className="flex min-h-0 flex-1 flex-col bg-surface-1">
      <Tabs
        value={tab}
        onValueChange={selectTab}
        activationMode="manual"
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-2">
          <TabsList>
            <TabsTrigger value="events">
              <ListIcon />
              Events
            </TabsTrigger>
            <TabsTrigger value="terminal">
              <TerminalIcon />
              Terminal
            </TabsTrigger>
          </TabsList>
          {tab === 'terminal' && device && (isCliDevice(device) || isPromptDevice(device)) && (
            <p className="ml-1 min-w-0 truncate text-xs text-fg-3">
              {device.config.hostname} {isPromptDevice(device) ? 'Command Prompt' : 'console'}
            </p>
          )}
          <Tooltip label="Hide sidebar" shortcut={collapseShortcut}>
            <Button
              variant="ghost"
              size="icon-sm"
              className="ml-auto shrink-0"
              aria-label="Hide sidebar"
              onClick={onCollapse}
            >
              <PanelRightCloseIcon />
            </Button>
          </Tooltip>
        </div>
        <TabsContent value="events" className="flex flex-col">
          {mode === 'simulation' ? <SimulationEvents /> : <RealtimeEvents />}
        </TabsContent>
        {device ? (
          isCliDevice(device) ? (
            <TabsContent value="terminal" className="pr-1 pb-2 pl-3">
              <DeviceTerminal device={device.id} autoFocus={focusFor === device.id} />
            </TabsContent>
          ) : isPromptDevice(device) ? (
            device.powered ? (
              <TabsContent value="terminal" className="pr-1 pb-2 pl-3">
                <HostPrompt device={device.id} autoFocus={focusFor === device.id} />
              </TabsContent>
            ) : (
              <TabsContent value="terminal" className={emptyClass}>
                <PowerIcon className="mb-1 size-5 text-fg-3" aria-hidden="true" />
                <p className="font-medium text-fg-1">{device.config.hostname} is off</p>
                <p>Turn it on to use its Command Prompt.</p>
                <Button
                  size="sm"
                  className="mt-2"
                  onClick={() =>
                    editorStore.getState().setPowered({ device: device.id, powered: true })
                  }
                >
                  Turn on
                </Button>
              </TabsContent>
            )
          ) : (
            <TabsContent value="terminal" className={emptyClass}>
              <p className="font-medium text-fg-1">{device.config.hostname} has no terminal</p>
              <p>Select a router, switch, firewall, PC or server to open its terminal here.</p>
            </TabsContent>
          )
        ) : (
          <TabsContent value="terminal" className={emptyClass}>
            <p className="font-medium text-fg-1">Select a device</p>
            <p>A router or switch console, or a PC&apos;s Command Prompt, opens here.</p>
          </TabsContent>
        )}
      </Tabs>
    </section>
  );
}
