import { describe, expect, it } from 'vitest';
import {
  PortId,
  type Device,
  type DeviceId,
  type FtpPermissions,
  type ServerServices,
} from '@/model';
import { DEFAULT_SERVER_SERVICES } from '@/model/defaults';
import type {
  FtpEvent,
  FtpHandle,
  FtpRequest,
  FtpResult,
  MailOutcome,
  MailRequest,
  TftpEvent,
  TftpRequest,
} from '../api';
import { after, ms, simTime } from '../core/time';
import { createEngine } from '../engine';
import type { ServerFilesEvent } from '../events';
import { createSimService } from '../service';
import { STACKS } from '../stacks';
import { ip, labBuilder, STP_CONVERGED } from '../testing';

const ALL: FtpPermissions = { write: true, read: true, delete: true, rename: true, list: true };

/**
 * R1 192.168.1.1, Server1 192.168.1.20, PC1 .10 and PC2 .11, all on SW1. Server1 runs every
 * service, with FTP users `cisco` (all rights) and `reader` (read and list), and mail for
 * user1 and user2 at lab.local.
 */
function servicesLab(services: Partial<ServerServices> = {}) {
  const lab = labBuilder();
  const sw = lab.switch('SW1');
  const sw2 = lab.switch('SW2');
  const r1 = lab.router('R1', {
    'GigabitEthernet0/0': '192.168.1.1/24',
    'GigabitEthernet0/1': '10.0.0.1/24',
  });
  const server = lab.host('server', 'Server1', '192.168.1.20/24', '192.168.1.1');
  const pc1 = lab.host('pc', 'PC1', '192.168.1.10/24', '192.168.1.1');
  const pc2 = lab.host('pc', 'PC2', '192.168.1.11/24', '192.168.1.1');
  lab.edit(server, (device) =>
    device.kind === 'server'
      ? {
          ...device,
          config: {
            ...device.config,
            services: {
              ...DEFAULT_SERVER_SERVICES,
              ftp: {
                enabled: true,
                files: [],
                users: [
                  { username: 'cisco', password: 'cisco', permissions: ALL },
                  {
                    username: 'reader',
                    password: 'pw',
                    permissions: { ...ALL, write: false, delete: false, rename: false },
                  },
                ],
              },
              email: {
                smtp: true,
                pop3: true,
                domain: 'lab.local',
                users: [
                  { username: 'user1', password: 'one' },
                  { username: 'user2', password: 'two' },
                ],
              },
              ...services,
            },
          },
        }
      : device,
  );
  lab.connect(r1, 'GigabitEthernet0/0', sw, 'GigabitEthernet0/1');
  lab.connect(r1, 'GigabitEthernet0/1', sw2, 'GigabitEthernet0/1');
  lab.connect(server, 'FastEthernet0', sw, 'FastEthernet0/1');
  lab.connect(pc1, 'FastEthernet0', sw, 'FastEthernet0/2');
  lab.connect(pc2, 'FastEthernet0', sw, 'FastEthernet0/3');
  return { lab, r1, server, pc1, pc2 };
}

function simulate(lab: ReturnType<typeof servicesLab>['lab']) {
  const engine = createEngine({ seed: 1, stacks: STACKS, linkDelay: ms(1) });
  const sim = createSimService({ engine, frames: { now: () => 0, request: () => {} } });
  sim.load(lab.topology);
  engine.runUntil(simTime(STP_CONVERGED));
  const run = (duration = 10_000) => engine.runUntil(after(engine.now, ms(duration)));
  /** Applies an edit to a device as the editor would: through a patch. */
  const edit = (id: DeviceId, change: (device: Device) => Device) => {
    lab.edit(id, change);
    sim.applyPatch({ devices: { [id]: lab.device(id) }, links: {} });
  };
  return { engine, sim, run, edit };
}

