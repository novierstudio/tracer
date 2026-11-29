import type { DeviceId } from '@/model';
import { isIpv6 } from '@/model/ipv6';
import { err, ok, type Result } from '@/model/result';
import type {
  DeviceUnavailable,
  DhcpOutcome,
  DnsLookup,
  FetchEvent,
  FtpEvent,
  FtpHandle,
  MailOutcome,
  PingEvent,
  PingListener,
  ProbeHandle,
  SimAPI,
  SimEventBatch,
  TerminalEvent,
  TerminalHandle,
  TftpEvent,
  TraceEvent,
  TraceListener,
} from './api';
import { after, ms } from './core/time';
import type { Engine } from './engine';
import type { EventId } from './events';
import { createHistory, stepInstant, type History, type Input } from './history';
import { discoveryModule, discoveryStatus } from './l2/discovery';
import { macTable, spanningTreeOf, switchingModule, switchL2Status } from './l2/switching';
import { vtpModule, vtpStatus } from './l2/vtp';
import { aclHits } from './l3/acl';
import { closeFtp, sendFtp, startFtp } from './l3/ftp';
import { startMail } from './l3/mail';
import { cmeStatus } from './l3/cme';
import { phoneAction, phoneStatus } from './l3/phone';
import { snifferModule } from './sniffer';
import { ntpStatus } from './l3/ntp';
import { lapStatus, wlcStatus } from './l3/capwap';
import { iotServerStatus, thingStatus } from './l3/iot';
import { iotOf, runsIotServer } from '@/model/iot';
import { startTftp } from './l3/tftp';
import { arpTable, clearArp } from './l3/arp';
import { hostAddressingOf, routesOf, type IpContext } from './l3/context';
import { releaseDhcp, renewDhcp } from './l3/dhcpClient';
import { dhcpBindings } from './l3/dhcpServer';
import { lookup } from './l3/dnsResolver';
import { startFetch } from './l3/httpClient';
import { ipModule, stopProbe } from './l3/ip';
import { clearNat, natTranslations } from './l3/nat';
import { pingSummary, startPing } from './l3/ping';
import { closeTerminal, closeVty, sendTerminal, startTerminal, terminalEnds } from './l3/terminal';
import { startTrace } from './l3/traceroute';
import { hsrpModule, hsrpStatus } from './l3/hsrp';
import { frameRelayModule, frameRelayStatus } from './wan/frameRelay';
import { firewallStatus } from './security/policy';
import { ipv6Module, ipv6Status, startPing6, startTrace6, stopProbe6 } from './l3v6/ipv6';
import type { ModuleContext, SimModule } from './module';
import { eigrpModule, eigrpStatus } from './routing/eigrp/eigrp';
import { ospfModule } from './routing/ospf/ospf';
import { ospfStatus } from './routing/ospf/query';
import { ripModule, ripStatus } from './routing/rip';

/** The module a ping or traceroute runs in, IPv4's or IPv6's, and how it starts and stops there. */
type ProbeStack<S, E> = {
  readonly module: SimModule<S>;
  readonly start: (ctx: ModuleContext<S>, listener: (event: E) => void) => number;
  readonly stop: (ctx: ModuleContext<S>, id: number) => void;
};

/**
 * Binds a probe to its module. The result forgets the module's state type, which only the module
 * and its own `start` and `stop` read.
 */
const probeStack = <S, E>(
  module: SimModule<S>,
  stop: ProbeStack<S, E>['stop'],
  start: ProbeStack<S, E>['start'],
) => ({ module, start, stop }) as unknown as ProbeStack<unknown, E>;

/** The wall clock and frame timer that drive playback. The worker passes the real ones. */
export type FrameClock = {
  now(): number;
  request(callback: () => void): void;
};

const MAX_FRAME_MS = 100;
const MAX_STEPS_PER_FRAME = 8;

type Playback =
  { playing: false } | { playing: true; speed: number; lastWall: number; stepCredit: number };

/** Realtime runs on the wall clock. Simulation steps through a history it can step back in. */
type Run = { mode: 'realtime' } | { mode: 'simulation'; history: History };

