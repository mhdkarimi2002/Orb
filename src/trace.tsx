import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity } from 'lucide-react';
import type { TraceEvent } from './engine/clock';
import type { Project } from './models/project';

const pageSize = 600;

export function TracePanel({ events, selected, pick, project, capture, setCapture, request, clearRequest }: {
  events: readonly TraceEvent[];
  selected?: number;
  pick: (id?: number) => void;
  project: Project;
  capture: string;
  setCapture: (id: string) => void;
  request?: number;
  clearRequest: () => void;
}) {
  const [page, setPage] = useState<number>();
  const scroll = useRef<HTMLDivElement>(null);
  const current = events.find(event => event.id === selected);
  const filtered = useMemo(() => events.filter(event =>
    (!capture || (event.linkId === capture && (event.kind === 'wire_tx' || event.kind === 'wire_rx'))) &&
    (!request || event.requestId === request)), [events, capture, request]);
  const latestPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const currentPage = Math.min(page ?? latestPage, latestPage);
  const start = currentPage * pageSize;
  const end = Math.min(start + pageSize, filtered.length);
  const visibleEvents = filtered.slice(start, end);
  if (current && !visibleEvents.some(event => event.id === current.id) && filtered.includes(current)) {
    if (current.id < visibleEvents[0].id) visibleEvents.unshift(current);
    else visibleEvents.push(current);
  }

  useEffect(() => {
    setPage(undefined);
  }, [capture, request, project.id]);

  useEffect(() => {
    if (!events.length) setPage(undefined);
  }, [events.length]);

  function showPage(page: number | undefined) {
    setPage(page);
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  const names = new Map(project.devices.map(device => [device.id, device.label]));
  function endpoint(deviceId: string) { return names.get(deviceId) ?? deviceId; }
  return <div className="trace-layout">
    <section className="trace-list" aria-label="Event timeline">
      <div className="trace-tools"><Activity size={17} /><strong>Event timeline</strong>
        <label className="sr-only" htmlFor="capture">Capture point</label>
        <select id="capture" value={capture} onChange={event => setCapture(event.target.value)}>
          <option value="">All events</option>
          {project.links.map(link => <option key={link.id} value={link.id}>{endpoint(link.a.deviceId)} ↔ {endpoint(link.b.deviceId)} ({link.a.interfaceId} / {link.b.interfaceId})</option>)}
        </select>
        {request && <button className="small" onClick={clearRequest}>Request {request} ×</button>}
      </div>
      {filtered.length > pageSize && <nav className="trace-pages" aria-label="Timeline pages">
        <button className="small" onClick={() => showPage(0)} disabled={currentPage === 0}>First</button>
        <button className="small" onClick={() => showPage(currentPage - 1)} disabled={currentPage === 0}>Earlier</button>
        <span className="muted" aria-live="polite">{start + 1}–{end} of {filtered.length} events</span>
        <button className="small" onClick={() => showPage(currentPage + 1)} disabled={currentPage === latestPage}>Later</button>
        <button className="small" onClick={() => showPage(undefined)} disabled={currentPage === latestPage}>Latest</button>
      </nav>}
      {filtered.length > 0 && <div ref={scroll} className="event-scroll"><table><thead><tr><th>#</th><th>Time (ms)</th><th>Device</th><th>Protocol</th><th>Event</th></tr></thead>
        <tbody>{visibleEvents.map(event => <tr key={event.id} data-selected={current?.id === event.id} onClick={() => pick(event.id)}>
          <td>{event.id}</td><td>{event.timeMs.toFixed(1)}</td><td>{names.get(event.deviceId ?? '') ?? '—'}</td>
          <td><span className={`protocol protocol-${event.protocol.toLowerCase()}`}>{event.protocol}</span></td>
          <td><button className="text-button" aria-pressed={current?.id === event.id} onClick={e => { e.stopPropagation(); pick(event.id); }}>{event.summary}</button></td>
        </tr>)}</tbody></table>
      </div>}
      {!filtered.length && <div className="empty small-empty"><p>{capture || request ? 'No events match this capture.' : 'Run a request to see modeled frames and internal events.'}</p></div>}
    </section>
    <section className="event-detail" aria-label="Protocol inspector">
      <h3>Protocol inspector</h3>
      {current ? <>
        <span className="protocol">{current.protocol}</span><span className="event-kind">{current.kind?.replace('_', ' ')}</span>
        <h4>{current.summary}</h4>
        <p>{current.explanation}</p>
        <div className="inline muted">Action {current.actionId}{current.requestId ? ` · Request ${current.requestId}` : ''}{current.connectionId ? ` · Connection ${current.connectionId}` : ''}{current.parentConnectionId ? ` · Downstream connection ${current.parentConnectionId}` : ''}{current.frameId ? ` · Frame ${current.frameId}` : ''}</div>
        <div className="inline">
          {current.parentEventId && <button className="small" onClick={() => pick(current.parentEventId)}>View cause #{current.parentEventId}</button>}
          <button className="small" onClick={() => pick()}>Clear selection</button>
        </div>
        {current.details && <pre>{JSON.stringify(current.details, null, 2)}</pre>}
      </> : <p className="muted">Select an event to inspect its modeled fields and cause.</p>}
    </section>
  </div>;
}
