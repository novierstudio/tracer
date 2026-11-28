import { hasMac } from './cabling';
import { produce, type Draft } from 'immer';
import type { AnnotationId, DeviceId, IdSource, LinkId } from './ids';
import { labSettings } from './defaults';
import { err, ok, type Result } from './result';
import {
  factoryRouterLines,
  factorySwitchLines,
  findDeviceProblem,
  findLinkProblem,
  VirtualInterfaceId,
  type Annotation,
  type Cable,
  type Device,
  type DeviceKind,
  type LabSettings,
  type Link,
  type Point,
  type Port,
  type PortId,
  type RoutedInterface,
  type SwitchInterface,
  type Topology,
  type TopologyError,
} from './topology';
import { VlanId, type Hostname, type MacAddress } from './values';
import { DEFAULT_CENTRAL_OFFICE, DEFAULT_HOME_ROUTER, DEFAULT_RADIO } from './wireless';
import { factoryAsaConfig } from './asa';

export type CommandResult = Result<Topology, TopologyError>;

export function addDevice(topology: Topology, device: Device): CommandResult {
  if (device.id in topology.devices) return err({ kind: 'duplicate-id', id: device.id });
  const problem = findDeviceProblem(device);
  if (problem) return err(problem);
  return ok(putDevice(topology, device));
}

export function removeDevices(topology: Topology, ids: readonly DeviceId[]): Topology {
  const removed = new Set(ids);
  return produce(topology, (draft) => {
    for (const id of removed) delete draft.devices[id];
    for (const link of Object.values(topology.links)) {
      if (removed.has(link.a.device) || removed.has(link.b.device)) delete draft.links[link.id];
    }
  });
}

export type Move = { device: DeviceId; position: Point };

export function moveDevices(topology: Topology, moves: readonly Move[]): Topology {
  return produce(topology, (draft) => {
    for (const { device, position } of moves) {
      const target = draft.devices[device];
      if (target) target.position = position;
    }
  });
}

export function renameDevice(
  topology: Topology,
  { device, hostname }: { device: DeviceId; hostname: Hostname },
): CommandResult {
  return editDevice(topology, device, (draft) => {
    draft.config.hostname = hostname;
  });
}

export function setPowered(
  topology: Topology,
  { device, powered }: { device: DeviceId; powered: boolean },
): CommandResult {
  return editDevice(topology, device, (draft) => {
    draft.powered = powered;
  });
}

export type ConfigUpdate = {
  [K in DeviceKind]: { device: DeviceId; kind: K; config: Extract<Device, { kind: K }>['config'] };
}[DeviceKind];

export function updateConfig(topology: Topology, update: ConfigUpdate): CommandResult {
  const current = topology.devices[update.device];
  if (!current) return err({ kind: 'device-not-found', device: update.device });

  const next = withConfig(current, update);
  if (!next) {
    return err({
      kind: 'device-kind-mismatch',
      device: update.device,
      expected: update.kind,
      actual: current.kind,
    });
  }
  const problem = findDeviceProblem(next);
  if (problem) return err(problem);
  return ok(putDevice(topology, next));
}

export function addLink(topology: Topology, link: Link): CommandResult {
  if (link.id in topology.links) return err({ kind: 'duplicate-id', id: link.id });
  const problem = findLinkProblem(topology, link);
  if (problem) return err(problem);
  return ok(
    produce(topology, (draft) => {
      draft.links[link.id] = link;
    }),
  );
}

/** A serial cable names its DCE end. Left out, the link keeps its DCE end, or `a` if it had none. */
export type CableChange =
  | { link: LinkId; cable: Exclude<Cable, 'serial'> }
  | { link: LinkId; cable: 'serial'; dce?: 'a' | 'b' };

/** Swaps the cable in place: the link keeps its id and endpoints, and both ports must take it. */
export function setLinkCable(topology: Topology, change: CableChange): CommandResult {
  const current = topology.links[change.link];
  if (!current) return err({ kind: 'link-not-found', link: change.link });
  const { id, a, b } = current;
  const next: Link =
    change.cable === 'serial'
      ? {
          id,
          a,
          b,
          cable: 'serial',
          dce: change.dce ?? (current.cable === 'serial' ? current.dce : 'a'),
        }
      : { id, a, b, cable: change.cable };
  const problem = findLinkProblem(topology, next);
  if (problem) return err(problem);
  return ok(
    produce(topology, (draft) => {
      draft.links[id] = next;
    }),
  );
}