type Status = Pick<SimEventBatch, 'now' | 'mode' | 'playing' | 'head' | 'canStepBack'>;

const sameStatus = (left: Status, right: Status) =>
  left.now === right.now &&
  left.mode === right.mode &&
  left.playing === right.playing &&
  left.head === right.head &&
  left.canStepBack === right.canStepBack;

/**
 * Wraps a listener so it hears each event once, however often stepping back replays it. `order`
 * places an event in the run, Infinity for the last one. If the history forgets the run, the
 * listener hears `ending`, the last event as it would be after what it heard.
 */
function hearOnce<E>(
  listener: (event: E) => void,
  order: (event: E) => number,
  ending: (heard: readonly E[]) => E,
) {
  let last = 0;
  const heard: E[] = [];
  const once = (event: E) => {
    const at = order(event);
    if (at <= last) return;
    last = at;
    heard.push(event);
    listener(event);
  };
  return {
    listener: once,
    forget() {
      if (last !== Infinity) once(ending(heard));
    },
  };
}

const pingOrder = (event: PingEvent) => (event.kind === 'summary' ? Infinity : event.seq);

/** A page load's steps in order. The response or the failure is the last. */
const FETCH_ORDER: Record<FetchEvent['kind'], number> = {
  resolving: 1,
  connecting: 2,
  response: Infinity,
  failed: Infinity,
};

/** A session opens, then fails or closes. Either of those is the last. */
const TERMINAL_ORDER: Record<TerminalEvent['kind'], number> = {
  open: 1,
  failed: Infinity,
  closed: Infinity,
};

/** A session opens, then each request's result comes in turn; it fails or closes last. */
function ftpOrder(event: FtpEvent): number {
  switch (event.kind) {
    case 'open':
      return 1;
    case 'result':
      return 1 + event.seq;
    case 'failed':
    case 'closed':
      return Infinity;
  }
}

/** Each block of a transfer in turn, then its end. */
const tftpOrder = (event: TftpEvent) => (event.kind === 'block' ? event.block : Infinity);

const traceOrder = (probesPerHop: number) => (event: TraceEvent) =>
  event.kind === 'done' ? Infinity : (event.hop - 1) * probesPerHop + event.probe;

/** A result whose value says the device cannot answer, folded into its error. */
function flatten<T>(
  result: Result<T | undefined, DeviceUnavailable>,
): Result<T, DeviceUnavailable> {
  if (!result.ok) return result;
  return result.value === undefined ? err('unsupported') : ok(result.value);
}

function checkCount(name: string, count: number) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`${name} must be a whole number >= 1, got ${count}`);
  }
}

function checkTimeout(timeoutMs: number) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new RangeError(`Timeout must be a finite number of milliseconds > 0, got ${timeoutMs}`);
  }
}

