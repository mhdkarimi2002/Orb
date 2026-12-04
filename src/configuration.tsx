import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Copy, Plus, Trash2, Unplug } from 'lucide-react';
import { BackendSettings, DnsSettings, ListenerSettings, RouteSettings, ServerSettings } from './service-settings';
import { deviceSchema, linkSchema, makeInterface, type Device, type Link, type PortRef, type Project } from './models/project';

function Field({ label, value, onSave }: { label: string; value: string; onSave: (value: string) => string | undefined }) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState('');
  const fieldId = useId();
  const errorId = `${fieldId}-error`;
  return <div className="field">
    <label htmlFor={fieldId}>{label}</label>
    <input id={fieldId} value={draft} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? errorId : undefined} onChange={event => {
      setDraft(event.target.value);
      setError('');
    }}
      onBlur={() => setError(onSave(draft) ?? '')}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
    {error && <span className="error" id={errorId} role="alert">{error}</span>}
  </div>;
}

function JsonField({ label, value, onSave }: { label: string; value: unknown; onSave: (value: unknown) => string | undefined }) {
  const [text, setText] = useState(JSON.stringify(value, null, 2));
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  return <details>
    <summary>{label}</summary>
    <label className="sr-only" htmlFor={`json-${label}`}>{label}</label>
    <textarea id={`json-${label}`} rows={9} spellCheck={false} value={text}
      onChange={event => { setText(event.target.value); setError(''); setSaved(false); }} />
    <div className="inline">
      <button onClick={() => {
        try {
          const message = onSave(JSON.parse(text));
          setError(message ?? '');
          setSaved(!message);
        } catch { setError('Enter valid JSON.'); }
      }}>Apply {label.toLowerCase()}</button>
      {saved && <span role="status">Saved</span>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </details>;
}

function SettingsSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="settings-section" aria-labelledby={id}>
    <h3 id={id} tabIndex={-1}>{title}</h3>
    {children}
  </section>;
}

const serviceSections = {
  dns: 'Records', nginx: 'Proxy', haproxy: 'Balancing', server: 'Application',
} as const;

