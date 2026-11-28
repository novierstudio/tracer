import { MinimizeIcon } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { Group, Panel, Separator, usePanelRef, type Layout } from 'react-resizable-panels';
import { Canvas } from '@/features/canvas/Canvas';
import { canvasEscape, canvasShortcuts, isCanvasTarget } from '@/features/canvas/controller';
import { appCommands } from '@/features/command/appCommands';
import { CommandPalette } from '@/features/command/CommandPalette';
import { useRegisterCommands } from '@/features/command/registry';
import { FileDialogs } from '@/features/files/FileDialogs';
import { fileSession } from '@/features/files/session';
import { ConfigWindows } from '@/features/inspector/ConfigWindows';
import { canOpenSelected, openSelectedWindow } from '@/features/inspector/windows';
import { OnboardingLayer } from '@/features/onboarding/OnboardingLayer';
import { DeviceStrip, type PaletteSection } from '@/features/palette/DeviceStrip';
import { LabSettingsDialog } from '@/features/settings/LabSettings';
import { BottomPanel } from '@/features/simulation/BottomPanel';
import { simulation } from '@/features/simulation/controller';
import { useSimulation } from '@/features/simulation/store';
import { Button } from '@/ui/button';
import { cn } from '@/ui/cn';
import { editorStore } from '@/model/store';
import { Kbd } from '@/ui/kbd';
import { readJson, safeStorage } from '../storage';
import { HelpDialogs, type HelpDialog } from './HelpDialogs';
import { Rail } from './Rail';
import { formatShortcut, matchShortcut, SHORTCUTS, type ShortcutId } from './shortcuts';
import { StatusBar } from './StatusBar';
import { TopBar, type Mode } from './TopBar';

const BOTTOM_MIN_PX = 140;
const STRIP_KEY = 'tracer.layout.deviceStrip';

function usePersistedLayout(id: string, panelIds: string[], fallback?: Layout) {
  const key = `tracer.layout.${id}`;
  const [defaultLayout] = useState(() => {
    const saved = readJson(key, (value): Layout | undefined => {
      if (typeof value !== 'object' || value === null) return undefined;
      const layout = value as Record<string, unknown>;
      // A layout saved with other panels (the old inspector) no longer fits.
      const valid =
        Object.keys(layout).length === panelIds.length &&
        panelIds.every((panel) => typeof layout[panel] === 'number');
      return valid ? (layout as Layout) : undefined;
    });
    return saved ?? fallback;
  });
  const onLayoutChanged = useCallback(
    (layout: Layout) => safeStorage.setItem(key, JSON.stringify(layout)),
    [key],
  );
  return { defaultLayout, onLayoutChanged };
}

type CollapsibleOptions = { initiallyCollapsed: boolean; minPx?: number; openSize?: string };

// The library owns panel sizes; this mirrors whether a panel is collapsed so the UI can show it.
// A panel that starts collapsed has no previous size, so the library expands it to its minimum;
// `openSize` gives it a roomier first size instead.
function useCollapsible({ initiallyCollapsed, minPx = 0, openSize }: CollapsibleOptions) {
  const ref = usePanelRef();
  const [collapsed, setCollapsed] = useState(initiallyCollapsed);
  const expand = () => {
    const panel = ref.current;
    if (!panel?.isCollapsed()) return;
    panel.expand();
    if (openSize && panel.getSize().inPixels <= minPx + 1) panel.resize(openSize);
  };
  return {
    ref,
    collapsed,
    onResize: () => setCollapsed(ref.current?.isCollapsed() ?? false),
    expand,
    toggle: () => (ref.current?.isCollapsed() ? expand() : ref.current?.collapse()),
  };
}

function ResizeHandle({ orientation }: { orientation: 'horizontal' | 'vertical' }) {
  return (
    <Separator
      className={cn(
        'relative bg-line transition-colors duration-150 outline-none data-[separator=active]:bg-accent data-[separator=hover]:bg-accent focus-visible:bg-accent',
        orientation === 'horizontal' ? 'w-px' : 'h-px',
      )}
    />
  );
}

// Enter on a button or link presses it, so it opens a config window only from the canvas itself.
const isControl = (target: EventTarget | null) =>
  target instanceof Element && !!target.closest('button, a[href]');

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

