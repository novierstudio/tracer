import {
  answerQuery,
  applyLines,
  isConfigMode,
  openStream,
  toConfigUpdate,
  type CompleteResult,
  type DeviceSession,
  type EngineQuery,
  type EngineSource,
  type CliDevice,
  type IosDevice,
  type OutputStream,
  type StreamSource,
} from '@/cli';
import type { SimAPI } from '@/engine/api';
import { describeTopologyError, type DeviceId, type Result } from '@/model';
import type { EditorStore } from '@/model/store';
import type { RemoteHooks } from './remote';

/**
 * A line's output: lines, a promise of them when a show command waits on the simulation, or a
 * stream when the output arrives a piece at a time, as ping's does.
 */
export type Reply = readonly string[] | Promise<readonly string[]> | OutputStream;

export const isStream = (reply: Reply): reply is OutputStream => 'start' in reply;

/**
 * What a terminal line reads: a command line to edit, a password it must not echo or keep, only
 * Return, as a console waiting for someone to start a session, or nothing, as a device that is off.
 */
export type LineInput = 'command' | 'password' | 'return' | 'none';

/** One CLI connection: lines in, output lines and a prompt out. It owns the mode. */
export interface TerminalSession {
  readonly prompt: string;
  readonly input: LineInput;
  /** The lines Up and Down recall, when the session keeps its own, as IOS keeps one per mode. */
  readonly history?: readonly string[];
  /** Runs a line. Waiting for Return, it gets an empty one when Return is pressed. */
  run(line: string): Reply;
  /** `?` help for the text before the cursor. */
  help(line: string): readonly string[];
  complete(line: string): CompleteResult;
  /** Ctrl+Z or Ctrl+C: leave config mode for privileged EXEC. */
  end(): Reply;
}

type Remote<F> = F extends (...args: infer A) => infer R ? (...args: A) => Promise<R> : never;

/** The simulation's queries that show commands read, as the worker's client offers them. */
export type SimQueries = {
  readonly [
    K in
      | 'routes'
      | 'arpTable'
      | 'macTable'
      | 'portStates'
      | 'spanningTree'
      | 'dhcpBindings'
      | 'routingProtocols'
      | 'aclHits'
      | 'natTranslations'
      | 'clearNatTranslations'
      | 'ipv6Status'
      | 'layer2Status'
      | 'standbyStatus'
      | 'frameRelayStatus'
      | 'firewallStatus'
      | 'ntpStatus'
      | 'cmeStatus'
  ]: Remote<SimAPI[K]>;
};

/** What a console reads from the simulation. */
export type SimLink = SimQueries & {
  readonly ping: (...args: Parameters<SimAPI['ping']>) => Promise<ReturnType<SimAPI['ping']>>;
  readonly traceroute: (
    ...args: Parameters<SimAPI['traceroute']>
  ) => Promise<ReturnType<SimAPI['traceroute']>>;
  readonly cancel: Remote<SimAPI['cancel']>;
  readonly logMessage: Remote<SimAPI['logMessage']>;
  readonly tftp: (...args: Parameters<SimAPI['tftp']>) => Promise<ReturnType<SimAPI['tftp']>>;
  readonly openTerminal: (
    ...args: Parameters<SimAPI['openTerminal']>
  ) => Promise<ReturnType<SimAPI['openTerminal']>>;
  readonly terminalSend: Remote<SimAPI['terminalSend']>;
  readonly terminalClose: Remote<SimAPI['terminalClose']>;
};

/** Where to reach the simulation. It rejects when there is none, as in a test without a worker. */
export type EngineLink = () => Promise<SimLink>;

const valueOf = <T>(result: Result<T, unknown>): T | undefined =>
  result.ok ? result.value : undefined;

/**
 * The simulation's answers for one device. A device it cannot run gives no answer. The vty
 * sessions on it come from the terminals, which open them.
 */
export function engineSource(sim: SimLink, device: DeviceId, remote?: RemoteHooks): EngineSource {
  return {
    routes: () => sim.routes(device).then(valueOf),
    arp: () => sim.arpTable(device).then(valueOf),
    macTable: () => sim.macTable(device).then(valueOf),
    ports: () => sim.portStates(device).then(valueOf),
    ntp: () => sim.ntpStatus(device).then(valueOf),
    spanningTree: () => sim.spanningTree(device).then(valueOf),
    dhcpBindings: () => sim.dhcpBindings(device).then(valueOf),
    protocols: () => sim.routingProtocols(device).then(valueOf),
    aclHits: () => sim.aclHits(device).then(valueOf),
    natTranslations: () => sim.natTranslations(device).then(valueOf),
    natCleared: () => sim.clearNatTranslations(device).then(valueOf),
    ipv6: () => sim.ipv6Status(device).then(valueOf),
    sessions: async () => remote?.sessions(device),
    layer2: () => sim.layer2Status(device).then(valueOf),
    standby: () => sim.standbyStatus(device).then(valueOf),
    cme: () => sim.cmeStatus(device).then(valueOf),
    frameRelay: () => sim.frameRelayStatus(device).then(valueOf),
    firewall: () => sim.firewallStatus(device).then(valueOf),
  };
}

