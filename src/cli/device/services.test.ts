import { describe, expect, it } from 'vitest';
import type { IosDevice } from './context';
import { applyLines, withBlankConfig } from './session';
import { runningConfig } from './show';
import { consoleOn, router, switchDevice } from './testing';

const ENTER = ['enable', 'configure terminal'];

const cli = (device: IosDevice, lines: readonly string[]) => {
  const c = consoleOn(device);
  const output = c.runAll([...ENTER, ...lines, 'end']);
  return { c, output };
};

/** The running-config lines that name NTP or logging, in order. */
const servicesLines = (device: IosDevice) =>
  runningConfig(device).filter((line) => /^(ntp|logging)\b/.test(line));

describe('ntp server', () => {
  it('lists each server once, after the line blocks, and removes it with no', () => {
    const { c, output } = cli(router(), [
      'ntp server 192.168.1.20',
      'ntp server 192.168.1.21',
      'ntp server 192.168.1.20',
    ]);
    expect(output).toEqual(['Enter configuration commands, one per line.  End with CNTL/Z.']);
    const config = runningConfig(c.device);
    expect(config.slice(-5)).toEqual([
      '!',
      'ntp server 192.168.1.20',
      'ntp server 192.168.1.21',
      '!',
      'end',
    ]);
    expect(config.indexOf('ntp server 192.168.1.20')).toBeGreaterThan(
      config.indexOf('line vty 0 4'),
    );

    c.runAll(['configure terminal', 'no ntp server 192.168.1.20']);
    expect(servicesLines(c.device)).toEqual(['ntp server 192.168.1.21']);
    c.run('no ntp server 192.168.1.21');
    expect(c.device.config.ntpServers).toBeUndefined();
  });
});

describe('logging', () => {
  it('takes `logging <ip>` and `logging host <ip>`, and writes both as `logging <ip>`', () => {
    const { c } = cli(switchDevice(), ['logging 192.168.1.20', 'logging host 192.168.1.21']);
    expect(c.device.config.loggingHosts).toEqual(['192.168.1.20', '192.168.1.21']);
    expect(servicesLines(c.device)).toEqual(['logging 192.168.1.20', 'logging 192.168.1.21']);

    c.runAll(['configure terminal', 'no logging host 192.168.1.20', 'no logging 192.168.1.21']);
    expect(c.device.config.loggingHosts).toBeUndefined();
  });

  it('keeps logging trap by number or name, and leaves informational out', () => {
    const { c } = cli(router(), ['logging 192.168.1.20', 'logging trap 4']);
    expect(c.device.config.loggingTrap).toBe(4);
    expect(servicesLines(c.device)).toEqual(['logging trap warnings', 'logging 192.168.1.20']);

    c.runAll(['configure terminal', 'logging trap debugging']);
    expect(servicesLines(c.device)[0]).toBe('logging trap debugging');
    c.run('logging trap informational');
    expect(c.device.config.loggingTrap).toBeUndefined();
    c.run('logging trap err');
    expect(c.device.config.loggingTrap).toBe(3);
    c.run('no logging trap');
    expect(c.device.config.loggingTrap).toBeUndefined();
  });

  it('offers the levels by name and number', () => {
    const c = consoleOn(router());
    c.runAll(ENTER);
    const help = c.session.help(c.device, 'logging trap ');
    expect(help.join('\n')).toMatch(/<0-7>\s+Logging severity level/);
    expect(help.join('\n')).toMatch(/warnings\s+Warning conditions\s+\(severity=4\)/);
  });
});

it('replays NTP and logging from the running-config', () => {
  const { c } = cli(router(), [
    'ntp server 192.168.1.20',
    'logging 192.168.1.20',
    'logging trap notifications',
  ]);
  const blank = withBlankConfig(c.device);
  const { config, errors } = applyLines(blank, runningConfig(c.device));
  expect(errors).toEqual([]);
  expect(config).toMatchObject({
    ntpServers: ['192.168.1.20'],
    loggingHosts: ['192.168.1.20'],
    loggingTrap: 5,
    unknownLines: [],
  });
});
