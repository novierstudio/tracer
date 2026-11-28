import { bootMessages, logoutMessages, openConsole, type DeviceSession } from '@/cli';
import type { DeviceId } from '@/model';
import { deviceStack, type RemoteDeps, type RemoteStack } from './remote';
import { cliDevice, type Reply, type TerminalSession } from './session';

type Line =
  /** The device is off: the line reads and prints nothing. */
  | { readonly kind: 'off' }
  /** No session: Return starts one, as after boot or `exit`. */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'open'; readonly login: DeviceSession; readonly stack: RemoteStack };

/** A router, switch or ASA's console line. Sessions on it come and go; the line stays. */
export interface ConsoleLine {
  readonly session: TerminalSession;
  /** What the console shows before its first prompt. */
  readonly greeting: readonly string[];
  /** The device powered on or off. Returns what the console prints. */
  power(on: boolean): readonly string[];
}

const NO_COMPLETION = { line: undefined, candidates: [] };

/**
 * The console of device `id`. It opens with a session already started, since the device booted
 * before anyone looked. `exit` in EXEC ends the session and the line waits for Return to start
 * the next, which shows the MOTD and asks for the login again.
 */
export function consoleLine(deps: RemoteDeps, id: DeviceId): ConsoleLine {
  let line: Line = { kind: 'off' };

  /** Starts a session and returns what the console prints before its prompt. */
  const start = (): readonly string[] => {
    const device = cliDevice(deps.store, id);
    if (!device) return [];
    const { session, greeting } = openConsole(device);
    line = { kind: 'open', login: session, stack: deviceStack(deps, { id, session }) };
    return greeting;
  };

  const hangUp = () => {
    if (line.kind !== 'open') return;
    // The device's own Telnet and SSH sessions end with it.
    while (line.stack.depth > 0) line.stack.hooks.disconnect();
  };

  const run = (text: string): Reply => {
    if (line.kind === 'waiting') return start();
    if (line.kind === 'off') return [];
    const { login, stack } = line;
    const reply = stack.session.run(text);
    if (!login.closed) return reply;
    const device = cliDevice(deps.store, id);
    line = { kind: 'waiting' };
    const printed = Array.isArray(reply) ? reply : [];
    return device ? [...printed, ...logoutMessages(device)] : printed;
  };

  const session: TerminalSession = {
    get prompt() {
      return line.kind === 'open' ? line.stack.session.prompt : '';
    },
    get input() {
      if (line.kind === 'open') return line.stack.session.input;
      return line.kind === 'waiting' ? 'return' : 'none';
    },
    get history() {
      return line.kind === 'open' ? line.stack.session.history : undefined;
    },
    run,
    help: (text) => (line.kind === 'open' ? line.stack.session.help(text) : []),
    complete: (text) => (line.kind === 'open' ? line.stack.session.complete(text) : NO_COMPLETION),
    end: () => (line.kind === 'open' ? line.stack.session.end() : []),
  };

  const greeting = cliDevice(deps.store, id)?.powered === false ? [] : start();

  return {
    session,
    greeting,
    power(on) {
      const device = cliDevice(deps.store, id);
      hangUp();
      line = { kind: 'off' };
      if (!on || !device) return [];
      if (device.kind === 'firewall') return [...bootMessages(device), ...start()];
      line = { kind: 'waiting' };
      return bootMessages(device);
    },
  };
}