const expectOk = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('TFTP', () => {
  const config = [
    'hostname R1',
    '!',
    'interface GigabitEthernet0/0',
    ' ip address 192.168.1.1 255.255.255.0',
    '!',
    'end',
  ].join('\n');
  const long = 'x'.repeat(1300);

  function transfer(sim: ReturnType<typeof simulate>, device: DeviceId, request: TftpRequest) {
    const heard: TftpEvent[] = [];
    expectOk(sim.sim.tftp(device, request, (event) => heard.push(event)));
    sim.run();
    return heard;
  }

  it('backs up a config to the server and restores it, block by block', () => {
    const { lab, r1, server } = servicesLab();
    const sim = simulate(lab);
    const mark = sim.engine.log.lastId;

    const put = transfer(sim, r1, {
      op: 'put',
      server: ip('192.168.1.20'),
      file: 'R1-confg',
      content: config,
    });
    expect(put).toEqual([
      { kind: 'block', block: 1 },
      { kind: 'done', bytes: config.length, content: config, elapsed: expect.any(Number) },
    ]);
    const stored = sim.engine.log
      .since(mark)
      .filter((event): event is ServerFilesEvent => event.kind === 'server-files');
    expect(stored).toMatchObject([
      { device: server, service: 'tftp', files: [{ name: 'R1-confg', content: config }] },
    ]);

    const get = transfer(sim, r1, { op: 'get', server: ip('192.168.1.20'), file: 'R1-confg' });
    expect(get.at(-1)).toMatchObject({ kind: 'done', bytes: config.length, content: config });
  });

  it('splits a file into 512-byte blocks and ends with a short one', () => {
    const { lab, r1 } = servicesLab();
    const sim = simulate(lab);
    transfer(sim, r1, { op: 'put', server: ip('192.168.1.20'), file: 'big', content: long });
    const get = transfer(sim, r1, { op: 'get', server: ip('192.168.1.20'), file: 'big' });
    expect(get.map((event) => event.kind)).toEqual(['block', 'block', 'block', 'done']);
    expect(get.at(-1)).toMatchObject({ content: long });
  });

  it('answers File not found, and stays silent with TFTP off', () => {
    const { lab, r1 } = servicesLab({ tftp: { enabled: false, files: [] } });
    const sim = simulate(lab);
    expect(transfer(sim, r1, { op: 'get', server: ip('192.168.1.20'), file: 'x' })).toEqual([
      { kind: 'failed', why: { kind: 'timeout' } },
    ]);

    const on = servicesLab();
    const live = simulate(on.lab);
    expect(transfer(live, on.r1, { op: 'get', server: ip('192.168.1.20'), file: 'x' })).toEqual([
      { kind: 'failed', why: { kind: 'error', code: 1, message: 'File not found' } },
    ]);
  });
});

