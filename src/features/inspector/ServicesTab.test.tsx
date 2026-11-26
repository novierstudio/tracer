import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimTime } from '@/engine/core/time';
import { serverStatuses } from '@/features/simulation/serverStatus';
import { simulationStore } from '@/features/simulation/store';
import {
  DEFAULT_INDEX_HTML,
  DEFAULT_NTP_EPOCH,
  serverServices,
  type DeviceId,
  type Ipv4Address,
  type ServerServices,
} from '@/model';
import { editorStore } from '@/model/store';
import { TooltipProvider } from '@/ui/tooltip';
import { InspectorPanel } from './InspectorPanel';
import { buildOffice } from './testing';

vi.mock('@/features/terminal/Terminal', () => ({
  DeviceTerminal: ({ device }: { device: DeviceId }) => (
    <div role="log" aria-label={`Console of ${device}`} />
  ),
}));

let lab: ReturnType<typeof buildOffice>;

beforeEach(() => {
  lab = buildOffice();
  act(() => editorStore.getState().load(lab.topology));
});

afterEach(() => {
  serverStatuses.setState({}, true);
  simulationStore.setState({ now: 0 as SimTime });
});

const editor = () => editorStore.getState();

/** Loads the lab with Server1's services changed by `edit`. */
function loadServer(edit: (services: ServerServices) => ServerServices) {
  const device = lab.topology.devices[lab.server.id];
  if (device?.kind !== 'server') throw new Error('Server1 is not a server');
  const config = { ...device.config, services: edit(serverServices(device.config)) };
  const devices = { ...lab.topology.devices, [lab.server.id]: { ...device, config } };
  act(() => editor().load({ ...lab.topology, devices }));
}

const section = (name: string) => within(screen.getByRole('region', { name }));

/** Server1's services as the store has them now. */
function services() {
  const device = editor().topology.devices[lab.server.id];
  if (device?.kind !== 'server') throw new Error('Server1 is not a server');
  return serverServices(device.config);
}

function openServices() {
  render(
    <TooltipProvider>
      <InspectorPanel />
    </TooltipProvider>,
  );
  act(() => editor().select({ devices: [lab.server.id], links: [] }));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Services' }), { button: 0 });
}

const field = (name: string) => screen.getByRole('textbox', { name });

function addRecord(name: string, address: string) {
  fireEvent.change(field('Record name'), { target: { value: name } });
  fireEvent.change(field('Record address'), { target: { value: address } });
  fireEvent.click(screen.getByRole('button', { name: 'Add record' }));
}