/**
 * Swaps a PC's or server's network card, as Packet Tracer's Physical tab does: its one port
 * becomes `port`, such as a wireless NIC's `Wireless0` in place of `FastEthernet0`. The card keeps
 * its MAC address, and a cable in the old port comes out.
 */
export function swapNic(
  topology: Topology,
  { device, port }: { device: DeviceId; port: PortSpec },
): CommandResult {
  const current = topology.devices[device];
  if (!current) return err({ kind: 'device-not-found', device });
  if (current.kind !== 'pc' && current.kind !== 'server') {
    return err({ kind: 'device-kind-mismatch', device, expected: 'pc', actual: current.kind });
  }
  const [old] = current.ports;
  if (!old || !hasMac(old) || port.kind === 'serial' || port.kind === 'phone') return ok(topology);
  if (old.id === port.id && old.kind === port.kind) return ok(topology);
  const mac = old.mac;
  const fresh = buildPort(port, () => mac);
  const next: Device = { ...current, ports: [fresh] };
  const problem = findDeviceProblem(next);
  if (problem) return err(problem);
  return ok(
    produce(putDevice(topology, next), (draft) => {
      for (const link of Object.values(topology.links)) {
        if ([link.a, link.b].some((end) => end.device === device && end.port === old.id)) {
          delete draft.links[link.id];
        }
      }
    }),
  );
}

/**
 * Fits a router's or switch's modules, as its Physical tab does with the power off. `ports` is
 * the device's whole port list with them fitted. A port that stays keeps its MAC, its config and
 * its cable; a new one gets factory settings; a removed one loses its cable.
 */
export function setModules(
  topology: Topology,
  {
    device,
    modules,
    ports: specs,
  }: { device: DeviceId; modules: Record<string, string>; ports: readonly PortSpec[] },
  ids: IdSource,
): CommandResult {
  const current = topology.devices[device];
  if (!current) return err({ kind: 'device-not-found', device });
  if (current.powered) return err({ kind: 'device-powered-on', device });

  const kept = new Map(current.ports.map((port) => [port.id, port]));
  const freshMac = macAllocator(topology, ids);
  const ports = specs.map((spec): Port => {
    const old = kept.get(spec.id);
    if (old && old.kind === spec.kind && portFiber(old) === Boolean(spec.fiber)) return old;
    return buildPort(spec, freshMac);
  });
  const portIds = new Set<string>(
    ports.filter((port) => kept.get(port.id) === port).map((p) => p.id),
  );
  const next = produce(current, (draft) => {
    draft.ports = ports;
    draft.modules = modules;
    if (draft.kind === 'router' || draft.kind === 'switch') {
      const interfaces: Record<string, unknown> = draft.config.interfaces;
      for (const id of Object.keys(interfaces)) if (!portIds.has(id)) delete interfaces[id];
      for (const port of ports) {
        if (!portIds.has(port.id)) interfaces[port.id] = factoryInterface(draft.kind);
      }
    }
    if (draft.kind === 'router') {
      for (const id of Object.keys(draft.config.subinterfaces)) {
        if (!portIds.has(id.slice(0, id.indexOf('.')))) {
          delete draft.config.subinterfaces[id as keyof typeof draft.config.subinterfaces];
        }
      }
    }
  });
  const problem = findDeviceProblem(next);
  if (problem) return err(problem);
  return ok(
    produce(putDevice(topology, next), (draft) => {
      for (const link of Object.values(topology.links)) {
        if ([link.a, link.b].some((end) => end.device === device && !portIds.has(end.port))) {
          delete draft.links[link.id];
        }
      }
    }),
  );
}

const portFiber = (port: Port) => port.kind !== 'serial' && 'fiber' in port && port.fiber === true;

function factoryInterface(kind: 'router' | 'switch'): RoutedInterface | SwitchInterface {
  return kind === 'router'
    ? { shutdown: true }
    : { shutdown: false, switchport: { mode: 'access', vlan: DEFAULT_VLAN } };
}