export function Shell() {
  const mode = useSimulation((state) => state.mode);
  const [focus, setFocus] = useState(false);
  const [section, setSection] = useState<PaletteSection>('devices');
  const [help, setHelp] = useState<HelpDialog | null>(null);
  const [commandsOpen, setCommandsOpen] = useState(false);

  const bottomLayout = usePersistedLayout('bottom', ['canvas', 'bottom'], {
    canvas: 100,
    bottom: 0,
  });
  const [stripOpen, setStripOpen] = useState(
    () => readJson(STRIP_KEY, (value) => (typeof value === 'boolean' ? value : undefined)) ?? true,
  );
  const bottom = useCollapsible({
    initiallyCollapsed: bottomLayout.defaultLayout?.bottom === 0,
    minPx: BOTTOM_MIN_PX,
    openSize: '35%',
  });

  const showStrip = (open: boolean) => {
    setStripOpen(open);
    safeStorage.setItem(STRIP_KEY, JSON.stringify(open));
  };
  const toggleStrip = () => showStrip(!stripOpen);

  const changeMode = (next: Mode) => {
    simulation.setMode(next);
    if (next === 'simulation') bottom.expand();
  };

  const selectSection = (next: PaletteSection) => {
    if (stripOpen && section === next) return showStrip(false);
    setSection(next);
    showStrip(true);
  };

  const runShortcut = (id: ShortcutId, event?: KeyboardEvent) => {
    const panelAction = (show: () => void, toggle: () => void) => () => {
      if (!focus) return toggle();
      setFocus(false);
      show();
    };
    const actions: Record<ShortcutId, (event?: KeyboardEvent) => void> = {
      ...canvasShortcuts,
      commandPalette: () => setCommandsOpen((open) => !open),
      undo: () => editorStore.getState().undo(),
      redo: () => editorStore.getState().redo(),
      save: () => void fileSession.save(),
      saveAs: () => void fileSession.saveAs(),
      open: () => void fileSession.open(),
      togglePalette: panelAction(() => showStrip(true), toggleStrip),
      toggleBottom: panelAction(bottom.expand, bottom.toggle),
      focusMode: () => setFocus((on) => !on),
      toggleMode: () => changeMode(mode === 'realtime' ? 'simulation' : 'realtime'),
      showShortcuts: () => setHelp('shortcuts'),
      openConfig: openSelectedWindow,
    };
    actions[id](event);
  };

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const id = matchShortcut(event);
    const typing = isEditable(event.target) && !(id && SHORTCUTS[id].inTextFields);
    if (event.defaultPrevented || typing) return;
    if (event.key === 'Escape' && canvasEscape()) return event.preventDefault();
    if (focus && event.key === 'Escape') return setFocus(false);
    if (!id || (SHORTCUTS[id].canvasOnly && !isCanvasTarget(event.target))) return;
    if (id === 'openConfig' && (isControl(event.target) || !canOpenSelected())) return;
    event.preventDefault();
    runShortcut(id, event);
  });

  useEffect(() => {
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useRegisterCommands(appCommands({ mode, runShortcut, openHelp: setHelp }));

  const workspace = (
    <Group
      orientation="vertical"
      id="bottom"
      className="min-h-0 flex-1"
      defaultLayout={bottomLayout.defaultLayout}
      onLayoutChanged={bottomLayout.onLayoutChanged}
    >
      <Panel id="canvas" minSize={160} className="relative">
        <Canvas fullscreen={focus}>
          {focus && (
            <Button size="sm" className="shadow-pop" onClick={() => setFocus(false)}>
              <MinimizeIcon />
              Exit focus mode
              <Kbd className="-mr-1">{formatShortcut('focusMode')}</Kbd>
            </Button>
          )}
        </Canvas>
        <OnboardingLayer />
      </Panel>
      <ResizeHandle orientation="vertical" />
      <Panel
        id="bottom"
        panelRef={bottom.ref}
        onResize={bottom.onResize}
        collapsible
        minSize={BOTTOM_MIN_PX}
        inert={focus}
      >
        {!bottom.collapsed && (
          <BottomPanel
            onCollapse={bottom.toggle}
            collapseShortcut={formatShortcut('toggleBottom')}
          />
        )}
      </Panel>
    </Group>
  );

  // The device strip docks under the canvas and the Events/Terminal panel, always in reach.
  const workspaceWithStrip = (
    <div className="flex min-w-0 flex-1 flex-col">
      {workspace}
      {stripOpen && <DeviceStrip section={section} onSectionChange={setSection} inert={focus} />}
    </div>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div inert={focus} className="contents">
        <TopBar
          mode={mode}
          onModeChange={changeMode}
          onOpenHelp={setHelp}
          onOpenCommands={() => setCommandsOpen(true)}
          panels={{
            palette: { id: 'togglePalette', open: stripOpen, onToggle: toggleStrip },
            bottom: { id: 'toggleBottom', open: !bottom.collapsed, onToggle: bottom.toggle },
          }}
        />
      </div>
      <div className="flex min-h-0 flex-1">
        <Rail active={stripOpen ? section : null} onSelect={selectSection} inert={focus} />
        {workspaceWithStrip}
      </div>
      <StatusBar mode={mode} onOpenHelp={setHelp} inert={focus} />

      <ConfigWindows />
      <HelpDialogs open={help} onOpenChange={setHelp} />
      <CommandPalette open={commandsOpen} onOpenChange={setCommandsOpen} />
      <FileDialogs />
      <LabSettingsDialog />
    </div>
  );
}
