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
  // A box with a sheet coming out of its top.
  printer: (
    <>
      <path d="M16 20v-8h16v8" />
      <rect x="9" y="20" width="30" height="12" rx="3" />
      <rect x="16" y="28" width="16" height="9" rx="1" fill={ACCENT} fillOpacity="0.16" />
      <circle cx="33.5" cy="24.5" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  tablet: (
    <>
      <rect x="11" y="9" width="26" height="30" rx="3.5" fill={ACCENT} fillOpacity="0.16" />
      <path d="M22 35h4" />
    </>
  ),
  smartphone: (
    <>
      <rect x="15.5" y="8" width="17" height="32" rx="3.5" fill={ACCENT} fillOpacity="0.16" />
      <path d="M22 12.5h4M22.5 35.5h3" />
    </>
  ),
  tv: (
    <>
      <rect x="7" y="12" width="34" height="21" rx="2.5" fill={ACCENT} fillOpacity="0.16" />
      <path d="M17 38h14M24 33v5" />
    </>
  ),
  // A desk phone: a handset on a keypad base.
  'ip-phone': (
    <>
      <path d="M11 28 14 16h20l3 12v8H11z" />
      <path d="M13 12.5c3-2 19-2 22 0" stroke={ACCENT} />
      <path d="M18 24h2M23 24h2M28 24h2M18 30h2M23 30h2M28 30h2" />
    </>
  ),
  // A small adapter box between an Ethernet jack and a phone line.
  'voip-adapter': (
    <>
      <rect x="10" y="17" width="28" height="15" rx="3" />
      <path d="M15 24.5h5" />
      <path d="M28 21.5c2 1.5 2 4.5 0 6M31.5 19.5c3.5 3 3.5 7 0 10" stroke={ACCENT} />
    </>
  ),
  // A handset resting on a rotary base.
  'analog-phone': (
    <>
      <path d="M12 36v-6c0-4 5-7 12-7s12 3 12 7v6z" />
      <circle cx="24" cy="30" r="3" stroke={ACCENT} />
      <path d="M10 18c0-4 28-4 28 0l-3 3h-5v-3H18v3h-5z" />
    </>
  ),
  // A magnifier over a pulse: it watches the frames on a link.
  sniffer: (
    <>
      <circle cx="21" cy="21" r="10" />
      <path d="M28.5 28.5 37 37" />
      <path d="M14 21.5h3l2-4 3 8 2-4h3" stroke={ACCENT} />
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
