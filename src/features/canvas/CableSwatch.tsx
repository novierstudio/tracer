import type { Cable } from '@/model';
import type { CableChoice } from './cables';

const SWATCH: Record<Cable, string> = {
  straight: 'M1 5h18',
  crossover: 'M1 5h18',
  fiber: 'M1 5h18',
  coaxial: 'M1 5h18',
  serial: 'M1 5h6l2-4 2 8 2-4h6',
  console: 'M1 5h18',
  // A coiled cord, as a phone line has.
  phone: 'M1 5h4c1-3 2-3 3 0s2 3 3 0 2-3 3 0h4',
};

/** A short sample of how each cable type is drawn on the canvas. */
export function CableSwatch({ cable }: { cable: CableChoice }) {
  return (
    <svg viewBox="0 0 20 10" className="!h-2.5 !w-5" aria-hidden data-cable={cable}>
      {cable === 'auto' ? (
        <>
          <path d="M1 5h7" className="cable-swatch" />
          <path d="M12 5h7" className="cable-swatch" strokeDasharray="2.5 2" />
          <circle cx="10" cy="5" r="1.5" fill="currentColor" />
        </>
      ) : (
        <path d={SWATCH[cable]} className="cable-swatch" />
      )}
    </svg>
  );
}

export const CABLE_TOOLBAR_LABELS: Record<CableChoice, string> = {
  auto: 'Auto',
  straight: 'Straight',
  crossover: 'Crossover',
  fiber: 'Fiber',
  coaxial: 'Coaxial',
  serial: 'Serial',
  console: 'Console',
  phone: 'Phone',
};
