import { useState } from 'react';
import { ArrowLeft, ArrowRight, Globe2, RefreshCw, Send } from 'lucide-react';
import type { HttpAction, Outcome } from './engine/lab';
import { methods, type Device, type Method } from './models/project';
import { imageAssets, type ImageAssetId } from './models/images';
import stationImage from './assets/weather-station.png?inline';
import instrumentImage from './assets/instrument-display.png?inline';

const imageSources: Record<ImageAssetId, string> = {
  'weather-station': stationImage,
  'instrument-display': instrumentImage,
};

function requestLabel(url: string) {
  try { const target = new URL(url); return target.pathname + target.search; }
  catch { return url; }
}

function resolveTarget(target: string, base?: string) {
  try { return new URL(target, base).href; }
  catch { return target; }
}

type Navigation = { url: string; outcome: Outcome };
export type BrowserHistory = { index: number; entries: Navigation[] };

export function VirtualClient({ clients, clientId, setClient, tab, disabled, url, setUrl, reuseConnection, setReuseConnection, outcome, history, travel, start, filter }: {
  clients: Device[];
  clientId: string;
  setClient: (id: string) => void;
  tab: 'browser' | 'request';
  disabled: boolean;
  url: string;
  setUrl: (url: string) => void;
  reuseConnection: boolean;
  setReuseConnection: (reuse: boolean) => void;
  outcome?: Outcome;
  history?: BrowserHistory;
  travel: (step: number) => void;
  start: (action: HttpAction, historyMode: 'push' | 'replace') => void;
  filter: (requestId: number) => void;
}) {
  const [method, setMethod] = useState<Method>('GET');
  const [body, setBody] = useState('');
  const [credential, setCredential] = useState('');
  const [browserCredential, setBrowserCredential] = useState('');
  const [host, setHost] = useState('');
  const [formValue, setFormValue] = useState('');
  const preview = tab === 'browser' ? history?.entries[history.index]?.outcome : outcome;
  const isBrowser = tab === 'browser';
  const failedResources = preview?.resources.filter(resource => resource.error).length ?? 0;
  const unavailable = disabled || !clientId;
  const action = { clientId, mode: tab, url, reuseConnection, ...(isBrowser ? {} : { method, body, credential, host }) };
  const pageData = preview?.actionData
    ? [...preview.data.filter(item => item.url !== preview.actionData?.url), preview.actionData] : preview?.data;
  function navigate(target: string, method: Method = 'GET', body = '') {
    start({ clientId, mode: 'browser', url: resolveTarget(target, preview?.url), method, body, reuseConnection,
      formEncoded: method === 'POST' }, 'push');
  }
  return <section className="client-panel" aria-label={isBrowser ? 'Virtual browser' : 'Request builder'}>
    <form className="url-bar" onSubmit={event => {
      event.preventDefault();
      start(isBrowser ? { ...action, credential: browserCredential } : action, 'push');
      if (isBrowser) setBrowserCredential('');
    }}>
      <label className="sr-only" htmlFor="client-select">Source client</label>
      <select id="client-select" value={clientId} onChange={event => setClient(event.target.value)} disabled={disabled || !clients.length}>
        {!clients.length && <option value="">No clients</option>}
        {clients.map(client => <option key={client.id} value={client.id}>{client.label}</option>)}
      </select>
      {isBrowser && <div className="history-buttons">
        <button type="button" className="icon-btn" title="Back" aria-label="Back" disabled={unavailable || !history || history.index === 0} onClick={() => travel(-1)}><ArrowLeft size={16} /></button>
        <button type="button" className="icon-btn" title="Forward" aria-label="Forward" disabled={unavailable || !history || history.index >= history.entries.length - 1} onClick={() => travel(1)}><ArrowRight size={16} /></button>
        <button type="button" className="icon-btn" title="Reload" aria-label="Reload" disabled={unavailable || !preview?.url} onClick={() => { if (preview) start({ ...action, url: preview.url }, 'replace'); }}><RefreshCw size={15} /></button>
      </div>}
      {!isBrowser && <select aria-label="HTTP method" value={method} onChange={event => setMethod(event.target.value as Method)}>{methods.map(value => <option key={value}>{value}</option>)}</select>}
      <label className="sr-only" htmlFor="virtual-url">Simulated URL</label>
      <input id="virtual-url" placeholder={isBrowser ? "Hostname or HTTP(S) URL" : "http://10.0.0.20/"} value={url} onChange={event => setUrl(event.target.value)} maxLength={2048} required />
      <label className="check reuse-connection"><input type="checkbox" checked={reuseConnection} disabled={disabled}
        onChange={event => setReuseConnection(event.target.checked)} /> Reuse connection</label>
      <button className="primary" type="submit" disabled={unavailable}><Send size={15} />{isBrowser ? 'Go' : 'Send'}</button>
    </form>
    {isBrowser && <details className="browser-options">
      <summary>Browser request options</summary>
      <label className="field">Demo credential for next navigation
        <input value={browserCredential} onChange={event => setBrowserCredential(event.target.value)} autoComplete="off" maxLength={512} />
      </label>
    </details>}
    {!isBrowser && <div className="request-options">
      <label className="field">Host override<input value={host} onChange={event => setHost(event.target.value)} placeholder="From URL" maxLength={253} /></label>
      <label className="field">Demo credential<input value={credential} onChange={event => setCredential(event.target.value)} maxLength={512} /></label>
      <label className="field">Request body<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={8192} rows={2} /></label>
    </div>}
    {!preview && <div className="empty small-empty"><Globe2 size={26} /><p>{clients.length ? (isBrowser ? 'Enter a hostname or URL. Bare hostnames use HTTPS.' : 'Send a request to inspect its response.') : 'Add a client in the topology to start.'}</p></div>}
    {preview?.error && <div className="preview error" role="alert"><strong>Request failed</strong><p>{preview.error}</p></div>}
    {preview?.page && <div className="preview">
      <span className="url-label">{preview.url}</span>
      {failedResources > 0 && <p className="preview-status" role="status">Partial page load · {failedResources} {failedResources === 1 ? 'resource failed' : 'resources failed'}</p>}
      <div className="preview-document" style={preview.styles.body}>
        <h2 style={preview.styles.h1}>{preview.page.title}</h2>
        <p style={preview.styles.p}>{preview.page.text}</p>
        {preview.images.length > 0 && <div className="preview-images">
          {preview.images.map(({ requestId, asset }) =>
            <img key={requestId} src={imageSources[asset]} alt={imageAssets[asset].alt} width={160} height={96} style={preview.styles.img} />)}
        </div>}
        <div className="inline">{preview.page.links.map((link, index) => <button key={index} disabled={unavailable} onClick={() => navigate(link.url)}>{link.label}</button>)}</div>
        {preview.page.form && <form className="virtual-form" onSubmit={event => {
          event.preventDefault();
          const form = preview.page?.form;
          if (!form) return;
          const params = new URLSearchParams([[form.field, formValue]]);
          if (form.method === 'POST') navigate(form.action, 'POST', params.toString());
          else {
            try {
              const target = new URL(form.action, preview.url);
              target.search = params.toString();
              navigate(target.href);
            } catch { navigate(form.action); }
          }
          setFormValue('');
        }}>
          <label className="field">{preview.page.form.field}<input maxLength={256} value={formValue} onChange={event => setFormValue(event.target.value)} required /></label>
          <button disabled={unavailable}>{preview.page.form.label}</button>
        </form>}
        {preview.page.fetch && <button type="button" disabled={unavailable} onClick={() => {
          const fetch = preview.page?.fetch;
          if (!fetch) return;
          start({ clientId, mode: 'browser-data', url: resolveTarget(fetch.url, preview.url), reuseConnection }, 'push');
        }}>{preview.page.fetch.label}</button>}
        {preview.actionError && <p className="error" role="alert">{preview.actionError}</p>}
        {pageData?.map((resource, index) => <details className="response-data" open key={index}><summary>Data from {requestLabel(resource.url)}</summary><pre>{JSON.stringify(resource.value, null, 2)}</pre></details>)}
      </div>
    </div>}
    {preview?.response && !preview.page && !preview.error && <div className="preview">
      <strong>HTTP {preview.status}</strong><pre>{JSON.stringify(preview.response.headers, null, 2)}</pre><pre>{preview.response.body}</pre>
    </div>}
    {Boolean(preview?.resources.length) && <div className="waterfall">
      <h3>{isBrowser ? 'Resource waterfall' : 'Request timing'}</h3>
      <table><thead><tr><th>Resource</th><th>Method</th><th>Type</th><th>Status</th><th>Connection</th><th>Timing</th></tr></thead>
      <tbody>{preview?.resources.map(resource => {
        const first = preview.resources[0].start;
        const duration = Math.max(1, preview.resources.at(-1)!.end - first);
        return <tr key={resource.requestId}>
          <td><button className="text-button mono" title={resource.url} onClick={() => filter(resource.requestId)}>{requestLabel(resource.url)}</button></td>
          <td>{resource.method}</td><td>{resource.kind}</td><td>
            {resource.error ? <span className="error">{resource.status !== '—' && resource.error !== `HTTP ${resource.status}`
              ? `HTTP ${resource.status} · ${resource.error}` : resource.error}</span> : resource.status}
          </td>
          <td>{resource.connection ? `#${resource.connection.id} · ${resource.connection.reused ? 'Reused' : 'New'}` : '—'}</td>
          <td><div className="waterfall-track"><span style={{ left: `${100 * (resource.start - first) / duration}%`,
            width: `${100 * (resource.end - resource.start) / duration}%` }} /></div><small>{(resource.end - resource.start).toFixed(1)} ms</small></td>
        </tr>;
      })}</tbody></table>
    </div>}
  </section>;
}
