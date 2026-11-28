import { PlusIcon } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import type { CloudConfig, Device, FrameRelayEnd, PortId } from '@/model';
import { Dlci } from '@/model';
import { editorStore } from '@/model/store';
import { Button } from '@/ui/button';
import { inputClass, Select } from './config/controls';
import { Section } from './parts';
import { cellClass, FormError, RemoveButton, ServiceTable } from './services/parts';

type Cloud = Extract<Device, { kind: 'cloud' }>;

function commit(device: Cloud, config: Partial<CloudConfig>) {
  editorStore.getState().updateConfig({
    device: device.id,
    kind: device.kind,
    config: { ...device.config, ...config },
  });
}

const portsOf = (device: Cloud, kinds: readonly string[]) =>
  device.ports.filter((port) => kinds.includes(port.kind)).map((port) => port.id);

const endText = (end: FrameRelayEnd) => `${end.port} · ${end.dlci}`;

/** A serial port and a DLCI typed beside it: one end of a circuit in the add row. */
function EndPicker({
  label,
  ports,
  port,
  dlci,
  invalid,
  onPort,
  onDlci,
}: {
  label: string;
  ports: readonly PortId[];
  port: PortId | undefined;
  dlci: string;
  invalid: boolean;
  onPort: (port: PortId) => void;
  onDlci: (dlci: string) => void;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_4.5rem] gap-1.5">
      <Select
        aria-label={`${label} port`}
        value={port}
        onChange={(event) => onPort(event.target.value as PortId)}
      >
        {ports.map((id) => (
          <option key={id} value={id}>
            {id}
          </option>
        ))}
      </Select>
      <input
        aria-label={`${label} DLCI`}
        value={dlci}
        placeholder="DLCI"
        inputMode="numeric"
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid}
        onChange={(event) => onDlci(event.target.value)}
        className={inputClass(true, invalid)}
      />
    </div>
  );
}

/** Why the circuit cannot be added, or undefined when it can. */
function circuitProblem(
  circuits: CloudConfig['frameRelay'],
  a: FrameRelayEnd | undefined,
  b: FrameRelayEnd | undefined,
): string | undefined {
  if (!a || !b) return 'Each end needs a DLCI from 16 to 1007';
  if (a.port === b.port) return 'The two ends must be on different serial ports';
  for (const end of [a, b]) {
    const taken = circuits.some((circuit) =>
      [circuit.a, circuit.b].some((other) => other.port === end.port && other.dlci === end.dlci),
    );
    if (taken) return `${end.port} already uses DLCI ${end.dlci}`;
  }
  return undefined;
}

function FrameRelayTable({ device }: { device: Cloud }) {
  const serials = portsOf(device, ['serial']);
  const [aPort, setAPort] = useState(serials[0]);
  const [bPort, setBPort] = useState(serials[1] ?? serials[0]);
  const [aDlci, setADlci] = useState('');
  const [bDlci, setBDlci] = useState('');
  const [error, setError] = useState<string>();
  const id = useId();
  const circuits = device.config.frameRelay;

  const end = (port: PortId | undefined, dlci: string): FrameRelayEnd | undefined => {
    const parsed = Dlci.safeParse(Number(dlci));
    return port && dlci.trim() && parsed.success ? { port, dlci: parsed.data } : undefined;
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const a = end(aPort, aDlci);
    const b = end(bPort, bDlci);
    const problem = circuitProblem(circuits, a, b);
    if (problem || !a || !b) return setError(problem);
    commit(device, { frameRelay: [...circuits, { a, b }] });
    setADlci('');
    setBDlci('');
    setError(undefined);
  };

  const typed = (set: (value: string) => void) => (value: string) => {
    set(value);
    setError(undefined);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <ServiceTable
        label="Frame Relay circuits"
        columns={[['From'], ['To'], ['', 'w-7']]}
        empty={circuits.length === 0 ? 'No circuits yet.' : undefined}
      >
        {circuits.map((circuit) => (
          <tr key={`${endText(circuit.a)} ${endText(circuit.b)}`} className="border-t border-line">
            <td className={cellClass}>{endText(circuit.a)}</td>
            <td className={cellClass}>{endText(circuit.b)}</td>
            <td className="py-0.5 text-right">
              <RemoveButton
                name={`${endText(circuit.a)} to ${endText(circuit.b)}`}
                onClick={() =>
                  commit(device, { frameRelay: circuits.filter((other) => other !== circuit) })
                }
              />
            </td>
          </tr>
        ))}
      </ServiceTable>
      <form aria-label="Add a Frame Relay circuit" onSubmit={add} className="flex flex-col gap-1.5">
        <EndPicker
          label="From"
          ports={serials}
          port={aPort}
          dlci={aDlci}
          invalid={error !== undefined}
          onPort={typed((value) => setAPort(value as PortId))}
          onDlci={typed(setADlci)}
        />
        <EndPicker
          label="To"
          ports={serials}
          port={bPort}
          dlci={bDlci}
          invalid={error !== undefined}
          onPort={typed((value) => setBPort(value as PortId))}
          onDlci={typed(setBDlci)}
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" aria-label="Add circuit" className="px-1.5">
            <PlusIcon />
            Add
          </Button>
        </div>
        <FormError id={`${id}-error`} message={error} />
      </form>
    </div>
  );
}