describe('FTP', () => {
  function session(sim: ReturnType<typeof simulate>, device: DeviceId) {
    const heard: FtpEvent[] = [];
    const handle: FtpHandle = expectOk(
      sim.sim.ftpOpen(device, ip('192.168.1.20'), (event) => heard.push(event)),
    );
    sim.run();
    const send = (request: FtpRequest): FtpResult => {
      const before = heard.length;
      sim.sim.ftpSend(handle, request);
      sim.run();
      const result = heard.slice(before).find((event) => event.kind === 'result');
      if (result?.kind !== 'result') throw new Error(`no result for ${request.kind}`);
      return result.result;
    };
    return { heard, send, handle };
  }

  it('logs in, puts, lists, gets, renames, deletes and quits', () => {
    const { lab, pc1 } = servicesLab();
    const sim = simulate(lab);
    const { heard, send } = session(sim, pc1);
    expect(heard[0]).toEqual({
      kind: 'open',
      greeting: { code: 220, text: 'Welcome to PT Ftp server' },
    });
    expect(send({ kind: 'user', name: 'cisco' }).reply).toEqual({
      code: 331,
      text: 'Username ok, need password',
    });
    expect(send({ kind: 'pass', password: 'cisco' }).reply.code).toBe(230);

    expect(send({ kind: 'put', file: 'sampleFile.txt', content: 'hello ftp' }).reply).toEqual({
      code: 226,
      text: 'Transfer complete.',
    });
    const list = send({ kind: 'list' });
    expect(list.listing?.at(-1)).toEqual({ name: 'sampleFile.txt', size: 9 });
    expect(list.listing?.[0]?.name).toBe('asa842-k8.bin');
    expect(send({ kind: 'get', file: 'sampleFile.txt' })).toMatchObject({
      reply: { code: 226 },
      content: 'hello ftp',
    });
    expect(send({ kind: 'rename', from: 'sampleFile.txt', to: 'renamed.txt' }).reply.code).toBe(
      250,
    );
    expect(send({ kind: 'get', file: 'sampleFile.txt' }).reply.code).toBe(550);
    expect(send({ kind: 'delete', file: 'renamed.txt' }).reply).toEqual({
      code: 250,
      text: 'Deleted file successfully.',
    });
    expect(send({ kind: 'quit' }).reply.code).toBe(221);
    expect(heard.at(-1)).toEqual({ kind: 'closed' });
  });

  it('refuses what an account may not do, and a wrong password', () => {
    const { lab, pc1 } = servicesLab();
    const sim = simulate(lab);
    const admin = session(sim, pc1);
    admin.send({ kind: 'user', name: 'cisco' });
    admin.send({ kind: 'pass', password: 'cisco' });
    admin.send({ kind: 'put', file: 'notes.txt', content: 'secret' });

    const reader = session(sim, pc1);
    reader.send({ kind: 'user', name: 'reader' });
    expect(reader.send({ kind: 'pass', password: 'wrong' }).reply).toEqual({
      code: 530,
      text: 'Login incorrect.',
    });
    expect(reader.send({ kind: 'list' }).reply.code).toBe(530);
    reader.send({ kind: 'user', name: 'reader' });
    reader.send({ kind: 'pass', password: 'pw' });
    expect(reader.send({ kind: 'get', file: 'notes.txt' }).content).toBe('secret');
    expect(reader.send({ kind: 'put', file: 'x.txt', content: 'x' }).reply).toEqual({
      code: 550,
      text: 'Permission denied.',
    });
    expect(reader.send({ kind: 'delete', file: 'notes.txt' }).reply.code).toBe(550);
    expect(reader.send({ kind: 'rename', from: 'notes.txt', to: 'y' }).reply.code).toBe(550);
  });
});

describe('Email', () => {
  function mail(sim: ReturnType<typeof simulate>, device: DeviceId, request: MailRequest) {
    const heard: MailOutcome[] = [];
    expectOk(sim.sim.mail(device, request, (outcome) => heard.push(outcome)));
    sim.run();
    return heard;
  }

  it('delivers a mail from PC1 to PC2 through the server', () => {
    const { lab, pc1, pc2 } = servicesLab();
    const sim = simulate(lab);
    const sent = mail(sim, pc1, {
      kind: 'send',
      server: '192.168.1.20',
      mail: { from: 'user1@lab.local', to: ['user2@lab.local'], subject: 'Hi', body: 'Hello PC2' },
    });
    expect(sent).toEqual([{ kind: 'sent', server: '192.168.1.20' }]);

    const received = mail(sim, pc2, {
      kind: 'receive',
      server: '192.168.1.20',
      username: 'user2',
      password: 'two',
    });
    expect(received).toMatchObject([
      {
        kind: 'received',
        mails: [
          { from: 'user1@lab.local', to: 'user2@lab.local', subject: 'Hi', body: 'Hello PC2' },
        ],
      },
    ]);
    // POP3 took it off the server.
    const again = mail(sim, pc2, {
      kind: 'receive',
      server: '192.168.1.20',
      username: 'user2',
      password: 'two',
    });
    expect(again).toMatchObject([{ kind: 'received', mails: [] }]);
  });

  it('rejects an unknown recipient and a wrong password', () => {
    const { lab, pc1 } = servicesLab();
    const sim = simulate(lab);
    expect(
      mail(sim, pc1, {
        kind: 'send',
        server: '192.168.1.20',
        mail: { from: 'user1@lab.local', to: ['nobody@lab.local'], subject: '', body: '' },
      }),
    ).toEqual([
      {
        kind: 'failed',
        failure: { kind: 'rejected', reply: '550 Requested action not taken: mailbox unavailable' },
      },
    ]);
    expect(
      mail(sim, pc1, { kind: 'receive', server: '192.168.1.20', username: 'user1', password: 'x' }),
    ).toEqual([
      { kind: 'failed', failure: { kind: 'rejected', reply: '-ERR Authentication failed' } },
    ]);
  });
});