/** Hands out MACs no device in `topology` has. */
function macAllocator(topology: Topology, ids: IdSource): () => MacAddress {
  const taken = new Set(
    Object.values(topology.devices).flatMap((device) =>
      device.ports.flatMap((port) => (hasMac(port) ? [port.mac] : [])),
    ),
  );
  return () => {
    let mac = ids.macAddress();
    while (taken.has(mac)) mac = ids.macAddress();
    taken.add(mac);
    return mac;
  };
}

function buildPort(port: PortSpec, freshMac: () => MacAddress): Port {
  if (port.kind === 'serial' || port.kind === 'phone') return { kind: port.kind, id: port.id };
  if (port.kind === 'wireless') {
    return {
      kind: 'wireless',
      id: port.id,
      mac: freshMac(),
      ...(port.cellular && { cellular: true }),
    };
  }
  return {
    kind: port.kind,
    id: port.id,
    mac: freshMac(),
    ...(port.fiber && { fiber: true }),
    ...(port.coaxial && { coaxial: true }),
  };
}

export function removeLinks(topology: Topology, ids: readonly LinkId[]): Topology {
  return produce(topology, (draft) => {
    for (const id of ids) delete draft.links[id];
  });
}

export type Elements = {
  devices?: readonly Device[];
  links?: readonly Link[];
  annotations?: readonly Annotation[];
};

/** Adds devices, then links, then annotations, all or nothing: one result for a paste. */
export function addElements(topology: Topology, elements: Elements): CommandResult {
  let next = topology;
  for (const device of elements.devices ?? []) {
    const result = addDevice(next, device);
    if (!result.ok) return result;
    next = result.value;
  }
  for (const link of elements.links ?? []) {
    const result = addLink(next, link);
    if (!result.ok) return result;
    next = result.value;
  }
  for (const annotation of elements.annotations ?? []) {
    const result = addAnnotation(next, annotation);
    if (!result.ok) return result;
    next = result.value;
  }
  return ok(next);
}

export type AnnotationSpec = DistributiveOmit<Annotation, 'id'>;

export function createAnnotation(
  spec: AnnotationSpec,
  { ids, topology }: { ids: IdSource; topology: Topology },
): Annotation {
  let id = ids.annotationId();
  while (id in topology.annotations) id = ids.annotationId();
  return { ...spec, id };
}

export function addAnnotation(topology: Topology, annotation: Annotation): CommandResult {
  if (annotation.id in topology.annotations) {
    return err({ kind: 'duplicate-id', id: annotation.id });
  }
  return ok(
    produce(topology, (draft) => {
      draft.annotations[annotation.id] = annotation;
    }),
  );
}

// Annotations are small flat records, so comparing their JSON is exact and cheap.
const sameAnnotation = (a: Annotation, b: Annotation) => JSON.stringify(a) === JSON.stringify(b);

/** Replaces the annotation with the same id. An identical one changes nothing. */
export function updateAnnotation(topology: Topology, next: Annotation): CommandResult {
  const current = topology.annotations[next.id];
  if (!current) return err({ kind: 'annotation-not-found', annotation: next.id });
  if (sameAnnotation(current, next)) return ok(topology);
  return ok(
    produce(topology, (draft) => {
      draft.annotations[next.id] = next;
    }),
  );
}

export type AnnotationMove = { annotation: AnnotationId; position: Point };

export function moveAnnotations(topology: Topology, moves: readonly AnnotationMove[]): Topology {
  return produce(topology, (draft) => {
    for (const { annotation, position } of moves) {
      const target = draft.annotations[annotation];
      if (target) target.position = position;
    }
  });
}

export function removeAnnotations(topology: Topology, ids: readonly AnnotationId[]): Topology {
  return produce(topology, (draft) => {
    for (const id of ids) delete draft.annotations[id];
  });
}

/** Sets the lab's name and stamps `updatedAt`. The same name changes nothing. */
export function renameLab(
  topology: Topology,
  { name, now }: { name: string; now: Date },
): Topology {
  if (name === topology.meta.name) return topology;
  return produce(topology, (draft) => {
    draft.meta.name = name;
    draft.meta.updatedAt = now.toISOString();
  });
}

