import type { CmeStatus, EphoneStatus } from '../../engine/api';
import type { RouterConfig } from '../../model';
import type { IosDevice } from './context';
import { byTag, ciscoMac } from './show';

/** `show ephone`, `show ephone-dn` and `show telephony-service`, in Packet Tracer's layout. */

/** CME's ephones from config alone, none registered: what shows with no simulation to ask. */
function configEphones(config: RouterConfig): EphoneStatus[] {
  return byTag(config.ephones).map(([tag, ephone]) => ({
    tag,
    ...(ephone.mac && { mac: ephone.mac }),
    ...(ephone.type && { type: ephone.type }),
    buttons: ephone.buttons.map(({ button, dn }) => ({
      button,
      dn,
      ...(config.ephoneDns?.[dn]?.number !== undefined && {
        number: config.ephoneDns[dn]!.number,
      }),
      state: 'IDLE' as const,
    })),
  }));
}

const ephonesOf = (answer: CmeStatus | undefined, device: IosDevice) =>
  answer?.ephones ?? (device.kind === 'router' ? configEphones(device.config) : []);

const flag = (on: boolean) => (on ? 1 : 0);

export function showEphone(answer: CmeStatus | undefined, device: IosDevice): readonly string[] {
  return ephonesOf(answer, device).flatMap((ephone) => {
    const mac = ephone.mac ? ciscoMac(ephone.mac).toUpperCase() : '0000.0000.0000';
    const type = ephone.type ?? 'Unknown';
    const states = ephone.buttons.map((button) => button.state);
    const busy = states.some((state) => state !== 'IDLE');
    const head = ephone.registered
      ? `ephone-${ephone.tag} Mac:${mac} TCP socket:[${ephone.registered.socket}] activeLine:${busy ? 1 : 0} REGISTERED in SCCP ver 12/12 max_streams=0`
      : `ephone-${ephone.tag} Mac:${mac} TCP socket:[-1] activeLine:0 UNREGISTERED`;
    return [
      head,
      `mediaActive:${flag(states.includes('CONNECTED'))} offhook:${flag(states.includes('CONNECTED') || states.includes('ALERTING'))} ringing:${flag(states.includes('RINGING'))} reset:0 reset_sent:0 paging 0 debug:0 caps:${ephone.registered ? 8 : 0}`,
      `IP:${ephone.registered?.address ?? '0.0.0.0'} * ${type}  keepalive 0 max_line 2`,
      ...ephone.buttons.map(
        ({ button, dn, number, state }) =>
          `button ${button}: dn ${dn}  number ${number ?? ''} CH1   ${ephone.registered ? state : 'DOWN'}`,
      ),
      '',
    ];
  });
}

export function showEphoneDn(answer: CmeStatus | undefined, device: IosDevice): readonly string[] {
  if (device.kind !== 'router') return [];
  const ephones = ephonesOf(answer, device);
  return byTag(device.config.ephoneDns).flatMap(([tag, dn]) => {
    const on = ephones
      .filter((ephone) => ephone.registered)
      .flatMap((ephone) => ephone.buttons)
      .find((button) => button.dn === tag);
    return [
      `EPHONE-DN ${tag} number ${dn.number ?? ''} CH1   ${on?.state ?? 'DOWN'}`,
      'Preferred Codec: g711ulaw',
      '',
    ];
  });
}

export function showTelephonyService(device: IosDevice): readonly string[] {
  const telephony = device.kind === 'router' ? device.config.telephony : undefined;
  if (!telephony) return ['telephony-service is not configured'];
  const source = telephony.sourceAddress;
  return [
    'CONFIG (Version=4.1(0))',
    '=====================',
    'Version 4.1(0)',
    'Cisco Unified Communications Manager Express',
    'For on-line documentation please see:',
    'www.cisco.com/univercd/cc/td/doc/product/access/ip_ph/ip_ks/index.htm',
    '',
    `ip source-address ${source ? `${source.address} port ${source.port}` : '0.0.0.0 port 2000'}`,
    `max-ephones ${telephony.maxEphones ?? 0}`,
    `max-dn ${telephony.maxDn ?? 0}`,
    ...(telephony.autoAssign
      ? [`auto assign ${telephony.autoAssign.first} to ${telephony.autoAssign.last}`]
      : []),
    'max-conferences 8 gain -6',
    'voicemail 0',
    'cnf-file location: system:',
    'cnf-file option: PER-PHONE-TYPE',
    'network-locale[0] US   (This is the default network locale for this box)',
    'user-locale[0] US      (This is the default user locale for this box)',
    'time-format 12',
    'date-format mm-dd-yy',
    'timezone 0 Greenwich Standard Time',
    'keepalive 30 auxiliary 30',
    'timeout interdigit 10',
    'timeout busy 10',
    'timeout ringing 180',
    'caller-id name-only: enable',
    'transfer-system blind',
    'local directory service: enabled.',
  ];
}