describe('NTP', () => {
  it('sets a router clock from the server once it answers', () => {
    const { lab, r1, server } = servicesLab({
      ntp: { enabled: true, epoch: Date.UTC(2026, 5, 1, 12) },
    });
    const sim = simulate(lab);
    const before = expectOk(sim.sim.ntpStatus(r1));
    expect(before.synced).toBe(false);
    expect(new Date(before.clock).getUTCFullYear()).toBe(1993);

    sim.edit(r1, (device) =>
      device.kind === 'router'
        ? { ...device, config: { ...device.config, ntpServers: [ip('192.168.1.20')] } }
        : device,
    );
    expect(expectOk(sim.sim.ntpStatus(r1)).associations).toMatchObject([
      { address: '192.168.1.20', reference: '.INIT.', stratum: 16, reach: 0, selected: false },
    ]);
    sim.run(5000);

    const after = expectOk(sim.sim.ntpStatus(r1));
    const serverClock = expectOk(sim.sim.serverStatus(server)).clock;
    expect(after.synced).toBe(true);
    expect(Math.abs(after.clock - serverClock)).toBeLessThan(10);
    expect(after.sync).toMatchObject({ server: '192.168.1.20', stratum: 2 });
    expect(after.associations).toMatchObject([
      { address: '192.168.1.20', reference: '127.127.1.1', stratum: 1, reach: 1, selected: true },
    ]);
  });
});

describe('Syslog', () => {
  it('sends %LINK and %LINEPROTO to the logging host when an interface shuts', () => {
    const { lab, r1, server } = servicesLab();
    const sim = simulate(lab);
    const router = (change: (config: Extract<Device, { kind: 'router' }>['config']) => object) =>
      sim.edit(r1, (device) =>
        device.kind === 'router'
          ? ({ ...device, config: { ...device.config, ...change(device.config) } } as Device)
          : device,
      );
    router(() => ({ loggingHosts: [ip('192.168.1.20')] }));
    sim.run(2000);
    const gi01 = PortId.parse('GigabitEthernet0/1');
    router((config) => ({
      interfaces: { ...config.interfaces, [gi01]: { ...config.interfaces[gi01]!, shutdown: true } },
    }));
    sim.run(2000);
    expect(expectOk(sim.sim.serverStatus(server)).syslog).toEqual([
      {
        time: expect.stringMatching(/^\*Mar {2}1 00:00:\d\d\.\d{3}$/),
        host: '192.168.1.1',
        message:
          '%LINK-5-CHANGED: Interface GigabitEthernet0/1, changed state to administratively down',
      },
      {
        time: expect.any(String),
        host: '192.168.1.1',
        message:
          '%LINEPROTO-5-UPDOWN: Line protocol on Interface GigabitEthernet0/1, changed state to down',
      },
    ]);
  });

  it('filters by logging trap', () => {
    const { lab, r1, server } = servicesLab();
    const sim = simulate(lab);
    sim.edit(r1, (device) =>
      device.kind === 'router'
        ? {
            ...device,
            config: { ...device.config, loggingHosts: [ip('192.168.1.20')], loggingTrap: 4 },
          }
        : device,
    );
    expectOk(sim.sim.logMessage(r1, '%SYS-5-CONFIG_I: Configured from console by console'));
    expectOk(
      sim.sim.logMessage(r1, '%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down'),
    );
    sim.run(2000);
    expect(expectOk(sim.sim.serverStatus(server)).syslog.map((entry) => entry.message)).toEqual([
      '%LINK-3-UPDOWN: Interface GigabitEthernet0/1, changed state to down',
    ]);
  });
});