/** Implements SimAPI on top of an engine. Batches go to the listener at most once per frame. */
export function createSimService({
  engine,
  frames,
}: {
  engine: Engine;
  frames: FrameClock;
}): SimAPI {
  let run: Run = { mode: 'realtime' };
  let playback: Playback = { playing: false };
  let listener: ((batch: SimEventBatch) => void) | undefined;
  let flushed = 0 as EventId;
  let sent: Status | undefined;
  let framePending = false;
  /** How to cancel each ping and traceroute that has not ended. */
  const cancels = new Map<ProbeHandle, () => void>();
  /** Each open Telnet or SSH session: its device, and its id in that device's IP stack. */
  const terminals = new Map<TerminalHandle, { device: DeviceId; id: () => number }>();
  /** Each open FTP session: its device, and its client's id in that device's IP stack. */
  const ftpSessions = new Map<FtpHandle, { device: DeviceId; id: () => number }>();
  let nextHandle = 1;

  /** Applies an input now. In Simulation mode the history records it, so replays repeat it. */
  function input(entry: Input) {
    if (run.mode === 'simulation') run.history.input(entry);
    else entry.apply();
  }

  function stepOnce() {
    if (run.mode === 'simulation') run.history.forward();
    else stepInstant(engine);
  }

  function advance(play: Extract<Playback, { playing: true }>) {
    const wall = frames.now();
    const elapsed = Math.min(Math.max(wall - play.lastWall, 0), MAX_FRAME_MS);
    play.lastWall = wall;
    if (run.mode === 'realtime') {
      engine.runUntil(after(engine.now, ms(elapsed * play.speed)));
      return;
    }
    play.stepCredit = Math.min(
      play.stepCredit + (elapsed * play.speed) / 1000,
      MAX_STEPS_PER_FRAME,
    );
    for (; play.stepCredit >= 1; play.stepCredit -= 1) stepOnce();
  }

  function flush() {
    if (!listener) return;
    const head = engine.log.lastId;
    // A step back forgets events, so the next batch starts after the restored head.
    if (flushed > head) flushed = head;
    const status: Status = {
      now: engine.now,
      mode: run.mode,
      playing: playback.playing,
      head,
      canStepBack: run.mode === 'simulation' && run.history.canStepBack,
    };
    const events = engine.log.since(flushed);
    if (events.length === 0 && sent && sameStatus(sent, status)) return;
    flushed = head;
    sent = status;
    listener({ ...status, events, links: engine.linkStates() });
  }

  function onFrame() {
    framePending = false;
    if (playback.playing) {
      advance(playback);
      requestFrame();
    }
    flush();
  }

  function requestFrame() {
    if (framePending) return;
    framePending = true;
    frames.request(onFrame);
  }

  /**
   * Starts a ping or traceroute on `device` as an input, so a replay starts it again, and returns
   * the handle that cancels it. `stack` is the IPv4 or IPv6 module that runs it: its `start`
   * returns the run's id there, and its `stop` ends it.
   */
  function startProbe<E>(
    device: DeviceId,
    { module, start, stop }: ProbeStack<unknown, E>,
    listener: (event: E) => void,
    order: (event: E) => number,
    ending: (heard: readonly E[]) => E,
  ): Result<ProbeHandle, DeviceUnavailable> {
    const handle = nextHandle++ as ProbeHandle;
    const once = hearOnce(
      (event: E) => {
        if (order(event) === Infinity) cancels.delete(handle);
        listener(event);
      },
      order,
      ending,
    );
    let id = 0;
    let started: Result<void, DeviceUnavailable> | undefined;
    input({
      apply: () => {
        started = engine.withModule(device, module, (ctx) => void (id = start(ctx, once.listener)));
      },
      forget: () => {
        if (started?.ok) once.forget();
      },
    });
    requestFrame();
    if (!started!.ok) return started!;
    cancels.set(handle, () => {
      input({ apply: () => void engine.withModule(device, module, (ctx) => stop(ctx, id)) });
      requestFrame();
    });
    return ok(handle);
  }

  /**
   * Starts something on `device`'s IP stack as an input, so a replay starts it again, with the
   * listener hearing each event once. `ending` is what it hears if a step back un-starts it.
   */
  function startListening<E>(
    device: DeviceId,
    listener: (event: E) => void,
    order: (event: E) => number,
    ending: () => E,
    start: (ctx: IpContext, listener: (event: E) => void) => void,
  ): Result<void, DeviceUnavailable> {
    const once = hearOnce(listener, order, ending);
    let started: Result<void, DeviceUnavailable> | undefined;
    input({
      apply: () => {
        started = engine.withModule(device, ipModule, (ctx) => start(ctx, once.listener));
      },
      forget: () => {
        if (started?.ok) once.forget();
      },
    });
    requestFrame();
    return started!;
  }

  function play(speed: number) {
    if (!Number.isFinite(speed) || speed <= 0) {
      throw new RangeError(`Speed must be a finite number > 0, got ${speed}`);
    }
    playback = { playing: true, speed, lastWall: frames.now(), stepCredit: 0 };
    requestFrame();
  }

  return {
    load(topology) {
      if (run.mode === 'simulation') {
        run.history.dropFuture();
        playback = { playing: false };
      }
      cancels.clear();
      terminals.clear();
      ftpSessions.clear();
      engine.load(topology);
      flushed = 0 as EventId;
      sent = undefined;
      if (run.mode === 'simulation') run = { mode: 'simulation', history: createHistory(engine) };
      requestFrame();
    },
    applyPatch(patch) {
      input({ apply: () => engine.applyPatch(patch) });
      requestFrame();
    },
    setMode(next) {
      if (next === run.mode) return;
      if (run.mode === 'simulation') {
        // Realtime carries on from the moment on screen. What was stepped back from never happens.
        run.history.dropFuture();
        run = { mode: 'realtime' };
        engine.detectCollisions(false);
        play(1);
        return;
      }
      playback = { playing: false };
      engine.detectCollisions(true);
      run = { mode: 'simulation', history: createHistory(engine) };
      requestFrame();
    },
    step() {
      playback = { playing: false };
      const mark = engine.log.lastId;
      stepOnce();
      requestFrame();
      return engine.log.since(mark);
    },
    stepBack() {
      if (run.mode !== 'simulation') return false;
      playback = { playing: false };
      const stepped = run.history.back();
      requestFrame();
      return stepped;
    },
    play,
    pause() {
      playback = { playing: false };
      requestFrame();
    },
    runCommand: () => ({ kind: 'not-implemented' }),
    ping(device, target, options, listener) {
      if (options.count !== Infinity) checkCount('Count', options.count);
      checkTimeout(options.timeoutMs);
      const stack = isIpv6(target)
        ? probeStack(ipv6Module, stopProbe6, (ctx, once: PingListener) =>
            startPing6(ctx, target, options, once),
          )
        : probeStack(ipModule, stopProbe, (ctx, once: PingListener) =>
            startPing(ctx, target, options, once),
          );
      return startProbe(device, stack, listener, pingOrder, (heard) =>
        pingSummary(
          target,
          heard.length,
          heard.flatMap((event) => (event.kind === 'reply' ? [event.timeMs] : [])),
        ),
      );
    },
    traceroute(device, target, options, listener) {
      checkCount('Max hops', options.maxHops);
      checkCount('Probes per hop', options.probesPerHop);
      checkTimeout(options.timeoutMs);
      const stack = isIpv6(target)
        ? probeStack(ipv6Module, stopProbe6, (ctx, once: TraceListener) =>
            startTrace6(ctx, target, options, once),
          )
        : probeStack(ipModule, stopProbe, (ctx, once: TraceListener) =>
            startTrace(ctx, target, options, once),
          );
      return startProbe(
        device,
        stack,
        listener,
        traceOrder(options.probesPerHop),
        (): TraceEvent => ({ kind: 'done' }),
      );
    },
    cancel(handle) {
      cancels.get(handle)?.();
    },
    clearArp(device, address) {
      let cleared: Result<number, DeviceUnavailable> | undefined;
      input({
        apply: () => {
          cleared = engine.withModule(device, ipModule, (ctx) => clearArp(ctx, address));
        },
      });
      requestFrame();
      return cleared!;
    },
    arpTable: (device) => engine.withModule(device, ipModule, arpTable),
    routes: (device) => engine.withModule(device, ipModule, (ctx) => routesOf(ctx).routes),
    routingProtocols(device) {
      const rip = engine.withModule(device, ripModule, ripStatus);
      const ospf = engine.withModule(device, ospfModule, ospfStatus);
      const eigrp = engine.withModule(device, eigrpModule, eigrpStatus);
      if (!rip.ok) return rip;
      if (!ospf.ok) return ospf;
      return eigrp.ok ? ok({ rip: rip.value, ospf: ospf.value, eigrp: eigrp.value }) : eigrp;
    },
    macTable: (device) =>
      engine.withModule(device, switchingModule, (ctx) => macTable(ctx.state, ctx.now)),
    spanningTree: (device) =>
      engine.withModule(device, switchingModule, (ctx) =>
        spanningTreeOf(ctx.device, ctx.state, ctx.settings),
      ),
    layer2Status(device) {
      const discovery = engine.withModule(device, discoveryModule, discoveryStatus);
      if (!discovery.ok) return discovery;
      const switched = engine.withModule(device, switchingModule, switchL2Status);
      const ports = engine.withModule(device, discoveryModule, (ctx) =>
        Object.fromEntries(ctx.device.ports.map((port) => [port.id, ctx.portUp(port.id)])),
      );
      const vtp = engine.withModule(device, vtpModule, vtpStatus);
      const none = { etherchannels: [], portSecurity: [], errDisabled: [] };
      return ok({
        ...discovery.value,
        ...(switched.ok ? switched.value : none),
        ...(vtp.ok && vtp.value && { vtp: vtp.value }),
        ports: ports.ok ? ports.value : {},
        clock: engine.now,
      });
    },
    portStates: (device) =>
      engine.withModule(device, ipModule, (ctx) =>
        Object.fromEntries(ctx.device.ports.map((port) => [port.id, ctx.portUp(port.id)])),
      ),
    hostIp: (device) => flatten(engine.withModule(device, ipModule, hostAddressingOf)),
    dhcpBindings: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'router' || ctx.device.kind === 'switch'
            ? dhcpBindings(ctx)
            : undefined,
        ),
      ),
    dhcpRenew: (device, listener) =>
      startListening<DhcpOutcome>(
        device,
        listener,
        () => Infinity,
        () => ({ kind: 'failed' }),
        renewDhcp,
      ),
    dhcpRelease(device) {
      let released: Result<void, DeviceUnavailable> | undefined;
      input({ apply: () => void (released = engine.withModule(device, ipModule, releaseDhcp)) });
      requestFrame();
      return released!;
    },
    resolve: (device, name, server, listener) =>
      startListening<DnsLookup>(
        device,
        listener,
        () => Infinity,
        () => ({ kind: 'cancelled' }),
        (ctx, once) => lookup(ctx, name, server, once),
      ),
    browse: (device, target, listener) =>
      startListening<FetchEvent>(
        device,
        listener,
        (event) => FETCH_ORDER[event.kind],
        () => ({ kind: 'failed', failure: { kind: 'cancelled' } }),
        (ctx, once) => startFetch(ctx, target, once),
      ),
    ipv6Status: (device) => engine.withModule(device, ipv6Module, ipv6Status),
    standbyStatus: (device) => engine.withModule(device, hsrpModule, hsrpStatus),
    frameRelayStatus: (device) => engine.withModule(device, frameRelayModule, frameRelayStatus),
    firewallStatus: (device) => engine.withModule(device, ipModule, firewallStatus),
    openTerminal(device, target, protocol, listener) {
      const handle = nextHandle++ as TerminalHandle;
      let id = 0;
      const once = hearOnce(
        (event: TerminalEvent) => {
          if (TERMINAL_ORDER[event.kind] === Infinity) terminals.delete(handle);
          listener(event);
        },
        (event) => TERMINAL_ORDER[event.kind],
        (): TerminalEvent => ({ kind: 'failed', why: 'cancelled' }),
      );
      let started: Result<void, DeviceUnavailable> | undefined;
      input({
        apply: () => {
          started = engine.withModule(device, ipModule, (ctx) => {
            id = startTerminal(ctx, target, protocol, once.listener);
          });
        },
        forget: () => {
          if (started?.ok) once.forget();
        },
      });
      requestFrame();
      if (!started!.ok) return started!;
      terminals.set(handle, { device, id: () => id });
      return ok(handle);
    },
    terminalSend(handle, text) {
      const terminal = terminals.get(handle);
      if (!terminal) return;
      input({
        apply: () =>
          void engine.withModule(terminal.device, ipModule, (ctx) =>
            sendTerminal(ctx, terminal.id(), text),
          ),
      });
      requestFrame();
    },
    terminalClose(handle, server) {
      const terminal = terminals.get(handle);
      if (!terminal) return;
      input({
        apply: () => {
          const client = engine.withModule(terminal.device, ipModule, (ctx) =>
            terminalEnds(ctx, terminal.id()),
          );
          const ends = client.ok ? client.value : undefined;
          const closed =
            ends !== undefined &&
            server !== undefined &&
            engine.withModule(server, ipModule, (ctx) => closeVty(ctx, ends));
          if (closed && closed.ok && closed.value) return;
          engine.withModule(terminal.device, ipModule, (ctx) => closeTerminal(ctx, terminal.id()));
        },
      });
      requestFrame();
    },
    aclHits: (device) => engine.withModule(device, ipModule, aclHits),
    natTranslations: (device) => engine.withModule(device, ipModule, natTranslations),
    clearNatTranslations(device) {
      let cleared: Result<number, DeviceUnavailable> | undefined;
      input({ apply: () => void (cleared = engine.withModule(device, ipModule, clearNat)) });
      requestFrame();
      return cleared!;
    },
    tftp: (device, request, listener) =>
      startListening<TftpEvent>(
        device,
        listener,
        tftpOrder,
        () => ({ kind: 'failed', why: { kind: 'cancelled' } }),
        (ctx, once) => startTftp(ctx, request, once),
      ),
    ftpOpen(device, server, listener) {
      const handle = nextHandle++ as FtpHandle;
      let id = 0;
      const once = hearOnce(
        (event: FtpEvent) => {
          if (ftpOrder(event) === Infinity) ftpSessions.delete(handle);
          listener(event);
        },
        ftpOrder,
        (): FtpEvent => ({ kind: 'failed', why: 'cancelled' }),
      );
      let started: Result<void, DeviceUnavailable> | undefined;
      input({
        apply: () => {
          started = engine.withModule(device, ipModule, (ctx) => {
            id = startFtp(ctx, server, once.listener);
          });
        },
        forget: () => {
          if (started?.ok) once.forget();
        },
      });
      requestFrame();
      if (!started!.ok) return started!;
      ftpSessions.set(handle, { device, id: () => id });
      return ok(handle);
    },
    ftpSend(handle, request) {
      const session = ftpSessions.get(handle);
      if (!session) return;
      input({
        apply: () =>
          void engine.withModule(session.device, ipModule, (ctx) =>
            sendFtp(ctx, session.id(), request),
          ),
      });
      requestFrame();
    },
    ftpClose(handle) {
      const session = ftpSessions.get(handle);
      if (!session) return;
      input({
        apply: () =>
          void engine.withModule(session.device, ipModule, (ctx) => closeFtp(ctx, session.id())),
      });
      requestFrame();
    },
    mail: (device, request, listener) =>
      startListening<MailOutcome>(
        device,
        listener,
        () => Infinity,
        () => ({ kind: 'failed', failure: { kind: 'cancelled' } }),
        (ctx, once) => startMail(ctx, request, once),
      ),
    ntpStatus: (device) => engine.withModule(device, ipModule, ntpStatus),
    phoneStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'ipPhone' ? phoneStatus(ctx) : undefined,
        ),
      ),
    phoneAction(device, action) {
      let done: Result<void, DeviceUnavailable> | undefined;
      input({
        apply: () =>
          void (done = engine.withModule(device, ipModule, (ctx) => phoneAction(ctx, action))),
      });
      requestFrame();
      return done!;
    },
    cmeStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'router' ? cmeStatus(ctx) : undefined,
        ),
      ),
    snifferCapture: (device) =>
      engine.withModule(device, snifferModule, (ctx) => [...ctx.state.captured]),
    serverStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'server'
            ? {
                clock: ntpStatus(ctx).clock,
                syslog: [...ctx.state.apps.syslog],
                mailboxes: Object.fromEntries(
                  [...ctx.state.apps.mailboxes].map(([user, mails]) => [user, mails.length]),
                ),
              }
            : undefined,
        ),
      ),
    lapStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'lightweightAp' ? lapStatus(ctx) : undefined,
        ),
      ),
    wlcStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          ctx.device.kind === 'wlc' ? wlcStatus(ctx) : undefined,
        ),
      ),
    iotServerStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          runsIotServer(ctx.device) ? iotServerStatus(ctx) : undefined,
        ),
      ),
    thingStatus: (device) =>
      flatten(
        engine.withModule(device, ipModule, (ctx) =>
          iotOf(ctx.device) ? thingStatus(ctx) : undefined,
        ),
      ),
    logMessage(device, text) {
      let logged: Result<void, DeviceUnavailable> | undefined;
      input({
        apply: () => void (logged = engine.withModule(device, ipModule, (ctx) => ctx.syslog(text))),
      });
      requestFrame();
      return logged!;
    },
    subscribe(next) {
      listener = next;
      sent = undefined;
      requestFrame();
    },
  };
}
