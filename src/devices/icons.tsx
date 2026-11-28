import type { ReactNode, SVGProps } from 'react';
import type { DeviceIconName } from './catalog';

const ACCENT = 'var(--accent-text)';

const GLYPHS: Record<DeviceIconName, ReactNode> = {
  router: (
    <>
      <circle cx="24" cy="24" r="14.5" />
      <path d="M14 24h7m0 0c4 0 5-7.5 10.5-7.5M21 24c4 0 5 7.5 10.5 7.5" />
      <circle cx="21" cy="24" r="3" fill={ACCENT} stroke="none" />
    </>
  ),
  switch: (
    <>
      <rect x="8" y="16" width="32" height="16" rx="3.5" />
      <path d="M14 21.5v5M19 21.5v5M24 21.5v5M29 21.5v5" />
      <circle cx="34.5" cy="24" r="2" fill={ACCENT} stroke="none" />
    </>
  ),
  'multilayer-switch': (
    <>
      <rect x="8" y="22" width="32" height="14" rx="3.5" />
      <path d="M14 27v4M19 27v4M24 27v4M29 27v4" />
      <circle cx="34.5" cy="29" r="2" fill={ACCENT} stroke="none" />
      <path d="M15 15h18m-3.5-3.5L33 15l-3.5 3.5" stroke={ACCENT} />
    </>
  ),
  pc: (
    <>
      <rect x="9" y="11" width="30" height="20" rx="3" fill={ACCENT} fillOpacity="0.16" />
      <path d="M24 31v5m-6 1h12" />
    </>
  ),
  laptop: (
    <>
      <rect x="12" y="13" width="24" height="16" rx="2.5" fill={ACCENT} fillOpacity="0.16" />
      <path d="M7.5 34.5h33" />
    </>
  ),
  server: (
    <>
      <rect x="11" y="9.5" width="26" height="7" rx="2" />
      <rect x="11" y="20.5" width="26" height="7" rx="2" />
      <rect x="11" y="31.5" width="26" height="7" rx="2" />
      <path d="M23 13h8M23 24h8M23 35h8" />
      <circle cx="16.5" cy="13" r="1.5" fill={ACCENT} stroke="none" />
      <circle cx="16.5" cy="24" r="1.5" fill={ACCENT} stroke="none" />
      <circle cx="16.5" cy="35" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  // A thin box that sends what it hears both ways at once.
  hub: (
    <>
      <rect x="8" y="17" width="32" height="14" rx="3.5" />
      <path d="M14 24h20M17.5 20.5 14 24l3.5 3.5M30.5 20.5 34 24l-3.5 3.5" stroke={ACCENT} />
    </>
  ),
  // A puck on the ceiling, with the waves it sends.
  'access-point': (
    <>
      <rect x="12" y="29" width="24" height="9" rx="4.5" />
      <path d="M18.5 22.5a8 8 0 0 1 11 0M14.5 18a14 14 0 0 1 19 0" stroke={ACCENT} />
      <circle cx="24" cy="33.5" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  // A home router: a box with two antennas and its waves.
  'wireless-router': (
    <>
      <rect x="9" y="26" width="30" height="11" rx="3" />
      <path d="M15 26v-9M33 26v-9" />
      <path d="M20 17.5a6 6 0 0 1 8 0M17 13.5a11 11 0 0 1 14 0" stroke={ACCENT} />
      <path d="M15 31.5h2M20 31.5h2M25 31.5h2" />
    </>
  ),
  // A brick wall: a firewall.
  firewall: (
    <>
      <rect x="9" y="12" width="30" height="24" rx="3" />
      <path d="M9 20h30M9 28h30M19 12v8M29 20v8M19 28v8" />
      <circle cx="34" cy="16" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  cloud: (
    <path
      d="M15 34a7 7 0 0 1-1-13.9 10 10 0 0 1 19.3-2.4A8.2 8.2 0 0 1 34 34Z"
      fill={ACCENT}
      fillOpacity="0.16"
    />
  ),
  // A modem on a phone line.
  'dsl-modem': (
    <>
      <rect x="9" y="22" width="30" height="12" rx="3" />
      <path d="M15 28h2M20 28h2M25 28h2" />
      <path d="M33 22v-6a3 3 0 0 1 3-3" stroke={ACCENT} />
    </>
  ),
  // A modem on a coaxial cable.
  'cable-modem': (
    <>
      <rect x="15" y="10" width="18" height="28" rx="3" />
      <path d="M20 16h8M20 21h8" />
      <circle cx="24" cy="31" r="3" stroke={ACCENT} />
    </>
  ),
};

type DeviceIconProps = Omit<SVGProps<SVGSVGElement>, 'name'> & { name: DeviceIconName };

/** A device on a rounded tile. The glyph takes `currentColor`; tile and accent follow the theme. */
export function DeviceIcon({ name, ...props }: DeviceIconProps) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" {...props}>
      <rect
        x="0.5"
        y="0.5"
        width="47"
        height="47"
        rx="11"
        fill="var(--surface-2)"
        stroke="var(--line-strong)"
        vectorEffect="non-scaling-stroke"
      />
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {GLYPHS[name]}
      </g>
    </svg>
  );
}
