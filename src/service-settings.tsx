import { useState, type FormEvent, type ReactNode } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { recordValue, type DnsRecord, type DnsType } from './models/dns';
import { imageAssets, isImageAsset } from './models/images';
import { methods, pageSchema, type Backend, type Device, type Endpoint, type Listener, type Page } from './models/project';

type ItemResult = { item: unknown } | { error: string };

function Editor<T>({ items, create, label, describe, fields, readItem, submit }: {
  items: T[];
  create: () => T;
  label: string;
  describe: (item: T) => string;
  fields: (item: T) => ReactNode;
  readItem: (data: FormData) => ItemResult;
  submit: (items: unknown[]) => string | undefined;
}) {
  const [selected, setSelected] = useState<number | 'new'>();
  const [error, setError] = useState('');
  function choose(index?: number | 'new') {
    setSelected(index);
    setError('');
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = readItem(new FormData(event.currentTarget));
    if ('error' in result) {
      setError(result.error);
      return;
    }
    const next = [...items] as unknown[];
    if (typeof selected === 'number') next[selected] = result.item;
    else next.push(result.item);
    const message = submit(next);
    if (message) setError(message);
    else choose();
  }
  if (selected !== undefined) {
    return <form className="service-form" key={selected} onSubmit={save}>
      <h4>{selected === 'new' ? `Add ${label}` : `Edit ${label}`}</h4>
      {fields(selected === 'new' ? create() : items[selected])}
      <div className="inline">
        <button className="primary" type="submit">Save {label}</button>
        <button type="button" onClick={() => choose()}>Cancel</button>
        {typeof selected === 'number' && <button className="danger" type="button" onClick={() => {
          const message = submit(items.filter((_, index) => index !== selected));
          if (message) setError(message);
          else choose();
        }}>Remove {label}</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </form>;
  }
  return <div className="service-list">
    {items.map((entry, index) => <button className="service-item" key={index} type="button" onClick={() => choose(index)}
      aria-label={`Edit ${label} ${describe(entry)}`}><span>{describe(entry)}</span><Pencil size={14} aria-hidden="true" /></button>)}
    <button className="small service-add" type="button" onClick={() => choose('new')}><Plus size={14} aria-hidden="true" /> Add {label}</button>
  </div>;
}

function read(data: FormData, key: string) { return String(data.get(key) ?? ''); }
function optional(data: FormData, key: string) { return read(data, key).trim() || undefined; }
function csv(value: string) { return value.split(',').map(part => part.trim()).filter(Boolean); }

function Text({ label, name, value = '', required, placeholder, maxLength }: {
  label: string; name: string; value?: string; required?: boolean; placeholder?: string; maxLength?: number;
}) {
  return <label className="field">{label}
    <input name={name} defaultValue={value} required={required} placeholder={placeholder} maxLength={maxLength} />
  </label>;
}

function NumberInput({ label, name, value, min, max, step = 1 }: {
  label: string; name: string; value?: number; min: number; max: number; step?: number | 'any';
}) {
  return <label className="field">{label}<input type="number" name={name} defaultValue={value} min={min} max={max} step={step} required /></label>;
}

function Options({ label, name, value, options }: { label: string; name: string; value: string; options: ReadonlyArray<readonly [string, string]> }) {
  return <label className="field">{label}<select name={name} defaultValue={value}>
    {options.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
  </select></label>;
}

function DnsFields({ item }: { item: DnsRecord }) {
  const [type, setType] = useState<DnsType>(item.type ?? 'A');
  return <>
    <Text name="hostname" label="Record hostname" value={item.name} placeholder="station.lab" required maxLength={254} />
    <label className="field">Record type<select name="record-type" value={type} onChange={event => setType(event.target.value as DnsType)}>
      <option value="A">A (IPv4 address)</option>
      <option value="CNAME">CNAME (alias)</option>
    </select></label>
    <fieldset className="field-group" hidden={type !== 'A'} disabled={type !== 'A'}>
      <Text name="address" label="Record IPv4 address" value={item.type === 'CNAME' ? '' : item.address}
        placeholder="10.0.1.20" required maxLength={15} />
    </fieldset>
    <fieldset className="field-group" hidden={type !== 'CNAME'} disabled={type !== 'CNAME'}>
      <Text name="target" label="Canonical hostname" value={item.type === 'CNAME' ? item.target : ''}
        placeholder="station.lab" required maxLength={254} />
    </fieldset>
    <NumberInput name="ttl" label="TTL (seconds)" value={item.ttl} min={0} max={86400} />
  </>;
}

function ListenerFields({ item }: { item: Listener }) {
  const [tls, setTls] = useState(Boolean(item.tls));
  const [port, setPort] = useState(String(item.port));
  return <>
    <label className="field">Listener protocol<select name="protocol" value={tls ? 'https' : 'http'} onChange={event => {
      const secure = event.target.value === 'https';
      if (port === (tls ? '443' : '80')) setPort(secure ? '443' : '80');
      setTls(secure);
    }}><option value="http">HTTP</option><option value="https">HTTPS</option></select></label>
    <label className="field">Listener port<input name="port" type="number" min={1} max={65535} value={port} required
      onChange={event => setPort(event.target.value)} /></label>
    <Text name="binding" label="Bind IPv4 address" value={item.address} placeholder="Any interface" maxLength={15} />
    <fieldset className="field-group" hidden={!tls} disabled={!tls}>
      <Text name="issuer" label="Certificate issuer" value={item.tls?.issuer} required maxLength={512} />
      <Text name="names" label="Certificate names (comma separated)" value={item.tls?.names.join(', ')} required placeholder="station.lab" />
    </fieldset>
  </>;
}

const resourceKinds = [['data', 'API data'], ['css', 'Stylesheet'], ['image', 'Image'], ['script', 'Script']] as const;
const types = [['page', 'Page'], ['json', 'JSON API'], ['text', 'Plain text'], ['css', 'Stylesheet'], ['image', 'Image'], ['script', 'Script']] as const;
const emptyPage: Page = { title: '', text: '', resources: [], links: [] };

function existingPage(body: string) {
  try {
    const result = pageSchema.safeParse(JSON.parse(body));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

function PageFields({ page }: { page: Page }) {
  const [resources, setResources] = useState(page.resources.map((item, id) => ({ id, ...item })));
  const [links, setLinks] = useState(page.links.map((item, id) => ({ id, ...item })));
  const [form, setForm] = useState(Boolean(page.form));
  const [fetchAction, setFetchAction] = useState(Boolean(page.fetch));
  return <>
    <Text label="Page title" name="title" value={page.title} maxLength={512} required />
    <label className="field">Page text<textarea name="text" defaultValue={page.text} rows={3} maxLength={4096} /></label>
    <fieldset><legend>Resources</legend>
      {resources.map((resource, index) => <div className="service-row" key={resource.id}>
        <Options label={`Resource ${index + 1} type`} name="resource-type" value={resource.kind} options={resourceKinds} />
        <Text label={`Resource ${index + 1} URL`} name="resource-url" value={resource.url} required placeholder="/api/readings" maxLength={512} />
        <button type="button" className="small" onClick={() => setResources(items => items.filter(item => item.id !== resource.id))}>Remove resource {index + 1}</button>
      </div>)}
      <button type="button" className="small" disabled={resources.length >= 12}
        onClick={() => setResources(items => [...items, { id: (items.at(-1)?.id ?? -1) + 1, kind: 'data', url: '' }])}>Add resource</button>
    </fieldset>
    <fieldset><legend>Links</legend>
      {links.map((link, index) => <div className="service-row" key={link.id}>
        <Text label={`Link ${index + 1} label`} name="link-label" value={link.label} required maxLength={512} />
        <Text label={`Link ${index + 1} URL`} name="link-url" value={link.url} required maxLength={512} />
        <button type="button" className="small" onClick={() => setLinks(items => items.filter(item => item.id !== link.id))}>Remove link {index + 1}</button>
      </div>)}
      <button type="button" className="small" disabled={links.length >= 12}
        onClick={() => setLinks(items => [...items, { id: (items.at(-1)?.id ?? -1) + 1, label: '', url: '' }])}>Add page link</button>
    </fieldset>
    <label className="check"><input name="has-form" type="checkbox" checked={form} onChange={event => setForm(event.target.checked)} /> Include a demo form</label>
    <fieldset className="field-group" hidden={!form} disabled={!form}>
      <Text label="Submit button label" name="form-label" value={page.form?.label ?? 'Submit'} required maxLength={512} />
      <Text label="Form action" name="form-action" value={page.form?.action} required placeholder="/notes" maxLength={512} />
      <Text label="Form field name" name="form-field" value={page.form?.field} required maxLength={512} />
      <Options label="Form method" name="form-method" value={page.form?.method ?? 'POST'} options={[['GET', 'GET'], ['POST', 'POST']]} />
    </fieldset>
    <label className="check"><input name="has-fetch" type="checkbox" checked={fetchAction}
      onChange={event => setFetchAction(event.target.checked)} /> Include an API fetch button</label>
    <fieldset className="field-group" hidden={!fetchAction} disabled={!fetchAction}>
      <Text label="Fetch button label" name="fetch-label" value={page.fetch?.label ?? 'Load data'} required maxLength={512} />
      <Text label="Fetch URL" name="fetch-url" value={page.fetch?.url} required placeholder="/api/readings" maxLength={512} />
    </fieldset>
  </>;
}

function EndpointFields({ item }: { item: Endpoint }) {
  const [type, setType] = useState(item.type);
  const page = item.type === 'page' ? existingPage(item.body) : undefined;
  const image = item.type === 'image' ? item.body.trim() : 'weather-station';
  const imageOptions: [string, string][] = Object.entries(imageAssets).map(([id, asset]) => [id, asset.label]);
  if (!isImageAsset(image)) imageOptions.unshift([image, 'Unavailable asset']);
  return <>
    <Options label="Endpoint method" name="method" value={item.method} options={methods.map(method => [method, method])} />
    <Text label="Endpoint path" name="path" value={item.path} required placeholder="/api/readings" maxLength={512} />
    <label className="field">Response type<select name="type" value={type} onChange={event => setType(event.target.value as Endpoint['type'])}>
      {types.map(([key, name]) => <option value={key} key={key}>{name}</option>)}
    </select></label>
    <NumberInput label="Response status" name="status" value={item.status} min={200} max={599} />
    <fieldset className="field-group" hidden={type !== 'page'} disabled={type !== 'page'}>
      {item.type === 'page' && item.body && !page &&
        <p className="muted">The saved body is invalid page JSON. Enter a replacement here or edit the original in advanced service configuration.</p>}
      <PageFields page={page ?? emptyPage} />
    </fieldset>
    <fieldset className="field-group" hidden={type !== 'image'} disabled={type !== 'image'}>
      <Options label="Raster image" name="image" value={image} options={imageOptions} />
    </fieldset>
    <fieldset className="field-group" hidden={type === 'page' || type === 'image'} disabled={type === 'page' || type === 'image'}>
      <label className="field">Response body<textarea name="body" rows={5} maxLength={8192}
        defaultValue={item.type === 'page' ? '' : item.body} /></label>
    </fieldset>
    <details>
      <summary>Response options</summary>
      <Text label="Virtual host" name="host" value={item.host} placeholder="Any hostname" maxLength={253} />
      <Text label="Redirect location" name="location" value={item.location} maxLength={512} />
      <label className="check"><input name="close-connection" type="checkbox" defaultChecked={item.closeConnection} /> Close connection after response</label>
      <NumberInput label="Processing delay (ms)" name="delay" value={item.delayMs ?? 0} min={0} max={1000} step="any" />
      <Options label="Endpoint authentication" name="scheme" value={item.access?.scheme ?? ''}
        options={[['', 'Public'], ['Basic', 'Basic'], ['Bearer', 'Bearer'], ['API key', 'API key']]} />
      <Text label="Allowed roles (comma separated)" name="roles" value={item.access?.roles.join(', ')} />
    </details>
  </>;
}

function readPage(data: FormData): { item: string } | { error: string } {
  const resourceTypes = data.getAll('resource-type');
  const linkLabels = data.getAll('link-label');
  const page = pageSchema.safeParse({
    title: read(data, 'title').trim(),
    text: read(data, 'text'),
    resources: data.getAll('resource-url').map((url, index) => ({ url: String(url).trim(), kind: resourceTypes[index] })),
    links: data.getAll('link-url').map((url, index) => ({ url: String(url).trim(), label: linkLabels[index] })),
    form: data.has('has-form') ? {
      label: read(data, 'form-label'), action: read(data, 'form-action').trim(), field: read(data, 'form-field').trim(), method: read(data, 'form-method'),
    } : undefined,
    fetch: data.has('has-fetch') ? { label: read(data, 'fetch-label').trim(), url: read(data, 'fetch-url').trim() } : undefined,
  });
  return page.success ? { item: JSON.stringify(page.data) } : { error: `Page ${page.error.issues[0].path.join('.')} · ${page.error.issues[0].message}` };
}

type Route = Extract<Device, { type: 'router' }>['config']['routes'][number];

export function RouteSettings({ routes, submit }: { routes: Route[]; submit: (routes: unknown[]) => string | undefined }) {
  return <details>
    <summary>Static routes ({routes.length})</summary>
    <Editor<Route> key={JSON.stringify(routes)} items={routes} create={() => ({ network: '', via: '' })}
      label="route" describe={item => `${item.network} via ${item.via}`} submit={submit}
      fields={item => <>
        <Text label="Destination network" name="network" value={item.network} placeholder="10.0.2.0/24" required />
        <Text label="Next hop IPv4 address" name="via" value={item.via} placeholder="10.0.1.1" required />
      </>}
      readItem={data => {
        const network = read(data, 'network').trim();
        return network === '0.0.0.0/0' ? { error: 'Use the Default gateway field for the default route.' }
          : { item: { network, via: read(data, 'via').trim() } };
      }} />
  </details>;
}

export function DnsSettings({ records, submit }: { records: DnsRecord[]; submit: (records: unknown) => string | undefined }) {
  return <details>
    <summary>DNS records ({records.length})</summary>
    <Editor<DnsRecord> key={JSON.stringify(records)} items={records} create={() => ({ name: '', address: '', ttl: 60 })}
      label="record" describe={item => `${item.name} → ${recordValue(item)}`} submit={submit}
      fields={item => <DnsFields item={item} />} readItem={data => {
        const name = read(data, 'hostname').trim();
        const ttl = Number(read(data, 'ttl'));
        return { item: read(data, 'record-type') === 'CNAME'
          ? { name, ttl, type: 'CNAME', target: read(data, 'target').trim() }
          : { name, ttl, address: read(data, 'address').trim() } };
      }} />
  </details>;
}

export function ListenerSettings({ listeners, submit }: { listeners: Listener[]; submit: (value: unknown) => string | undefined }) {
  return <details>
    <summary>Listeners ({listeners.length})</summary>
    <Editor<Listener> key={JSON.stringify(listeners)} items={listeners} create={() => ({ port: 80 })} label="listener"
      describe={item => `${item.tls ? 'HTTPS' : 'HTTP'} ${item.address ?? '*'}:${item.port}`} submit={submit}
      fields={item => <ListenerFields item={item} />} readItem={data => ({ item: {
        port: Number(read(data, 'port')), address: optional(data, 'binding'),
        tls: read(data, 'protocol') === 'https' ? { issuer: read(data, 'issuer').trim(), names: csv(read(data, 'names')) } : undefined,
      } })} />
  </details>;
}

export function BackendSettings({ backends, submit }: { backends: Backend[]; submit: (value: unknown) => string | undefined }) {
  return <details open>
    <summary>HTTP backends ({backends.length})</summary>
    <p className="muted">Higher weights get more requests. Weight 0 pauses traffic to a backend.</p>
    <Editor<Backend> key={JSON.stringify(backends)} items={backends} create={() => ({ address: '', port: 80 })} label="backend"
      describe={item => `${item.address}:${item.port}${(item.weight ?? 1) === 1 ? '' : ` · weight ${item.weight}`}`} submit={submit}
      fields={item => <>
        <Text label="Backend IPv4 address" name="address" value={item.address} required />
        <NumberInput label="Backend port" name="port" value={item.port} min={1} max={65535} />
        <NumberInput label="Backend weight" name="weight" value={item.weight ?? 1} min={0} max={256} />
      </>}
      readItem={data => ({ item: { address: read(data, 'address').trim(), port: Number(read(data, 'port')), weight: Number(read(data, 'weight')) } })} />
  </details>;
}

export function ServerSettings({ config, submit }: {
  config: Extract<Device, { type: 'server' }>['config'];
  submit: (key: 'listeners' | 'endpoints', value: unknown) => string | undefined;
}) {
  return <>
    <ListenerSettings listeners={config.listeners} submit={items => submit('listeners', items)} />
    <details>
      <summary>Endpoints ({config.endpoints.length})</summary>
      <Editor<Endpoint> key={JSON.stringify(config.endpoints)} items={config.endpoints} create={() => ({ method: 'GET', path: '/', status: 200, type: 'page', body: '' })}
        label="endpoint" describe={item => `${item.method} ${item.path}${item.host ? ` · ${item.host}` : ''}`} submit={items => submit('endpoints', items)}
        fields={item => <EndpointFields item={item} />} readItem={data => {
          const type = read(data, 'type');
          const body = type === 'page' ? readPage(data) : { item: read(data, type === 'image' ? 'image' : 'body') };
          if ('error' in body) return body;
          const scheme = optional(data, 'scheme');
          return { item: {
            method: read(data, 'method'), path: read(data, 'path').trim(), status: Number(read(data, 'status')), type, body: body.item,
            host: optional(data, 'host'), location: optional(data, 'location'), delayMs: Number(read(data, 'delay')) || undefined, closeConnection: data.has('close-connection') || undefined,
            access: scheme ? { scheme, roles: csv(read(data, 'roles')) } : undefined,
          } };
        }} />
    </details>
  </>;
}