/** The router, switch or ASA as the store has it now. It can vanish between a change and a view. */
export function cliDevice(store: EditorStore, id: DeviceId): CliDevice | undefined {
  const current = store.getState().topology.devices[id];
  return current?.kind === 'router' || current?.kind === 'switch' || current?.kind === 'firewall'
    ? current
    : undefined;
}

/**
 * Streams opened on the simulation for one device. A config a copy fetches commits to `store` as
 * one undo step, as a typed line's edit does.
 */
function streamSource(sim: SimLink, device: DeviceId, store: EditorStore): StreamSource {
  return {
    ping: (target, options, listener) => sim.ping(device, target, options, listener),
    traceroute: (target, options, listener) => sim.traceroute(device, target, options, listener),
    cancel: (handle) => sim.cancel(handle),
    tftp: (request, listener) => sim.tftp(device, request, listener),
    load(into, lines) {
      const current = cliDevice(store, device);
      if (!current || current.kind === 'firewall') return;
      const config =
        into === 'running-config'
          ? applyLines(current, lines).config
          : { ...current.config, startupConfig: [...lines] };
      store.getState().updateConfig(toConfigUpdate({ ...current, config } as IosDevice));
    },
    log: (text) => void logOn(async () => sim, device, text),
  };
}

/** The query's output from live state, or `fallback` when the simulation cannot answer. */
async function answerLive(
  engine: EngineLink,
  device: DeviceId,
  query: EngineQuery,
  fallback: readonly string[],
  remote: RemoteHooks | undefined,
): Promise<readonly string[]> {
  try {
    return (await answerQuery(query, engineSource(await engine(), device, remote))) ?? fallback;
  } catch {
    return fallback;
  }
}

/** Logs a message the device sends, such as `%SYS-5-CONFIG_I`. Without a simulation it is lost. */
async function logOn(engine: EngineLink, device: DeviceId, text: string): Promise<void> {
  try {
    await (await engine()).logMessage(device, text);
  } catch {
    // No simulation: nothing prints it, as nothing would hear it.
  }
}

const NO_COMPLETION: CompleteResult = { line: undefined, candidates: [] };

/**
 * The console of a router or switch in an editor store. Each line reads the device as the store
 * has it now, so GUI edits between lines show, and commits the line's config edit as one undo step.
 * A show command that reads live state asks the simulation through `engine`, and a ping streams
 * from it; without one, or when the simulation cannot answer, it prints what the config alone says.
 * `remote` opens the Telnet and SSH sessions the CLI asks for, and ends this one when it exits.
 */
export function deviceTerminal(
  store: EditorStore,
  id: DeviceId,
  session: DeviceSession,
  engine?: EngineLink,
  remote?: RemoteHooks,
): TerminalSession {
  const device = () => cliDevice(store, id);
  const run = (line: string): Reply => {
    const current = device();
    if (!current) return [];
    const { output, update, query, stream, connect, disconnect, log } = session.run(current, line);
    const committed = update && store.getState().updateConfig(update);
    if (log && engine) void logOn(engine, id, log);
    const printed =
      committed && !committed.ok
        ? [...output, `% ${describeTopologyError(committed.error)}`]
        : output;
    if (disconnect && remote) return [...printed, ...remote.disconnect()];
    if (connect && remote) return remote.connect(id, connect);
    if (!engine) return printed;
    if (query) return answerLive(engine, id, query, printed, remote);
    if (stream)
      return openStream(
        stream,
        () => engine().then((sim) => streamSource(sim, id, store)),
        printed,
      );
    return printed;
  };
  return {
    get prompt() {
      const current = device();
      return current ? session.prompt(current) : '';
    },
    get input() {
      return session.readingPassword ? 'password' : 'command';
    },
    get history() {
      return session.history;
    },
    run,
    help(line) {
      const current = device();
      return current ? session.help(current, line) : [];
    },
    complete(line) {
      const current = device();
      return current ? session.complete(current, line) : NO_COMPLETION;
    },
    end: () => (isConfigMode(session.state.mode) && !session.state.pending ? run('end') : []),
  };
}
