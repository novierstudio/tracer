import type { Draft } from 'immer';
import type { FrameRelayPvc, FrameRelayStatus, PvcStatus } from '../../engine/api';
import {
  Dlci,
  type FrameRelayMap,
  type InterfaceId,
  type PortId,
  type RoutedInterface,
} from '../../model';
import type { ModeOf } from '../modes';
import { choice, ipv4, keyword, num } from '../params';
import { defineCommand } from '../tree';
import { INVALID_INPUT, type RouterContext, type RouterDevice } from './context';
import { findInterface, interfaceStatus } from './show';
import { routeAge } from './showRouting';

/**
 * Frame Relay on a router's serial ports: `encapsulation frame-relay`, static `frame-relay map ip`
 * entries, and `show frame-relay map` and `show frame-relay pvc` as IOS 15 prints them.
 */

const command = defineCommand<RouterContext>();

const EXEC = ['user-exec', 'priv-exec'] as const;
const IF = ['interface-config'] as const;

const NOTHING: readonly string[] = [];

type IfMode = ModeOf<'interface-config'>;

/**
 * Applies `edit` to each serial port of the mode. Any other interface refuses the command, as does
 * one without Frame Relay when `needsFrameRelay` is set.
 */
function eachSerial(
  ctx: RouterContext,
  mode: IfMode,
  edit: (config: Draft<RoutedInterface>) => string | void,
  needsFrameRelay = false,
): readonly string[] {
  for (const id of mode.interfaces) {
    const port = ctx.device.ports.find((candidate) => candidate.id === id);
    const config = ctx.device.config.interfaces[id as PortId];
    if (port?.kind !== 'serial' || !config) return ctx.reject(INVALID_INPUT);
    if (needsFrameRelay && !config.frameRelay) return ctx.reject(INVALID_INPUT);
    const problem = edit(config);
    if (problem) return ctx.reject(problem);
  }
  return NOTHING;
}

const encapsulation = keyword('encapsulation', 'Set encapsulation type for an interface');
const frameRelay = keyword('frame-relay', 'Set frame relay parameters');
const map = keyword('map', 'Map a protocol address to a DLCI address');
const mapIp = keyword('ip', 'IP');
const address = ipv4('address', 'Protocol specific address');
const dlci = num('dlci', 16, 1007, 'DLCI');
const broadcast = keyword('broadcast', 'Broadcasts should be forwarded to this address');

/** `frame-relay map ip`: a later map for the same address replaces the earlier one in place. */
function addMap(maps: Draft<FrameRelayMap>[], added: FrameRelayMap) {
  const index = maps.findIndex((existing) => existing.address === added.address);
  if (index === -1) maps.push(added);
  else maps[index] = added;
}

const setMap = (ctx: RouterContext, mode: IfMode, added: FrameRelayMap) =>
  eachSerial(ctx, mode, (config) => addMap(config.frameRelay!.maps, added), true);

export const frameRelayCommands = [
  command({
    modes: IF,
    path: [
      encapsulation,
      choice('type', {
        'frame-relay': 'Frame Relay networks',
        hdlc: 'Serial HDLC synchronous',
      }),
    ],
    run: ({ type }, ctx, mode) =>
      eachSerial(ctx, mode, (config) => {
        if (type === 'hdlc') delete config.frameRelay;
        else config.frameRelay ??= { maps: [] };
      }),
    // Without an encapsulation a serial port goes back to HDLC, its default.
    no: (_a, ctx, mode) => eachSerial(ctx, mode, (config) => void delete config.frameRelay),
  }),
  command({
    modes: IF,
    path: [frameRelay, map, mapIp, address, dlci],
    run: (a, ctx, mode) => setMap(ctx, mode, { address: a.address, dlci: Dlci.parse(a.dlci) }),
    no: (a, ctx, mode) =>
      eachSerial(
        ctx,
        mode,
        (config) => {
          const maps = config.frameRelay!.maps;
          const kept = maps.filter(
            (existing) =>
              (a.address !== undefined && existing.address !== a.address) ||
              (a.dlci !== undefined && existing.dlci !== a.dlci),
          );
          maps.splice(0, maps.length, ...kept);
        },
        true,
      ),
  }),
  command({
    modes: IF,
    path: [frameRelay, map, mapIp, address, dlci, broadcast],
    run: (a, ctx, mode) =>
      setMap(ctx, mode, { address: a.address, dlci: Dlci.parse(a.dlci), broadcast: true }),
  }),
  command({
    modes: EXEC,
    path: [
      keyword('show', 'Show running system information'),
      keyword('frame-relay', 'Frame-Relay information'),
      keyword('map', 'Frame-Relay map table'),
    ],
    run: (_a, ctx) =>
      ctx.query('frameRelay', (status, device) =>
        device.kind === 'router' ? showFrameRelayMap(device, status) : [],
      ),
  }),
  command({
    modes: EXEC,
    path: [
      keyword('show', 'Show running system information'),
      keyword('frame-relay', 'Frame-Relay information'),
      keyword('pvc', 'show frame relay pvc statistics'),
    ],
    run: (_a, ctx) =>
      ctx.query('frameRelay', (status, device) =>
        device.kind === 'router' ? showFrameRelayPvc(device, status) : [],
      ),
  }),
];

type Router = RouterDevice;

/** Each serial port running Frame Relay, in hardware order, with its config. */
function frameRelayPorts(device: Router): { id: PortId; config: RoutedInterface }[] {
  return device.ports.flatMap((port) => {
    const config = device.config.interfaces[port.id];
    return config?.frameRelay ? [{ id: port.id, config }] : [];
  });
}

