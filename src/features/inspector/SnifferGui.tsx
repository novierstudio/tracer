import { RadarIcon } from 'lucide-react';
import { describeFrame, PROTOCOLS, protocolOf } from '@/features/simulation/protocols';
import { useSnifferCapture } from '@/features/simulation/snifferCapture';
import { formatTime } from '@/features/simulation/Timeline';
import type { Device } from '@/model';
import { EmptyState } from '@/ui/empty-state';

type Sniffer = Extract<Device, { kind: 'sniffer' }>;

/**
 * Packet Tracer's Sniffer GUI: every frame the sniffer passed between its ports, newest first,
 * with the port it arrived on, its protocol and what it says.
 */
export function SnifferGui({ device }: { device: Sniffer }) {
  const captured = useSnifferCapture(device.id) ?? [];
  if (!device.powered || captured.length === 0) {
    return (
      <EmptyState icon={RadarIcon} title="No frames captured" className="pt-12">
        <p>
          {device.powered
            ? 'Put the sniffer in the middle of a link. It lists each frame that crosses it.'
            : `${device.config.hostname} is off.`}
        </p>
      </EmptyState>
    );
  }
  return (
    <table aria-label="Captured frames" className="w-full table-fixed text-2xs">
      <thead className="sticky top-0 bg-surface-1 text-fg-3">
        <tr className="border-b border-line text-left">
          <th className="w-16 px-3 py-1.5 font-medium">Time</th>
          <th className="w-16 py-1.5 font-medium">Port</th>
          <th className="w-14 py-1.5 font-medium">Type</th>
          <th className="py-1.5 pr-3 font-medium">Info</th>
        </tr>
      </thead>
      <tbody>
        {captured
          .map((entry, index) => ({ entry, index }))
          .reverse()
          .map(({ entry, index }) => {
            const info = describeFrame({ frame: entry.frame, outcome: 'delivered' });
            const protocol = PROTOCOLS[protocolOf(entry.frame)];
            return (
              <tr key={index} className="border-b border-line/60 text-fg-2">
                <td className="px-3 py-1 text-fg-3 tabular-nums">{formatTime(entry.time)}</td>
                <td className="py-1 font-mono">{entry.port}</td>
                <td className="py-1 font-medium" style={{ color: `var(${protocol.token})` }}>
                  {protocol.label}
                </td>
                <td className="truncate py-1 pr-3" title={info}>
                  {info}
                </td>
              </tr>
            );
          })}
      </tbody>
    </table>
  );
}