/** Changes some of the lab's settings. The values it already has change nothing. */
export function updateLabSettings(topology: Topology, update: Partial<LabSettings>): Topology {
  const current = labSettings(topology);
  const next = { ...current, ...update };
  const keys = Object.keys(next) as (keyof LabSettings)[];
  if (keys.every((key) => next[key] === current[key])) return topology;
  return produce(topology, (draft) => {
    draft.settings = next;
  });
}

/**
 * A port as a model lists it: its kind and name, whether an Ethernet port is fiber or coaxial,
 * and whether a radio is 3G/4G.
 */
export type PortSpec = {
  kind: Port['kind'];
  id: PortId;
  fiber?: true;
  coaxial?: true;
  cellular?: true;
};

type ConfigOf<K extends DeviceKind> = Extract<Device, { kind: K }>['config'];

export type DeviceSpec = {
  [K in DeviceKind]: {
    kind: K;
    model: string;
    hostname: Hostname;
    position: Point;
    ports: readonly PortSpec[];
    /** The module in each slot, for a model that has slots. `ports` has their ports. */
    modules?: Record<string, string>;
    /** A model's defaults. Each field it names replaces the factory value; `hostname` wins. */
    config?: Partial<Omit<ConfigOf<K>, 'hostname'>>;
  };
}[DeviceKind];

const DEFAULT_VLAN = VlanId.parse(1);
const VLAN1 = VirtualInterfaceId.parse('Vlan1');

function factoryIosFields(hostname: Hostname) {
  return {
    hostname,
    virtualInterfaces: {},
    servicePasswordEncryption: false,
    domainLookup: true,
    unknownLines: [],
  };
}