export function DeviceSettings({ device, project, commit, remove, duplicate }: {
  device: Device;
  project: Project;
  commit: (device: Device) => void;
  remove: () => void;
  duplicate: () => void;
}) {
  const sectionId = useId();
  const navigation = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const scroller = navigation.current?.closest('.configuration-body');
    if (scroller) scroller.scrollTop = 0;
  }, [device.id]);
  const save = (candidate: unknown) => {
    const result = deviceSchema.safeParse(candidate);
    if (!result.success) {
      const issue = result.error.issues[0];
      return issue.message;
    }
    if (JSON.stringify(device) !== JSON.stringify(result.data)) commit(result.data);
  };
  const setConfig = (key: string, value: unknown) => save({ ...device, config: { ...device.config, [key]: value } });
  const updatePort = (id: string, key: string, value: unknown) => save({
    ...device, interfaces: device.interfaces.map(port => port.id === id ? { ...port, [key]: value } : port),
  });
  const config = device.config;
  const gateway = 'routes' in config ? config.routes.find(route => route.network === '0.0.0.0/0')?.via ?? '' : '';
  const service = device.type in serviceSections ? serviceSections[device.type as keyof typeof serviceSections] : undefined;
  const sections = ['Interfaces', ...(device.type === 'switch' ? [] : ['Network']), ...(service ? [service] : [])];
  const headingId = (section: string) => `${sectionId}-${section.toLowerCase()}`;

  function jumpTo(section: string) {
    const heading = document.getElementById(headingId(section));
    const nav = navigation.current;
    const scroller = nav?.closest('.configuration-body');
    if (!heading || !nav || !scroller) return;
    scroller.scrollTop += heading.getBoundingClientRect().top - nav.getBoundingClientRect().bottom - 12;
    heading.focus({ preventScroll: true });
  }

  return <>
    <nav ref={navigation} className="settings-nav" aria-label="Device settings sections">
      {sections.map(section => <button key={section} type="button" className="small" onClick={() => jumpTo(section)}>{section}</button>)}
    </nav>
    <div className="settings-identity">
      <Field key={`label:${device.label}`} label="Device name" value={device.label} onSave={label => save({ ...device, label })} />
      <small className="field-hint">Press Enter or leave a field to save.</small>
    </div>
    <SettingsSection id={headingId('Interfaces')} title="Interfaces">
      {device.interfaces.map(port => <details className="port-detail" open={device.interfaces.length <= 2} key={port.id}>
        <summary>{port.name} <span>{port.enabled ? port.ipv4 || (device.type === 'switch' ? 'Ethernet' : 'Unassigned') : 'Disabled'}</span></summary>
        {device.type !== 'switch' && <Field key={`ipv4:${port.ipv4}`} label={`${port.name} IPv4 / CIDR`} value={port.ipv4}
          onSave={value => updatePort(port.id, 'ipv4', value.trim())} />}
        <Field key={`mac:${port.mac}`} label={`${port.name} MAC address`} value={port.mac} onSave={value => updatePort(port.id, 'mac', value.trim())} />
        <label className="check"><input type="checkbox" checked={port.enabled} onChange={event => updatePort(port.id, 'enabled', event.target.checked)} /> Interface enabled</label>
      </details>)}
      {device.interfaces.length < 12 && <button className="small" onClick={() => {
        const usedMacs = new Set(project.devices.flatMap(item => item.interfaces.map(port => port.mac)));
        let next = device.interfaces.length;
        let port = makeInterface(next, crypto.randomUUID());
        while (device.interfaces.some(item => item.id === port.id) || usedMacs.has(port.mac)) port = makeInterface(++next, crypto.randomUUID());
        save({ ...device, interfaces: [...device.interfaces, port] });
      }}><Plus size={14} aria-hidden="true" /> Add interface</button>}
    </SettingsSection>
    {device.type !== 'switch' && <SettingsSection id={headingId('Network')} title="Network configuration">
      <Field key={`gateway:${gateway}`} label="Default gateway" value={gateway} onSave={value => {
        const routes = device.config.routes.filter(route => route.network !== '0.0.0.0/0');
        return setConfig('routes', value.trim() ? [...routes, { network: '0.0.0.0/0', via: value.trim() }] : routes);
      }} />
      <RouteSettings routes={device.config.routes.filter(route => route.network !== '0.0.0.0/0')}
        submit={routes => setConfig('routes', [...device.config.routes.filter(route => route.network === '0.0.0.0/0'), ...routes])} />
      <JsonField key={`routes:${JSON.stringify(device.config.routes)}`} label="Static routes JSON" value={device.config.routes} onSave={value => setConfig('routes', value)} />
      {device.type === 'client' && <>
        <Field key={`resolver:${device.config.resolver}`} label="DNS resolver" value={device.config.resolver} onSave={value => setConfig('resolver', value.trim())} />
        <Field key={`trust:${device.config.trust.join(',')}`} label="Trusted issuers (comma separated)" value={device.config.trust.join(', ')}
          onSave={value => setConfig('trust', value.split(',').map(item => item.trim()).filter(Boolean))} />
      </>}
      {device.type === 'router' && <label className="check"><input type="checkbox" checked={device.config.forwarding}
        onChange={event => setConfig('forwarding', event.target.checked)} /> Forward IPv4 packets</label>}
    </SettingsSection>}
    {device.type === 'dns' && <SettingsSection id={headingId('Records')} title="DNS">
      <DnsSettings records={device.config.records} submit={value => setConfig('records', value)} />
      <JsonField key={`dns-records:${JSON.stringify(device.config.records)}`} label="DNS records JSON" value={device.config.records} onSave={value => setConfig('records', value)} />
    </SettingsSection>}
    {device.type === 'nginx' && <SettingsSection id={headingId('Proxy')} title="Reverse proxy">
      <ListenerSettings listeners={device.config.listeners} submit={value => setConfig('listeners', value)} />
      <Field key={`upstream-address:${device.config.upstream.address}`} label="HTTP upstream address" value={device.config.upstream.address}
        onSave={value => setConfig('upstream', { ...device.config.upstream, address: value.trim() })} />
      <Field key={`upstream-port:${device.config.upstream.port}`} label="HTTP upstream port" value={String(device.config.upstream.port)}
        onSave={value => setConfig('upstream', { ...device.config.upstream, port: Number(value) })} />
      <label className="check"><input type="checkbox" checked={device.config.preserveHost}
        onChange={event => setConfig('preserveHost', event.target.checked)} /> Preserve client Host header</label>
      <label className="check"><input type="checkbox" checked={device.config.reuseUpstream}
        onChange={event => setConfig('reuseUpstream', event.target.checked)} /> Reuse upstream connections</label>
    </SettingsSection>}
    {device.type === 'haproxy' && <SettingsSection id={headingId('Balancing')} title="Load balancing">
      <ListenerSettings listeners={device.config.listeners} submit={value => setConfig('listeners', value)} />
      <BackendSettings backends={device.config.backends} submit={value => setConfig('backends', value)} />
      <Field key={`retries:${device.config.retries}`} label="Backend connection retries" value={String(device.config.retries)}
        onSave={value => setConfig('retries', value.trim() ? Number(value) : NaN)} />
      <label className="check"><input type="checkbox" checked={device.config.redispatch}
        onChange={event => setConfig('redispatch', event.target.checked)} /> Try a different backend on the final retry</label>
    </SettingsSection>}
    {device.type === 'server' && <SettingsSection id={headingId('Application')} title="Application">
      <ServerSettings config={device.config} submit={setConfig} />
      <button className="small" disabled={device.config.endpoints.some(item => item.path === '/' && item.method === 'GET')} onClick={() => setConfig('endpoints', [
        ...device.config.endpoints, { path: '/', method: 'GET', status: 200, type: 'page', body: JSON.stringify({ title: 'Hello from Request Lab', text: 'This page came from your simulated web server.' }) },
      ])}><Plus size={14} aria-hidden="true" /> Add a home page</button>
      <details>
        <summary>Advanced service configuration</summary>
        <JsonField key={`listeners:${JSON.stringify(device.config.listeners)}`} label="Listeners JSON" value={device.config.listeners} onSave={value => setConfig('listeners', value)} />
        <JsonField key={`endpoints:${JSON.stringify(device.config.endpoints)}`} label="Endpoints JSON" value={device.config.endpoints} onSave={value => setConfig('endpoints', value)} />
      </details>
      <JsonField key={`credentials:${JSON.stringify(device.config.credentials)}`} label="Demo credentials" value={device.config.credentials} onSave={value => setConfig('credentials', value)} />
    </SettingsSection>}
    <div className="settings-actions"><button onClick={duplicate}><Copy size={14} aria-hidden="true" /> Duplicate</button>
      <button className="danger" onClick={remove}><Trash2 size={14} aria-hidden="true" /> Remove device</button></div>
  </>;
}

export function LinkSettings({ link, project, save, remove }: { link: Link; project: Project; save: (link: Link) => void; remove: () => void }) {
  const endpoint = (ref: PortRef) => {
    const device = project.devices.find(item => item.id === ref.deviceId);
    return `${device?.label} / ${device?.interfaces.find(item => item.id === ref.interfaceId)?.name}`;
  };
  return <div className="settings-section">
    <div className="link-endpoints"><span>{endpoint(link.a)}</span><span aria-hidden="true">↕</span><span>{endpoint(link.b)}</span></div>
    <Field key={link.latencyMs} label="Propagation delay (ms)" value={String(link.latencyMs)} onSave={value => {
      const parsed = linkSchema.safeParse({ ...link, latencyMs: value.trim() ? Number(value) : NaN });
      if (!parsed.success) return 'Enter a number from 0 to 1000.';
      if (parsed.data.latencyMs !== link.latencyMs) save(parsed.data);
    }} />
    <label className="check"><input type="checkbox" checked={link.enabled} onChange={event => save({ ...link, enabled: event.target.checked })} /> Link enabled</label>
    <div className="settings-actions"><button className="danger" onClick={remove}><Unplug size={14} aria-hidden="true" /> Disconnect</button></div>
  </div>;
}