/** With no simulation, each mapped DLCI as one LMI has not reported: deleted, with no traffic. */
function configOnly(device: Router): FrameRelayStatus {
  const pvcs = frameRelayPorts(device).flatMap(({ id, config }) =>
    [...new Set(config.frameRelay!.maps.map((entry) => entry.dlci))]
      .sort((a, b) => a - b)
      .map((dlci): FrameRelayPvc => ({
        port: id,
        dlci,
        status: 'deleted',
        inputPackets: 0,
        outputPackets: 0,
        broadcastPackets: 0,
        created: 0 as FrameRelayPvc['created'],
        changed: 0 as FrameRelayPvc['changed'],
      })),
  );
  return { now: 0 as FrameRelayStatus['now'], pvcs, ports: {} };
}

/** `102(0x66,0x1860)`: the DLCI, in hex, and as its Q.922 address without the EA bits. */
function dlciText(dlci: number): string {
  const q922 = ((dlci >> 4) << 10) | ((dlci & 0xf) << 4);
  return `${dlci}(0x${dlci.toString(16).toUpperCase()},0x${q922.toString(16).toUpperCase()})`;
}

const MAP_STATUS: Record<PvcStatus, string> = {
  active: 'status defined, active',
  inactive: 'status defined, inactive',
  deleted: 'status deleted',
};

/** `(up)`, `(down)` or `(administratively down)`, as the port's line state shows. */
function lineState(device: Router, port: PortId, status: FrameRelayStatus | undefined) {
  const entry = findInterface(device, port as InterfaceId);
  return entry ? interfaceStatus(device, entry, status?.ports)[0] : 'up';
}

export function showFrameRelayMap(device: Router, live: FrameRelayStatus | undefined): string[] {
  const status = live ?? configOnly(device);
  const lines: string[] = [];
  for (const { id, config } of frameRelayPorts(device)) {
    const state = lineState(device, id, live);
    for (const entry of config.frameRelay!.maps) {
      const pvc = status.pvcs.find((each) => each.port === id && each.dlci === entry.dlci);
      lines.push(
        `${id} (${state}): ip ${entry.address} dlci ${dlciText(entry.dlci)}, static,`,
        ...(entry.broadcast ? ['              broadcast,'] : []),
        `              CISCO, ${MAP_STATUS[pvc?.status ?? 'deleted']}`,
      );
    }
  }
  return lines;
}

const PVC_STATUS: Record<PvcStatus, string> = {
  active: 'ACTIVE',
  inactive: 'INACTIVE',
  deleted: 'DELETED',
};

/** A row of the per-interface table, its counts under the column headings as IOS aligns them. */
function countRow(label: string, pvcs: readonly FrameRelayPvc[]): string {
  const count = (status: PvcStatus) => String(pvcs.filter((pvc) => pvc.status === status).length);
  const active = count('active');
  return (
    `  ${label}`.padEnd(18 - active.length) +
    active +
    count('inactive').padStart(13) +
    count('deleted').padStart(13) +
    '0'.padStart(13)
  );
}

const fields = (...cells: readonly string[]) =>
  `  ${cells.map((cell, index) => (index < cells.length - 1 ? cell.padEnd(25) : cell)).join('')}`;

function pvcBlock(pvc: FrameRelayPvc, usage: string, now: number): string[] {
  return [
    `DLCI = ${pvc.dlci}, DLCI USAGE = ${usage}, PVC STATUS = ${PVC_STATUS[pvc.status]}, INTERFACE = ${pvc.port}`,
    '',
    fields(`input pkts ${pvc.inputPackets}`, `output pkts ${pvc.outputPackets}`, 'in bytes 0'),
    fields('out bytes 0', 'dropped pkts 0', 'in pkts dropped 0'),
    `  ${'out pkts dropped 0'.padEnd(34)}out bytes dropped 0`,
    fields('in FECN pkts 0', 'in BECN pkts 0', 'out FECN pkts 0'),
    fields('out BECN pkts 0', 'in DE pkts 0', 'out DE pkts 0'),
    fields(`out bcast pkts ${pvc.broadcastPackets}`, 'out bcast bytes 0'),
    '  5 minute input rate 0 bits/sec, 0 packets/sec',
    '  5 minute output rate 0 bits/sec, 0 packets/sec',
    `  pvc create time ${routeAge(now - pvc.created)}, last time pvc status changed ${routeAge(now - pvc.changed)}`,
  ];
}

export function showFrameRelayPvc(device: Router, live: FrameRelayStatus | undefined): string[] {
  const status = live ?? configOnly(device);
  const lines: string[] = [];
  for (const { id, config } of frameRelayPorts(device)) {
    const mapped = new Set(config.frameRelay!.maps.map((entry) => entry.dlci));
    const pvcs = status.pvcs.filter((pvc) => pvc.port === id);
    const local = pvcs.filter((pvc) => mapped.has(pvc.dlci));
    const unused = pvcs.filter((pvc) => !mapped.has(pvc.dlci));
    lines.push(
      '',
      `PVC Statistics for interface ${id} (Frame Relay DTE)`,
      '',
      '              Active     Inactive      Deleted       Static',
      countRow('Local', local),
      countRow('Switched', []),
      countRow('Unused', unused),
    );
    for (const pvc of pvcs) {
      lines.push('', ...pvcBlock(pvc, mapped.has(pvc.dlci) ? 'LOCAL' : 'UNUSED', status.now));
    }
  }
  return lines;
}
