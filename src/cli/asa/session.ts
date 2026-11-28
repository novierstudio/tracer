import { produce, type Draft } from 'immer';
import type { AsaConfig, ConfigUpdate } from '../../model';
import { pixHash } from '../../model/asa';
import { formatError, formatHelp } from '../format';
import { GLOBAL_CONFIG, PRIV_EXEC, USER_EXEC, isConfigMode, prompt, type Mode } from '../modes';
import { complete, help, parse } from '../parser';
import { buildTree } from '../tree';
import type { CliDevice } from '../device/context';
import { bindQuery, type EngineQuery, type EngineStream } from '../device/query';
import type { DeviceSession, SessionResult } from '../device/session';
import { asaCommands } from './commands';
import { ASA_INVALID, type AsaContext, type AsaDevice, type AsaPending } from './context';

const ASA_TREE = buildTree<AsaContext>(asaCommands);

type State = { readonly mode: Mode; readonly pending?: AsaPending };

type Step = {
  readonly device: AsaDevice;
  readonly state: State;
  readonly output: readonly string[];
  /** The line did not parse, or the ASA refused it. */
  readonly failed?: true;
  readonly query?: EngineQuery;
  readonly stream?: EngineStream;
};

/** Lines a running-config holds that set nothing: comments, its header and `!` separators. */
const isComment = (line: string) => /^\s*(?:[:!]|ASA Version\b)/.test(line);

/** An ASA marks bad input with `ERROR:` before IOS's message. */
const asaError = (lines: readonly string[]) =>
  lines.map((line) => (line.startsWith('% ') ? `ERROR: ${line}` : line));

const ENABLE_ATTEMPTS = 3;

/**
 * `enable`'s password. An ASA asks even with none set, when an empty line passes; three wrong
 * answers end with `Access denied.`.
 */
function checkEnable(device: AsaDevice, state: State, pending: AsaPending, input: string): Step {
  const expected = device.config.enablePassword ?? pixHash('');
  if (pixHash(input) === expected) return { device, state: { mode: PRIV_EXEC }, output: [] };
  const attempts = pending.attempts + 1;
  if (attempts >= ENABLE_ATTEMPTS) {
    return { device, state: { mode: state.mode }, output: ['Access denied.'] };
  }
  return {
    device,
    state: { mode: state.mode, pending: { ...pending, attempts } },
    output: ['Invalid password'],
  };
}

function step(device: AsaDevice, state: State, line: string, width = 0): Step {
  if (state.pending) return checkEnable(device, state, state.pending, line);
  if (isComment(line)) return { device, state, output: [] };
  const parsed = parse(line, state.mode, ASA_TREE);
  if (parsed.kind === 'empty') return { device, state, output: [] };
  if (parsed.kind === 'error') {
    return { device, state, output: asaError(formatError(parsed.error, width)), failed: true };
  }
  const effects: {
    rejected?: string;
    asked?: AsaPending;
    query?: EngineQuery;
    stream?: EngineStream;
  } = {};
  let output: readonly string[] = [];
  const next = produce(device, (draft: Draft<AsaDevice>) => {
    const context: AsaContext = {
      device: draft,
      reject: (message) => {
        effects.rejected ??= message;
        return [];
      },
      ask: (pending) => {
        effects.asked = pending;
        return [];
      },
      query: (kind, render) => {
        effects.query = bindQuery(kind, render, device);
        return render(undefined, device);
      },
      stream: (stream) => void (effects.stream = stream),
    };
    output = parsed.execute(context);
  });
  if (effects.rejected !== undefined) {
    const output =
      effects.rejected === ASA_INVALID
        ? asaError(formatError({ kind: 'invalid', column: parsed.argsAt ?? 0 }, width))
        : [effects.rejected];
    return { device, state, output, failed: true };
  }
  if (effects.asked) {
    return { device: next, state: { mode: state.mode, pending: effects.asked }, output };
  }
  const { query, stream } = effects;
  return {
    device: next,
    state: { mode: parsed.mode },
    output,
    ...(query && { query }),
    ...(stream && { stream }),
  };
}

const toUpdate = (device: AsaDevice): ConfigUpdate => ({
  device: device.id,
  kind: 'firewall',
  config: device.config,
});

/** One console session on an ASA. It holds only the mode and a pending `enable` password. */
export function createAsaSession(start: State = { mode: USER_EXEC }): DeviceSession {
  let state: State = start;
  const promptOf = (device: AsaDevice) =>
    state.pending ? 'Password: ' : prompt(device.config.hostname, state.mode);
  const asa = (device: CliDevice): AsaDevice | undefined =>
    device.kind === 'firewall' ? device : undefined;
  return {
    get state() {
      return state;
    },
    get readingPassword() {
      return state.pending !== undefined;
    },
    closed: false,
    line: { kind: 'console' },
    prompt: (device) => {
      const found = asa(device);
      return found ? promptOf(found) : '';
    },
    run(device, text): SessionResult {
      const found = asa(device);
      if (!found) return { output: [], update: undefined };
      const result = step(found, state, text, promptOf(found).length);
      state = result.state;
      const update = result.device === found ? undefined : toUpdate(result.device);
      const { output, query, stream } = result;
      return { output, update, ...(query && { query }), ...(stream && { stream }) };
    },
    help(device, text) {
      const found = asa(device);
      if (!found || state.pending) return [];
      return formatHelp(help(text, state.mode, ASA_TREE), promptOf(found).length);
    },
    complete(device, text) {
      if (!asa(device) || state.pending) return { line: undefined, candidates: [] };
      return complete(text, state.mode, ASA_TREE);
    },
  };
}

/**
 * Replays running-config lines from global config mode, as an ASA loads its startup-config.
 * Lines it cannot apply are kept in `unknownLines`, so an import loses nothing.
 */
export function applyAsaLines(device: AsaDevice, lines: readonly string[]): AsaConfig {
  let current = device;
  let state: State = { mode: GLOBAL_CONFIG };
  const unknown: string[] = [];
  for (const raw of lines) {
    const text = raw.trimEnd();
    const result = step(current, state, text);
    current = result.device;
    state = isConfigMode(result.state.mode) ? result.state : { mode: GLOBAL_CONFIG };
    if (result.failed) unknown.push(text);
  }
  const { config } = current;
  return unknown.length === 0
    ? config
    : { ...config, unknownLines: [...config.unknownLines, ...unknown] };
}

/**
 * The ASA with the config it loads a file onto: its ports up with nothing set, so the file's
 * `shutdown` lines alone shut them, as `show running-config` writes every port.
 */
export function withBlankAsaConfig(device: AsaDevice): AsaDevice {
  const { startupConfig } = device.config;
  const config: AsaConfig = {
    hostname: device.config.hostname,
    interfaces: Object.fromEntries(device.ports.map((port) => [port.id, { shutdown: false }])),
    routes: [],
    objects: {},
    accessLists: {},
    accessGroups: [],
    dhcpd: { pools: {}, dns: [], enabled: [] },
    classMaps: {},
    policyMaps: {},
    unknownLines: [],
    ...(startupConfig && { startupConfig }),
  };
  return { ...device, config };
}