describe('a server’s Services tab', () => {
  it('appears for a server only', () => {
    render(
      <TooltipProvider>
        <InspectorPanel />
      </TooltipProvider>,
    );
    act(() => editor().select({ devices: [lab.pc.id], links: [] }));
    expect(screen.queryByRole('tab', { name: 'Services' })).toBeNull();
    act(() => editor().select({ devices: [lab.server.id], links: [] }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Services' }), { button: 0 });
    expect(screen.getByRole('switch', { name: 'DNS service' })).toBeVisible();
    // A PC has no Services tab, so the tab kept from the server shows its Config.
    act(() => editor().select({ devices: [lab.pc.id], links: [] }));
    expect(screen.getByRole('form', { name: 'IP configuration' })).toBeVisible();
  });

  it('turns DNS on, adds and removes A records, as undoable config', () => {
    openServices();
    const dns = screen.getByRole('switch', { name: 'DNS service' });
    expect(dns).not.toBeChecked();
    fireEvent.click(dns);
    expect(services().dns.enabled).toBe(true);

    addRecord(' WWW.Lab.Local ', '192.168.1.20');
    expect(services().dns.records).toEqual([{ name: 'www.lab.local', address: '192.168.1.20' }]);
    const table = screen.getByRole('table', { name: 'DNS records' });
    expect(within(table).getByText('www.lab.local')).toBeVisible();
    expect(field('Record name')).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: 'Remove www.lab.local' }));
    expect(services().dns.records).toEqual([]);
    act(() => editor().undo());
    expect(services().dns.records).toHaveLength(1);
  });

  it('refuses a bad name, a bad address or a second record for a name', () => {
    openServices();
    addRecord('bad_name', '192.168.1.20');
    expect(screen.getByRole('alert')).toHaveTextContent('letters, digits and hyphens');
    expect(field('Record name')).toHaveAttribute('aria-invalid', 'true');
    addRecord('www.lab.local', '192.168.1.300');
    expect(screen.getByRole('alert')).toBeVisible();
    expect(field('Record address')).toHaveAttribute('aria-invalid', 'true');
    expect(services().dns.records).toEqual([]);

    addRecord('www.lab.local', '192.168.1.20');
    addRecord('www.lab.local', '192.168.1.21');
    expect(screen.getByRole('alert')).toHaveTextContent('www.lab.local already has a record');
    expect(services().dns.records).toHaveLength(1);
  });

  it('turns HTTP off, and saves index.html on blur or Save, or reverts it', () => {
    openServices();
    const http = screen.getByRole('switch', { name: 'HTTP service' });
    expect(http).toBeChecked();
    fireEvent.click(http);
    expect(services().http.enabled).toBe(false);

    const page = field('index.html');
    expect(page).toHaveValue(DEFAULT_INDEX_HTML);
    fireEvent.change(page, { target: { value: '<h1>Lab</h1>' } });
    fireEvent.blur(page);
    expect(services().http.indexHtml).toBe('<h1>Lab</h1>');

    fireEvent.change(page, { target: { value: '<h1>Saved</h1>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(services().http.indexHtml).toBe('<h1>Saved</h1>');

    fireEvent.change(page, { target: { value: '<h1>Draft</h1>' } });
    fireEvent.click(screen.getByRole('button', { name: 'Revert' }));
    expect(page).toHaveValue('<h1>Saved</h1>');
    expect(services().http.indexHtml).toBe('<h1>Saved</h1>');
  });
});

describe('a server’s file, mail, clock and log services', () => {
  const backup = { name: 'R1-confg', content: 'hostname R1\n' };

  it('lists the IOS images and the files uploaded to TFTP, and removes an upload', () => {
    loadServer((services) => ({ ...services, tftp: { enabled: true, files: [backup] } }));
    openServices();
    const tftp = section('TFTP');
    const files = tftp.getByTestId('tftp-files');
    expect(files).toBe(tftp.getByRole('table', { name: 'TFTP files' }));
    expect(within(files).getByText('c2960-lanbasek9-mz.150-2.SE4.bin')).toBeVisible();
    expect(within(files).getByText('R1-confg')).toBeVisible();
    // Only uploads can be removed.
    expect(tftp.getAllByRole('button', { name: /^Remove / })).toHaveLength(1);

    fireEvent.click(tftp.getByRole('button', { name: 'Remove R1-confg' }));
    expect(services().tftp.files).toEqual([]);
    fireEvent.click(tftp.getByRole('switch', { name: 'TFTP service' }));
    expect(services().tftp.enabled).toBe(false);
  });

  it('adds, edits and removes FTP users with Packet Tracer’s permission letters', () => {
    openServices();
    const ftp = section('FTP');
    const users = ftp.getByRole('table', { name: 'FTP users' });
    expect(within(users).getByText('RWDNL')).toBeVisible();

    fireEvent.change(ftp.getByRole('textbox', { name: 'FTP username' }), {
      target: { value: 'alice' },
    });
    fireEvent.change(ftp.getByRole('textbox', { name: 'FTP password' }), {
      target: { value: 'pass' },
    });
    fireEvent.click(ftp.getByRole('checkbox', { name: 'Read' }));
    fireEvent.click(ftp.getByRole('checkbox', { name: 'List' }));
    fireEvent.click(ftp.getByRole('button', { name: 'Add FTP user' }));
    const alice = {
      username: 'alice',
      password: 'pass',
      permissions: { write: false, read: true, delete: false, rename: false, list: true },
    };
    expect(services().ftp.users[1]).toEqual(alice);
    expect(within(users).getByText('RL')).toBeVisible();

    fireEvent.click(ftp.getByRole('button', { name: 'Edit alice' }));
    expect(ftp.getByRole('textbox', { name: 'FTP username' })).toHaveValue('alice');
    fireEvent.click(ftp.getByRole('checkbox', { name: 'Write' }));
    fireEvent.click(ftp.getByRole('button', { name: 'Save FTP user' }));
    expect(services().ftp.users[1]?.permissions.write).toBe(true);
    expect(services().ftp.users).toHaveLength(2);

    fireEvent.click(ftp.getByRole('button', { name: 'Remove cisco' }));
    expect(services().ftp.users.map((user) => user.username)).toEqual(['alice']);
    fireEvent.click(ftp.getByRole('switch', { name: 'FTP service' }));
    expect(services().ftp.enabled).toBe(false);
  });

  it('refuses an FTP username with a space or one that is taken', () => {
    openServices();
    const ftp = section('FTP');
    const add = (username: string) => {
      fireEvent.change(ftp.getByRole('textbox', { name: 'FTP username' }), {
        target: { value: username },
      });
      fireEvent.change(ftp.getByRole('textbox', { name: 'FTP password' }), {
        target: { value: 'pass' },
      });
      fireEvent.click(ftp.getByRole('button', { name: 'Add FTP user' }));
    };
    add('bad name');
    expect(ftp.getByRole('alert')).toHaveTextContent('no spaces');
    add('CISCO');
    expect(ftp.getByRole('alert')).toHaveTextContent('already has an account');
    expect(services().ftp.users).toHaveLength(1);
  });

  it('lists the FTP server’s uploads and removes one', () => {
    loadServer((services) => ({ ...services, ftp: { ...services.ftp!, files: [backup] } }));
    openServices();
    const ftp = section('FTP');
    expect(within(ftp.getByTestId('ftp-files')).getByText('R1-confg')).toBeVisible();
    fireEvent.click(ftp.getByRole('button', { name: 'Remove R1-confg' }));
    expect(services().ftp.files).toEqual([]);
  });

  it('turns SMTP and POP3 off, sets the domain, and keeps mail users with their mail', () => {
    openServices();
    const email = section('EMAIL');
    fireEvent.click(email.getByRole('switch', { name: 'SMTP service' }));
    fireEvent.click(email.getByRole('switch', { name: 'POP3 service' }));
    expect(services().email).toMatchObject({ smtp: false, pop3: false });

    const domain = email.getByRole('textbox', { name: 'Domain Name' });
    fireEvent.change(domain, { target: { value: 'bad domain' } });
    fireEvent.click(email.getByRole('button', { name: 'Set domain name' }));
    expect(email.getByRole('alert')).toBeVisible();
    fireEvent.change(domain, { target: { value: 'Lab.Local' } });
    fireEvent.click(email.getByRole('button', { name: 'Set domain name' }));
    expect(services().email.domain).toBe('lab.local');
    expect(domain).toHaveValue('lab.local');

    const addUser = (username: string) => {
      fireEvent.change(email.getByRole('textbox', { name: 'Mail user' }), {
        target: { value: username },
      });
      fireEvent.change(email.getByRole('textbox', { name: 'Mail password' }), {
        target: { value: 'pass' },
      });
      fireEvent.click(email.getByRole('button', { name: 'Add mail user' }));
    };
    addUser('Alice');
    expect(services().email.users).toEqual([{ username: 'Alice', password: 'pass' }]);
    addUser('alice');
    expect(email.getByRole('alert')).toHaveTextContent('already has an account');

    act(() =>
      serverStatuses.setState({
        [lab.server.id]: { clock: 0, syslog: [], mailboxes: { alice: 2 } },
      }),
    );
    const row = within(email.getByRole('table', { name: 'Mail users' })).getByText(
      'Alice',
    ).parentElement!;
    expect(within(row).getByText('2')).toBeVisible();

    fireEvent.click(email.getByRole('button', { name: 'Remove Alice' }));
    expect(services().email.users).toEqual([]);
  });

  it('shows the server’s clock running with simulated time, and sets it', () => {
    act(() => simulationStore.setState({ now: 5_000 as SimTime }));
    openServices();
    const ntp = section('NTP');
    const date = ntp.getByLabelText('NTP date');
    const time = ntp.getByLabelText('NTP time');
    expect(date).toHaveValue('2026-01-01');
    expect(time).toHaveValue('00:00:05');
    act(() => simulationStore.setState({ now: 65_000 as SimTime }));
    expect(time).toHaveValue('00:01:05');

    fireEvent.change(date, { target: { value: '2026-06-15' } });
    fireEvent.change(time, { target: { value: '12:30:00' } });
    fireEvent.click(ntp.getByRole('button', { name: 'Set clock' }));
    expect(services().ntp.epoch).toBe(Date.UTC(2026, 5, 15, 12, 30) - 65_000);
    expect(time).toHaveValue('12:30:00');
    act(() => editor().undo());
    expect(services().ntp.epoch).toBe(DEFAULT_NTP_EPOCH);

    fireEvent.click(ntp.getByRole('switch', { name: 'NTP service' }));
    expect(services().ntp.enabled).toBe(false);
  });

  it('shows what the syslog service logged, from the simulation', () => {
    openServices();
    const syslog = section('SYSLOG');
    const table = syslog.getByTestId('syslog-messages');
    expect(within(table).getByText('No messages yet.')).toBeVisible();
    act(() =>
      serverStatuses.setState({
        [lab.server.id]: {
          clock: 0,
          mailboxes: {},
          syslog: [
            {
              time: '*Mar  1 00:02:13.142',
              host: '192.168.1.1' as Ipv4Address,
              message: '%SYS-5-CONFIG_I: Configured from console by console',
            },
          ],
        },
      }),
    );
    expect(within(table).getByText('192.168.1.1')).toBeVisible();
    expect(
      within(table).getByText('*Mar 1 00:02:13.142', {
        normalizer: (text) => text.replace(/\s+/g, ' '),
      }),
    ).toBeVisible();
    expect(within(table).getByText(/%SYS-5-CONFIG_I/)).toBeVisible();

    fireEvent.click(syslog.getByRole('switch', { name: 'Syslog service' }));
    expect(services().syslog.enabled).toBe(false);
  });
});