function BridgeTable({ device }: { device: Cloud }) {
  const bridges = device.config.bridges;
  const isLine = (port: Cloud['ports'][number]) =>
    port.kind === 'phone' || ('coaxial' in port && port.coaxial === true);
  const lines = device.ports.filter(isLine).map((port) => port.id);
  const ethernets = device.ports
    .filter((port) => 'mac' in port && !isLine(port))
    .map((port) => port.id);
  const free = lines.filter((port) => !bridges.some((bridge) => bridge.from === port));
  const [picked, setPicked] = useState<PortId>();
  const [to, setTo] = useState(ethernets[0]);
  const from = picked !== undefined && free.includes(picked) ? picked : free[0];

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!from || !to) return;
    commit(device, { bridges: [...bridges, { from, to }] });
    setPicked(undefined);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <ServiceTable
        label="DSL and cable connections"
        columns={[['Line'], ['Ethernet'], ['', 'w-7']]}
        empty={bridges.length === 0 ? 'No connections yet.' : undefined}
      >
        {bridges.map((bridge) => (
          <tr key={bridge.from} className="border-t border-line">
            <td className={cellClass}>{bridge.from}</td>
            <td className={cellClass}>{bridge.to}</td>
            <td className="py-0.5 text-right">
              <RemoveButton
                name={`${bridge.from} to ${bridge.to}`}
                onClick={() =>
                  commit(device, { bridges: bridges.filter((other) => other !== bridge) })
                }
              />
            </td>
          </tr>
        ))}
      </ServiceTable>
      {free.length > 0 && (
        <form
          aria-label="Add a DSL or cable connection"
          onSubmit={add}
          className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5"
        >
          <Select
            aria-label="Line port"
            value={from}
            onChange={(event) => setPicked(event.target.value as PortId)}
          >
            {free.map((port) => (
              <option key={port} value={port}>
                {port}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Ethernet port"
            value={to}
            onChange={(event) => setTo(event.target.value as PortId)}
          >
            {ethernets.map((port) => (
              <option key={port} value={port}>
                {port}
              </option>
            ))}
          </Select>
          <Button type="submit" size="sm" aria-label="Add connection" className="px-1.5">
            <PlusIcon />
            Add
          </Button>
        </form>
      )}
    </div>
  );
}

/**
 * Cloud-PT's settings, as its Config tab has them: the Frame Relay circuits it switches between
 * its serial ports, and the DSL and cable lines it bridges to an Ethernet port. Each add or
 * remove applies at once, as one undo step.
 */
export function CloudConfigTab({ device }: { device: Cloud }) {
  return (
    <>
      <Section title="Frame Relay">
        <p className="text-xs text-fg-2">
          A frame that reaches one end on its DLCI leaves by the other end on that end’s DLCI.
        </p>
        <FrameRelayTable device={device} />
      </Section>
      <Section title="DSL and cable" className="border-t border-line">
        <p className="text-xs text-fg-2">
          Each modem or coaxial line is bridged to an Ethernet port, which leads to the provider’s
          router.
        </p>
        <BridgeTable device={device} />
      </Section>
    </>
  );
}
