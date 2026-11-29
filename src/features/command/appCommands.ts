import {
  AppWindowIcon,
  GalleryHorizontalIcon,
  InfoIcon,
  KeyboardIcon,
  MaximizeIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PanelRightIcon,
  PlayIcon,
  RadioIcon,
  SunIcon,
  XIcon,
} from 'lucide-react';
import type { HelpDialog } from '@/app/shell/HelpDialogs';
import type { ShortcutId } from '@/app/shell/shortcuts';
import type { Mode } from '@/app/shell/TopBar';
import { setThemePref } from '@/app/theme';
import { canOpenSelected, closeAllWindows, windowStore } from '@/features/inspector/windows';
import type { Command } from './registry';

export type ShellActions = {
  mode: Mode;
  runShortcut: (id: ShortcutId) => void;
  openHelp: (dialog: HelpDialog) => void;
};

// Commands for what the shell can do today. Features register their own commands as they land.
export function appCommands({ mode, runShortcut, openHelp }: ShellActions): Command[] {
  const viaShortcut = (shortcut: ShortcutId) => ({ shortcut, run: () => runShortcut(shortcut) });
  return [
    {
      id: 'view.togglePalette',
      title: 'Toggle device palette',
      group: 'View',
      keywords: ['bottom', 'strip', 'panel', 'devices', 'catalog'],
      icon: GalleryHorizontalIcon,
      ...viaShortcut('togglePalette'),
    },
    {
      id: 'view.openConfig',
      title: 'Open config',
      group: 'View',
      keywords: ['window', 'inspector', 'properties', 'settings', 'cli', 'desktop'],
      icon: AppWindowIcon,
      enabled: canOpenSelected,
      ...viaShortcut('openConfig'),
    },
    {
      id: 'view.closeWindows',
      title: 'Close all config windows',
      group: 'View',
      keywords: ['window', 'inspector', 'dismiss'],
      icon: XIcon,
      enabled: () => windowStore.getState().windows.length > 0,
      run: closeAllWindows,
    },
    {
      id: 'view.toggleSidebar',
      title: 'Toggle sidebar',
      group: 'View',
      keywords: ['panel', 'timeline', 'events', 'terminal', 'console', 'right'],
      icon: PanelRightIcon,
      ...viaShortcut('toggleSidebar'),
    },
    {
      id: 'view.focusMode',
      title: 'Toggle focus mode',
      group: 'View',
      keywords: ['zen', 'fullscreen', 'hide panels', 'canvas'],
      icon: MaximizeIcon,
      ...viaShortcut('focusMode'),
    },
    {
      id: 'mode.simulation',
      title: 'Switch to Simulation mode',
      group: 'Mode',
      keywords: ['step', 'packets', 'toggle'],
      icon: PlayIcon,
      enabled: () => mode === 'realtime',
      ...viaShortcut('toggleMode'),
    },
    {
      id: 'mode.realtime',
      title: 'Switch to Realtime mode',
      group: 'Mode',
      keywords: ['live', 'toggle'],
      icon: RadioIcon,
      enabled: () => mode === 'simulation',
      ...viaShortcut('toggleMode'),
    },
    {
      id: 'theme.light',
      title: 'Light theme',
      group: 'Theme',
      keywords: ['appearance', 'colour', 'color'],
      icon: SunIcon,
      run: () => setThemePref('light'),
    },
    {
      id: 'theme.dark',
      title: 'Dark theme',
      group: 'Theme',
      keywords: ['appearance', 'colour', 'color'],
      icon: MoonIcon,
      run: () => setThemePref('dark'),
    },
    {
      id: 'theme.system',
      title: 'Match system theme',
      group: 'Theme',
      keywords: ['appearance', 'colour', 'color', 'auto', 'os'],
      icon: MonitorIcon,
      run: () => setThemePref('system'),
    },
    {
      id: 'help.shortcuts',
      title: 'Keyboard shortcuts',
      group: 'Help',
      keywords: ['cheat sheet', 'keys', 'hotkeys'],
      icon: KeyboardIcon,
      ...viaShortcut('showShortcuts'),
    },
    {
      id: 'help.about',
      title: 'About Tracer',
      group: 'Help',
      keywords: ['version', 'licence', 'license', 'cisco', 'github'],
      icon: InfoIcon,
      run: () => openHelp('about'),
    },
    {
      id: 'dev.gallery',
      title: 'Open design system gallery',
      group: 'Developer',
      keywords: ['dev', 'ui', 'components', 'tokens'],
      icon: PaletteIcon,
      run: () => {
        window.location.hash = '#/dev/ui';
      },
    },
  ];
}
