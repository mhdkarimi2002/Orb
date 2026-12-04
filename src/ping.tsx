import { useState } from 'react';
import { Activity } from 'lucide-react';
import { LinuxCommand } from './linux-command';
import { linuxPingCommand } from './models/linux-commands';
import { pingLimits } from './models/ping';
import type { Outcome, PingAction } from './engine/lab';
import type { Device } from './models/project';

const labels = {
  reply: 'Echo reply',
  timeout: 'Timed out',
  unreachable: 'Destination unreachable',
  'ttl-expired': 'TTL expired',
};

export function Ping({ clients, clientId, setClient, outcome, disabled, start, inspect }: {
  clients: Device[];
  clientId: string;
  setClient: (id: string) => void;
  outcome?: Outcome;
  disabled: boolean;
  start: (action: PingAction) => void;
  inspect: (id: number) => void;
}) {
  const [target, setTarget] = useState(outcome?.url ?? '');
  const [count, setCount] = useState('4');
  const [timeout, setTimeoutMs] = useState('1000');
  const [ttl, setTtl] = useState('64');
  const settings = { count: Number(count), timeoutMs: Number(timeout), ttl: Number(ttl) };
  const command = linuxPingCommand(target, settings);
  const report = outcome?.ping;
  const replies = report?.probes.filter(probe => probe.status === 'reply').length ?? 0;
  return <section className="client-panel" aria-label="Ping tool">
    <form className="traffic-form" onSubmit={event => {
      event.preventDefault();
      start({ mode: 'ping', clientId, target, ...settings });
    }}>
      <label className="field">Source client
        <select value={clientId} onChange={event => setClient(event.target.value)} disabled={disabled || !clients.length}>
          {!clients.length && <option value="">No clients</option>}
          {clients.map(client => <option key={client.id} value={client.id}>{client.label}</option>)}
        </select>
      </label>
      <label className="field traffic-target">Ping target
        <input name="target" placeholder="IPv4 address or hostname" value={target} onChange={event => setTarget(event.target.value)} required maxLength={253} />
      </label>
      <label className="field">Probe count<input name="count" type="number" value={count} onChange={event => setCount(event.target.value)} min={1} max={pingLimits.count} required /></label>
      <label className="field">Timeout (ms)<input name="timeout" type="number" value={timeout} onChange={event => setTimeoutMs(event.target.value)} min={1} max={pingLimits.timeoutMs} required /></label>
      <label className="field">Initial TTL<input name="ttl" type="number" value={ttl} onChange={event => setTtl(event.target.value)} min={1} max={pingLimits.ttl} required /></label>
      <button className="primary" type="submit" disabled={disabled || !clientId}><Activity size={16} /> Send ping</button>
    </form>
    {command && <LinuxCommand key={command} command={command} />}
    {outcome?.error && <div className="preview error" role="alert">{outcome.error}</div>}
    {report && <div className="waterfall">
      <h3>Ping results</h3>
      <p role="status">{report.target === report.address ? report.address : `${report.target} (${report.address})`}
        {' · '}{replies} of {report.probes.length} {report.probes.length === 1 ? 'probe' : 'probes'} answered</p>
      <table>
        <thead><tr><th>Probe</th><th>Result</th><th>Source or diagnostic</th><th>Round trip (ms)</th></tr></thead>
        <tbody>
          {report.probes.map(probe => <tr key={probe.requestId}>
            <td><button className="text-button mono" onClick={() => inspect(probe.requestId)}>Probe {probe.sequence}</button></td>
            <td>{labels[probe.status]}</td>
            {probe.status === 'reply' ? <><td>{probe.from}</td><td>{Number(probe.rttMs.toFixed(3))}</td></> :
              <><td>{probe.reason}</td><td>—</td></>}
          </tr>)}
        </tbody>
      </table>
    </div>}
  </section>;
}
