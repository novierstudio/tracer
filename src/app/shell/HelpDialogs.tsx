import { Dialog, DialogContent } from '@/ui/dialog';
import { Kbd } from '@/ui/kbd';
import { SHORTCUTS, formatShortcut, type ShortcutId } from './shortcuts';

export type HelpDialog = 'shortcuts' | 'about';

type HelpDialogsProps = {
  open: HelpDialog | null;
  onOpenChange: (open: HelpDialog | null) => void;
};

export function HelpDialogs({ open, onOpenChange }: HelpDialogsProps) {
  const close = (next: boolean) => {
    if (!next) onOpenChange(null);
  };
  return (
    <>
      <Dialog open={open === 'shortcuts'} onOpenChange={close}>
        <DialogContent title="Keyboard shortcuts" className="sm:max-w-3xl">
          {/* Two columns that read top to bottom, so neighbouring shortcuts stay together. */}
          <ul className="gap-x-8 sm:columns-2">
            {(Object.keys(SHORTCUTS) as ShortcutId[]).map((id) => (
              <li
                key={id}
                className="flex h-9 break-inside-avoid items-center justify-between gap-4 border-b border-line"
              >
                <span className="text-fg-2">{SHORTCUTS[id].label}</span>
                <Kbd>{formatShortcut(id)}</Kbd>
              </li>
            ))}
            <li className="flex h-9 break-inside-avoid items-center justify-between gap-4 border-b border-line">
              <span className="text-fg-2">Leave focus mode</span>
              <Kbd>Esc</Kbd>
            </li>
            <li className="flex h-9 break-inside-avoid items-center justify-between gap-4 border-b border-line">
              <span className="text-fg-2">Pan the canvas</span>
              <Kbd>Right or middle drag</Kbd>
            </li>
          </ul>
        </DialogContent>
      </Dialog>
      <Dialog open={open === 'about'} onOpenChange={close}>
        <DialogContent
          title="About Tracer"
          description="A browser network simulator for learning how networks work."
        >
          <p className="text-sm text-fg-2">
            Tracer is an independent project and is not affiliated with or endorsed by Cisco
            Systems. Cisco and Packet Tracer are trademarks of Cisco Systems, Inc.
          </p>
          <p className="text-sm text-fg-2">
            Open source under the MIT licence.{' '}
            <a
              href="https://github.com/novierstudio/tracer"
              target="_blank"
              rel="noreferrer"
              className="text-accent-text underline-offset-2 hover:underline"
            >
              View the source on GitHub
            </a>
          </p>
          <p className="text-sm text-fg-2">
            Device icons use the stroked-toon look from{' '}
            <a
              href="https://github.com/sloemo01/isom3trics"
              target="_blank"
              rel="noreferrer"
              className="text-accent-text underline-offset-2 hover:underline"
            >
              isom3trics
            </a>{' '}
            by sloemo01, under the MIT licence.
          </p>
        </DialogContent>
      </Dialog>
    </>
  );
}