export function createDevice(
  spec: DeviceSpec,
  { ids, topology }: { ids: IdSource; topology: Topology },
): Device {
  let id = ids.deviceId();
  while (id in topology.devices) id = ids.deviceId();

  const freshMac = macAllocator(topology, ids);
  const ports = spec.ports.map((port) => buildPort(port, freshMac));
  const fields = {
    id,
    model: spec.model,
    position: spec.position,
    powered: true,
    ports,
    ...(spec.modules && { modules: spec.modules }),
  };
  const { hostname } = spec;

  switch (spec.kind) {
    case 'router':
      return {
        ...fields,
        kind: 'router',
        config: {
          ...factoryIosFields(hostname),
          interfaces: Object.fromEntries(
            ports.map((port): [PortId, RoutedInterface] => [port.id, { shutdown: true }]),
          ),
          subinterfaces: {},
          lines: factoryRouterLines(),
          staticRoutes: [],
          ...spec.config,
          hostname,
        },
      };
    case 'switch':
      return {
        ...fields,
        kind: 'switch',
        config: {
          interfaces: Object.fromEntries(
            ports.map((port): [PortId, SwitchInterface] => [
              port.id,
              { shutdown: false, switchport: { mode: 'access', vlan: DEFAULT_VLAN } },
            ]),
          ),
          vlans: { [DEFAULT_VLAN]: { name: 'default' } },
          ...factoryIosFields(hostname),
          virtualInterfaces: { [VLAN1]: { shutdown: true } },
          lines: factorySwitchLines(),
          ...spec.config,
          hostname,
        },
      };
    case 'pc':
    case 'server':
      return {
        ...fields,
        kind: spec.kind,
        config: { ipv4: { mode: 'static' }, ...spec.config, hostname },
      };
    case 'hub':
      return { ...fields, kind: 'hub', config: { ...spec.config, hostname } };
    case 'accessPoint':
      return {
        ...fields,
        kind: 'accessPoint',
        config: { radio: DEFAULT_RADIO, ...spec.config, hostname },
      };
    case 'wirelessRouter':
      return {
        ...fields,
        kind: 'wirelessRouter',
        config: { ...DEFAULT_HOME_ROUTER, ...spec.config, hostname },
      };
    case 'lightweightAp':
      return { ...fields, kind: 'lightweightAp', config: { ...spec.config, hostname } };
    case 'wlc':
      return {
        ...fields,
        kind: 'wlc',
        config: { management: { mode: 'static' }, wlans: [], ...spec.config, hostname },
      };
    case 'cellTower':
      return { ...fields, kind: 'cellTower', config: { ...spec.config, hostname } };
    case 'centralOffice':
      return {
        ...fields,
        kind: 'centralOffice',
        config: { ...DEFAULT_CENTRAL_OFFICE, ...spec.config, hostname },
      };
    // A phone ships asking DHCP for its address, with its power adapter in the box.
    case 'ipPhone':
      return {
        ...fields,
        kind: 'ipPhone',
        config: { ipv4: { mode: 'dhcp' }, powerAdapter: false, ...spec.config, hostname },
      };
    case 'analogPhone':
    case 'sniffer':
      return { ...fields, kind: spec.kind, config: { ...spec.config, hostname } };
    case 'firewall':
      return {
        ...fields,
        kind: 'firewall',
        config: { ...factoryAsaConfig(hostname, ports), ...spec.config, hostname },
      };
    case 'cloud':
      return {
        ...fields,
        kind: 'cloud',
        config: { frameRelay: [], bridges: [], ...spec.config, hostname },
      };
    case 'modem':
      return { ...fields, kind: 'modem', config: { ...spec.config, hostname } };
    case 'splitter':
      return { ...fields, kind: 'splitter', config: { ...spec.config, hostname } };
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type LinkSpec = DistributiveOmit<Link, 'id'>;

export function createLink(
  spec: LinkSpec,
  { ids, topology }: { ids: IdSource; topology: Topology },
): Link {
  let id = ids.linkId();
  while (id in topology.links) id = ids.linkId();
  return { ...spec, id };
}

function putDevice(topology: Topology, device: Device): Topology {
  return produce(topology, (draft) => {
    draft.devices[device.id] = device;
  });
}

function editDevice(
  topology: Topology,
  id: DeviceId,
  recipe: (draft: Draft<Device>) => void,
): CommandResult {
  const device = topology.devices[id];
  if (!device) return err({ kind: 'device-not-found', device: id });
  return ok(putDevice(topology, produce(device, recipe)));
}

function withConfig(device: Device, update: ConfigUpdate): Device | undefined {
  switch (update.kind) {
    case 'router':
      return device.kind === 'router' ? { ...device, config: update.config } : undefined;
    case 'switch':
      return device.kind === 'switch' ? { ...device, config: update.config } : undefined;
    case 'pc':
      return device.kind === 'pc' ? { ...device, config: update.config } : undefined;
    case 'server':
      return device.kind === 'server' ? { ...device, config: update.config } : undefined;
    case 'hub':
      return device.kind === 'hub' ? { ...device, config: update.config } : undefined;
    case 'accessPoint':
      return device.kind === 'accessPoint' ? { ...device, config: update.config } : undefined;
    case 'wirelessRouter':
      return device.kind === 'wirelessRouter' ? { ...device, config: update.config } : undefined;
    case 'lightweightAp':
      return device.kind === 'lightweightAp' ? { ...device, config: update.config } : undefined;
    case 'wlc':
      return device.kind === 'wlc' ? { ...device, config: update.config } : undefined;
    case 'cellTower':
      return device.kind === 'cellTower' ? { ...device, config: update.config } : undefined;
    case 'centralOffice':
      return device.kind === 'centralOffice' ? { ...device, config: update.config } : undefined;
    case 'ipPhone':
      return device.kind === 'ipPhone' ? { ...device, config: update.config } : undefined;
    case 'analogPhone':
      return device.kind === 'analogPhone' ? { ...device, config: update.config } : undefined;
    case 'sniffer':
      return device.kind === 'sniffer' ? { ...device, config: update.config } : undefined;
    case 'firewall':
      return device.kind === 'firewall' ? { ...device, config: update.config } : undefined;
    case 'cloud':
      return device.kind === 'cloud' ? { ...device, config: update.config } : undefined;
    case 'modem':
      return device.kind === 'modem' ? { ...device, config: update.config } : undefined;
    case 'splitter':
      return device.kind === 'splitter' ? { ...device, config: update.config } : undefined;
    default: {
      const exhaustive: never = update;
      return exhaustive;
    }
  }
}
