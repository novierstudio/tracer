import { useState, type ReactNode, type SVGProps } from 'react';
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
  // A router with a square body: an ISR 4000.
  'router-isr': (
    <>
      <rect x="9.5" y="9.5" width="29" height="29" rx="6" />
      <path d="M14 24h7m0 0c4 0 5-7.5 10.5-7.5M21 24c4 0 5 7.5 10.5 7.5" />
      <circle cx="21" cy="24" r="3" fill={ACCENT} stroke="none" />
    </>
  ),
  // A generic router: a ring with four arrows in and out.
  'router-pt': (
    <>
      <circle cx="24" cy="24" r="14.5" />
      <path d="M24 13v8m0 6v8M13 24h8m6 0h8" stroke={ACCENT} />
    </>
  ),
  // A switch on a DIN rail, with fins for cooling.
  'industrial-switch': (
    <>
      <rect x="14" y="8" width="20" height="32" rx="3" />
      <path d="M19 14h10M19 18h10M19 22h10" />
      <path d="M20 29v5M24 29v5M28 29v5" stroke={ACCENT} />
    </>
  ),
  // Two segments joined by a span.
  bridge: (
    <>
      <path d="M7 31h34" />
      <path d="M11 31c0-8 6-13 13-13s13 5 13 13" stroke={ACCENT} />
      <path d="M17 31v-9M24 31v-13M31 31v-9" />
    </>
  ),
  // A small box that passes the signal straight through.
  repeater: (
    <>
      <rect x="15" y="17" width="18" height="14" rx="3.5" />
      <path d="M7 24h8M33 24h8" />
      <path d="M21 24h6m-2.5-2.5L27 24l-2.5 2.5" stroke={ACCENT} />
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
  // An access point with a link up to its controller.
  'lightweight-ap': (
    <>
      <rect x="12" y="29" width="24" height="9" rx="4.5" />
      <path d="M18.5 22.5a8 8 0 0 1 11 0" stroke={ACCENT} />
      <path d="M24 29V10m-4 4 4-4 4 4" />
    </>
  ),
  // A rack unit that runs the APs.
  wlc: (
    <>
      <rect x="8" y="18" width="32" height="12" rx="3" />
      <path d="M13 24h6" />
      <path d="M26 24a3 3 0 0 1 6 0M23.5 21a7 7 0 0 1 11 0" stroke={ACCENT} />
    </>
  ),
  'home-gateway': (
    <>
      <path d="M10 24 24 12l14 12v13H10z" />
      <path d="M19.5 28a6 6 0 0 1 9 0M22.5 31.5a2 2 0 0 1 3 0" stroke={ACCENT} />
    </>
  ),
  'cell-tower': (
    <>
      <path d="M24 16 17 38m7-22 7 22m-12.5-7h11" />
      <circle cx="24" cy="14" r="2" fill={ACCENT} stroke="none" />
      <path d="M17 9a10 10 0 0 0 0 10M31 9a10 10 0 0 1 0 10" stroke={ACCENT} />
    </>
  ),
  'central-office': (
    <>
      <rect x="12" y="9" width="24" height="30" rx="2" />
      <path d="M17 15h14M17 21h14M17 27h14" />
      <circle cx="24" cy="33.5" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  'iot-lamp': (
    <>
      <path d="M17 22h14l-3-10h-8z" />
      <path d="M24 22v13m-5 2h10" />
      <path d="M20 26.5h8" stroke={ACCENT} />
    </>
  ),
  'iot-fan': (
    <>
      <circle cx="24" cy="24" r="3" fill={ACCENT} stroke="none" />
      <path d="M24 21c-1-5 1-9 4-9s2 6-4 9zM27 25.5c5-.5 9 1.5 9 4.5s-6 2-9-4.5zM21 25.5c-3 4-7 6-9 4s3-5.5 9-4z" />
    </>
  ),
  'iot-door': (
    <>
      <rect x="15" y="9" width="18" height="30" rx="1.5" />
      <circle cx="28.5" cy="25" r="1.5" fill={ACCENT} stroke="none" />
    </>
  ),
  'iot-window': (
    <>
      <rect x="11" y="11" width="26" height="26" rx="1.5" />
      <path d="M24 11v26M11 24h26" />
      <path d="M15 15l5 5" stroke={ACCENT} />
    </>
  ),
  'iot-motion': (
    <>
      <circle cx="24" cy="30" r="5" />
      <path d="M17 21a10 10 0 0 1 14 0M13 16.5a16 16 0 0 1 22 0" stroke={ACCENT} />
    </>
  ),
  'iot-smoke': (
    <>
      <circle cx="24" cy="24" r="12" />
      <circle cx="24" cy="24" r="4" fill={ACCENT} fillOpacity="0.4" />
    </>
  ),
  'iot-siren': (
    <>
      <path d="M16 34v-9a8 8 0 0 1 16 0v9z" />
      <path d="M12 37h24" />
      <path d="M24 9v4M13 14l2.5 2.5M35 14l-2.5 2.5" stroke={ACCENT} />
    </>
  ),
  'iot-thermostat': (
    <>
      <circle cx="24" cy="24" r="13" />
      <path d="M24 17v7l4 3" stroke={ACCENT} />
    </>
  ),
  'iot-webcam': (
    <>
      <circle cx="24" cy="20" r="9" />
      <circle cx="24" cy="20" r="3" fill={ACCENT} stroke="none" />
      <path d="M18 35h12M24 29v6" />
    </>
  ),
  'iot-mcu': (
    <>
      <rect x="12" y="12" width="24" height="24" rx="2" />
      <rect x="19" y="19" width="10" height="10" rx="1" fill={ACCENT} fillOpacity="0.3" />
      <path d="M17 8v4M24 8v4M31 8v4M17 36v4M24 36v4M31 36v4" />
    </>
  ),
  'iot-sbc': (
    <>
      <rect x="8" y="13" width="32" height="22" rx="2" />
      <rect x="13" y="18" width="9" height="9" rx="1" fill={ACCENT} fillOpacity="0.3" />
      <path d="M27 19h8M27 24h8M27 29h4" />
    </>
  ),
  'iot-thing': (
    <>
      <rect x="13" y="13" width="22" height="22" rx="5" />
      <path d="M20 22a6 6 0 0 1 8 0M22.5 25.5a2 2 0 0 1 3 0" stroke={ACCENT} />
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
  // One coaxial line in, two out.
  'coaxial-splitter': (
    <>
      <path d="M8 24h12m0 0 12-9h8M20 24l12 9h8" />
      <circle cx="20" cy="24" r="3" fill={ACCENT} stroke="none" />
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

/**
 * A device as a flat glyph on a rounded tile, for spots too small for its sprite. The glyph takes
 * `currentColor`; tile and accent follow the theme.
 */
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

// Rendered by `pnpm icons:render` from the models in scripts/icons/models/.
const SPRITES = `${import.meta.env.BASE_URL}devices/`;

type DeviceSpriteProps = {
  name: DeviceIconName;
  className?: string;
  loading?: 'eager' | 'lazy';
};

/** A device as its isometric sprite. A name with no sprite yet falls back to its glyph. */
export function DeviceSprite({ name, className, loading }: DeviceSpriteProps) {
  const [missing, setMissing] = useState<DeviceIconName>();
  if (missing === name) return <DeviceIcon name={name} className={className} />;
  return (
    <img
      src={`${SPRITES}${name}.webp`}
      srcSet={`${SPRITES}${name}.webp 1x, ${SPRITES}${name}@2x.webp 2x`}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      loading={loading}
      onError={() => setMissing(name)}
      className={className}
    />
  );
}
