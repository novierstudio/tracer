import { MinimizeIcon } from 'lucide-react';
import { useEffect, useEffectEvent, useState } from 'react';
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
import { DeviceStrip } from '@/features/palette/DeviceStrip';
import { LabSettingsDialog } from '@/features/settings/LabSettings';
import { simulation } from '@/features/simulation/controller';
import { SidePanel } from '@/features/simulation/SidePanel';
import { useSimulation } from '@/features/simulation/store';
import { Button } from '@/ui/button';
import { editorStore } from '@/model/store';
import { Kbd } from '@/ui/kbd';
import { HelpDialogs, type HelpDialog } from './HelpDialogs';
import { formatShortcut, matchShortcut, SHORTCUTS, type ShortcutId } from './shortcuts';
import { Sidebar, usePaletteSidebar, useSidebar } from './Sidebar';
import { TopBar, type Mode } from './TopBar';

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
  const [help, setHelp] = useState<HelpDialog | null>(null);
  const [commandsOpen, setCommandsOpen] = useState(false);

  const sidebar = useSidebar();
  const palette = usePaletteSidebar();

  const changeMode = (next: Mode) => {
    simulation.setMode(next);
    if (next === 'simulation') sidebar.setOpen(true);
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
      togglePalette: panelAction(() => palette.setOpen(true), palette.toggle),
      toggleSidebar: panelAction(() => sidebar.setOpen(true), sidebar.toggle),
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

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <div inert={focus} className="contents">
        <TopBar
          mode={mode}
          onModeChange={changeMode}
          onOpenHelp={setHelp}
          onOpenCommands={() => setCommandsOpen(true)}
          panels={{
            palette: { id: 'togglePalette', open: palette.open, onToggle: palette.toggle },
            sidebar: { id: 'toggleSidebar', open: sidebar.open, onToggle: sidebar.toggle },
          }}
        />
      </div>
      {/* Both sidebars span top-bar to viewport bottom beside the full-height canvas. */}
      <div className="flex min-h-0 flex-1">
        <Sidebar sidebar={palette} side="left" inert={focus}>
          <DeviceStrip
            onCollapse={() => palette.setOpen(false)}
            collapseShortcut={formatShortcut('togglePalette')}
          />
        </Sidebar>
        <div className="relative min-w-0 flex-1">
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
        </div>
        <Sidebar sidebar={sidebar} inert={focus}>
          <SidePanel
            onCollapse={() => sidebar.setOpen(false)}
            collapseShortcut={formatShortcut('toggleSidebar')}
          />
        </Sidebar>
      </div>

      <ConfigWindows />
      <HelpDialogs open={help} onOpenChange={setHelp} />
      <CommandPalette open={commandsOpen} onOpenChange={setCommandsOpen} />
      <FileDialogs />
      <LabSettingsDialog />
    </div>
  );
}
