import { useState } from 'react';
import { Clock, Search } from 'lucide-react';
import { LinuxCommand } from './linux-command';
import { linuxDnsCommand } from './models/linux-commands';
import type { DnsType } from './models/dns';
import type { DnsAction, Outcome, WaitAction } from './engine/lab';
import type { Device } from './models/project';

export function DnsLookup({ clients, clientId, setClient, outcome, disabled, start, inspect }: {
  clients: Device[];
  clientId: string;
  setClient: (id: string) => void;
  outcome?: Outcome;
  disabled: boolean;
  start: (action: DnsAction | WaitAction) => void;
  inspect: (id: number) => void;
}) {
  const result = outcome?.dns;
  const [name, setName] = useState(outcome?.url ?? '');
  const [type, setType] = useState<DnsType>(result?.type ?? 'A');
  const client = clients.find(device => device.id === clientId);
  const resolver = client?.type === 'client' ? client.config.resolver : '';
  const command = linuxDnsCommand(resolver, name, type);
  return <section className="client-panel" aria-label="DNS lookup tool">
    <div className="dns-controls">
      <form className="traffic-form" onSubmit={event => {
        event.preventDefault();
        start({ mode: 'dns', clientId, name, type });
      }}>
        <label className="field">Source client
          <select value={clientId} onChange={event => setClient(event.target.value)} disabled={disabled || !clients.length}>
            {!clients.length && <option value="">No clients</option>}
            {clients.map(client => <option key={client.id} value={client.id}>{client.label}</option>)}
          </select>
        </label>
        <label className="field traffic-target">DNS hostname
          <input name="name" placeholder="www.station.lab" value={name} onChange={event => setName(event.target.value)} required maxLength={254} />
        </label>
        <label className="field">Query type
          <select name="type" value={type} onChange={event => setType(event.target.value === 'CNAME' ? 'CNAME' : 'A')}><option>A</option><option>CNAME</option></select>
        </label>
        <button className="primary" type="submit" disabled={disabled || !clientId}><Search size={16} /> Look up</button>
      </form>
      <form className="traffic-form dns-wait" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        start({ mode: 'wait', clientId, durationMs: Number(data.get('seconds')) * 1000 });
      }}>
        <label className="field">Simulated seconds
          <input name="seconds" type="number" defaultValue={5} min={1} max={86400} required />
        </label>
        <button type="submit" disabled={disabled || !clientId}><Clock size={16} /> Advance time</button>
      </form>
    </div>
    {command && <LinuxCommand key={command} command={command} />}
    {outcome?.error && <div className="preview error" role="alert">{outcome.error}</div>}
    {result && <div className="waterfall">
      <h3>DNS result</h3>
      <div className="inline">
        <p role="status">{result.type} {result.name} · {result.answer.code} · {result.source === 'cache' ? 'Client cache' : 'Resolver response'}</p>
        <button className="small" onClick={() => inspect(result.requestId)}>Inspect lookup</button>
      </div>
      {result.answer.diagnostic && <p className="error">{result.answer.diagnostic}</p>}
      {result.expiresMs !== undefined && <p className="muted">Cache expiry at {result.expiresMs.toFixed(1)} ms simulated</p>}
      {result.answer.records.length ? <table>
        <thead><tr><th>Hostname</th><th>Type</th><th>Value</th><th>Record TTL (s)</th></tr></thead>
        <tbody>
          {result.answer.records.map((record, index) => <tr key={index}>
            <td>{record.name}</td><td>{record.type}</td><td>{record.value}</td><td>{record.ttl}</td>
          </tr>)}
        </tbody>
      </table> : result.answer.code === 'NOERROR' && <p>No {result.type} records for {result.name}.</p>}
    </div>}
  </section>;
}
