import { PhoneCallIcon, PhoneIcon, PhoneOffIcon, PlugZapIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { PhoneStatus } from '@/engine/api';
import { sendPhoneAction, usePhoneStatus } from '@/features/simulation/phoneStatus';
import type { Device, DeviceId, Topology } from '@/model';
import { phonePowered } from '@/model/power';
import { Button } from '@/ui/button';
import { cn } from '@/ui/cn';
import { EmptyState } from '@/ui/empty-state';

type Phone = Extract<Device, { kind: 'ipPhone' | 'analogPhone' }>;

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'] as const;

/**
 * The phone that carries `device`'s calls: an IP phone itself, or for an analog phone the VoIP
 * adapter its phone cable runs to.
 */
function lineDevice(
  topology: Topology,
  device: Phone,
): Extract<Device, { kind: 'ipPhone' }> | undefined {
  if (device.kind === 'ipPhone') return device;
  const link = Object.values(topology.links).find(
    (candidate) =>
      candidate.cable === 'phone' &&
      [candidate.a, candidate.b].some((end) => end.device === device.id),
  );
  const far = link && (link.a.device === device.id ? link.b : link.a);
  const adapter = far && topology.devices[far.device];
  return adapter?.kind === 'ipPhone' ? adapter : undefined;
}

/** What the screen says about the call, in a line. */
function callLine(status: PhoneStatus): string {
  const { call } = status;
  switch (call.kind) {
    case 'idle':
      return 'Ready';
    case 'dialing':
      return `Dialing ${call.number}…`;
    case 'ring-out':
      return `Calling ${call.remote}, ringing`;
    case 'ring-in':
      return `Incoming call from ${call.remote}`;
    case 'connected':
      return `Connected to ${call.remote}`;
    case 'failed':
      return call.reason === 'busy' ? `${call.number} is busy` : `${call.number} is not in service`;
  }
}

const REGISTRATION_LINES: Record<PhoneStatus['registration'], string> = {
  unregistered: 'Unregistered: waiting for an address and a call agent',
  registering: 'Registering…',
  registered: 'Registered',
  rejected: 'Registration rejected',
};

/**
 * Packet Tracer's phone GUI: the screen with the phone's number and its call, a keypad to dial,
 * and the handset to answer and hang up. An analog phone works through its VoIP adapter.
 */
export function PhoneGui({ device, topology }: { device: Phone; topology: Topology }) {
  const line = lineDevice(topology, device);
  const status = usePhoneStatus(line?.id);
  if (!line) {
    return (
      <EmptyState icon={PlugZapIcon} title="No phone line" className="pt-12">
        <p>Connect the Phone port to a Home-VoIP-PT's Phone port with a phone cable.</p>
      </EmptyState>
    );
  }
  if (!device.powered || !phonePowered(topology, line)) {
    return (
      <EmptyState
        icon={PlugZapIcon}
        title={`${line.config.hostname} has no power`}
        className="pt-12"
      >
        <p>Plug in its power adapter in the Physical tab, or connect it to a PoE switch port.</p>
      </EmptyState>
    );
  }
  return <Handset key={line.id} line={line.id} status={status} />;
}

function Handset({ line, status }: { line: DeviceId; status: PhoneStatus | undefined }) {
  const [digits, setDigits] = useState('');
  const registered = status?.registration === 'registered';
  const call = status?.call ?? { kind: 'idle' as const };
  const act = (action: Parameters<typeof sendPhoneAction>[1]) => void sendPhoneAction(line, action);

  const dial = (event: FormEvent) => {
    event.preventDefault();
    if (!digits) return;
    act({ kind: 'dial', number: digits });
    setDigits('');
  };

  return (
    <div className="flex flex-col gap-3 px-3 py-3">
      <section
        aria-label="Phone screen"
        className="flex flex-col gap-1 rounded-xl border border-line bg-surface-2/60 px-3 py-2.5"
      >
        <p className="flex items-center justify-between text-2xs text-fg-3">
          <span>Line 1</span>
          <span>{status ? REGISTRATION_LINES[status.registration] : 'Starting…'}</span>
        </p>
        <p className="font-mono text-lg text-fg-1 tabular-nums" aria-label="Number">
          {status?.number ?? '----'}
        </p>
        <p role="status" className="text-xs text-fg-2">
          {status && registered ? callLine(status) : ' '}
        </p>
        {call.kind === 'connected' && status && (
          <p className="text-2xs text-fg-3 tabular-nums">
            Voice packets sent {status.rtpSent}, heard {status.rtpHeard}
          </p>
        )}
      </section>
      <form onSubmit={dial} className="flex flex-col gap-2">
        <input
          aria-label="Number to dial"
          inputMode="numeric"
          value={digits}
          disabled={!registered || call.kind !== 'idle'}
          onChange={(event) => setDigits(event.target.value.replace(/\D/g, ''))}
          className="h-8 rounded-md border border-line bg-surface-1 px-2 font-mono text-sm text-fg-1 disabled:opacity-50"
        />
        <div className="grid grid-cols-3 gap-1.5" aria-label="Keypad">
          {KEYS.map((key) => (
            <button
              key={key}
              type="button"
              disabled={!registered || call.kind !== 'idle' || !/\d/.test(key)}
              onClick={() => setDigits((current) => current + key)}
              className="h-8 cursor-default rounded-md border border-line bg-surface-1 font-mono text-sm text-fg-1 hover:bg-surface-2 disabled:opacity-40"
            >
              {key}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          {call.kind === 'ring-in' ? (
            <Button
              type="button"
              size="sm"
              className="flex-1"
              onClick={() => act({ kind: 'answer' })}
            >
              <PhoneCallIcon />
              Answer
            </Button>
          ) : (
            <Button
              type="submit"
              size="sm"
              className="flex-1"
              disabled={!registered || call.kind !== 'idle' || !digits}
            >
              <PhoneIcon />
              Dial
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={cn('flex-1', call.kind !== 'idle' && 'text-err')}
            disabled={call.kind === 'idle'}
            onClick={() => act({ kind: 'hang-up' })}
          >
            <PhoneOffIcon />
            Hang up
          </Button>
        </div>
      </form>
    </div>
  );
}
