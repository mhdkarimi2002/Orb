import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { Activity, ArrowDownToLine, FlaskConical, FolderOpen, Globe2, Pause, Play, Plus, Redo2, RotateCcw, Send, SkipForward, Undo2, Upload } from 'lucide-react';
import { BrowserHistory, VirtualClient } from './browser';
import { DnsLookup } from './dns-lookup';
import { DeviceSettings, LinkSettings } from './configuration';
import type { TraceEvent } from './engine/clock';
import { Lab, type Action, type Outcome } from './engine/lab';
import { preset, presets, type Preset } from './models/presets';
import { deviceNames, getPort, makeDevice, makeInterface, makeLink, makeProject, portKey, projectErrors, projectSchema,
  type Device, type DeviceType, type PortRef, type Project } from './models/project';
import { Ping } from './ping';
import { CableForm, icons, Topology, type Selection } from './topology';
import { TracePanel } from './trace';
import './style.css';

const storageKey = 'request-lab:project:v1';
const maxFileSize = 2_000_000;
const emptyTrace: readonly TraceEvent[] = [];
const types: DeviceType[] = ['client', 'switch', 'router', 'dns', 'server', 'nginx', 'haproxy'];
const speeds = {
  'super-slow': { label: 'Super slow', events: 1, intervalMs: 1000 },
  '1': { label: 'Slow', events: 1, intervalMs: 45 },
  '12': { label: 'Normal', events: 12, intervalMs: 45 },
  '120': { label: 'Fast', events: 120, intervalMs: 45 },
} as const;
type Speed = keyof typeof speeds;
const speedOrder: Speed[] = ['super-slow', '1', '12', '120'];

function readProject() {
  try {
    const saved = localStorage.getItem(storageKey);
    if (!saved) return { project: makeProject() };
    const project = projectSchema.parse(JSON.parse(saved));
    return { project };
  } catch {
    return { project: makeProject(), warning: 'The saved project could not be opened. Import a project file to recover your work.' };
  }
}

function download(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = `${name.replace(/[^\w-]+/g, '-').toLowerCase()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

type EditHistory = { past: Project[]; now: Project; future: Project[] };
type Tab = 'browser' | 'request' | 'dns' | 'ping' | 'trace';

function App() {
  const reactFlow = useReactFlow();
  const [initial] = useState(readProject);
  const [document, setDocument] = useState<EditHistory>({ past: [], now: initial.project, future: [] });
  const project = document.now;
  const [selection, setSelection] = useState<Selection>();
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState('');
  const [storageError, setStorageError] = useState(initial.warning ?? '');
  const [clientChoice, setClientChoice] = useState('');
  const [url, setUrl] = useState('');
  const [reuseConnection, setReuseConnection] = useState(true);
  const [tab, setTab] = useState<Tab>('browser');
  const [capture, setCapture] = useState('');
  const [request, setRequest] = useState<number>();
  const [eventId, setEventId] = useState<number>();
  const [cursor, setCursor] = useState(0);
  const [activityStart, setActivityStart] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<Speed>('12');
  const [finishedCallout, setFinishedCallout] = useState<TraceEvent>();
  const [history, setHistory] = useState<Record<string, BrowserHistory>>({});
  const [responses, setResponses] = useState<Record<string, Outcome>>({});
  const [pings, setPings] = useState<Record<string, Outcome>>({});
  const [lookups, setLookups] = useState<Record<string, Outcome>>({});
  const lab = useRef<Lab | null>(null);
  const pending = useRef<{ action: Action; mode: 'push' | 'replace' } | null>(null);
  const cursorRef = useRef(0);
  const file = useRef<HTMLInputElement>(null);
  const topology = useRef<HTMLElement>(null);
  const clients = project.devices.filter(device => device.type === 'client');
  const clientId = clients.some(item => item.id === clientChoice) ? clientChoice : clients[0]?.id ?? '';
  const device = selection?.kind === 'device' ? project.devices.find(item => item.id === selection.id) : undefined;
  const link = selection?.kind === 'link' ? project.links.find(item => item.id === selection.id) : undefined;
  const errors = projectErrors(project);
  const currentEngine = lab.current;
  const editable = !currentEngine;
  const trace = currentEngine?.trace ?? emptyTrace;
  const events = trace.slice(0, cursor);
  const inspected = eventId === undefined ? undefined : events[eventId - 1];
  const activityEvents = inspected ? [inspected] : events.slice(activityStart);
  const hasNext = Boolean(currentEngine?.busy || cursor < trace.length);
  const callout = speed === 'super-slow'
    ? inspected ?? (playing || hasNext ? activityEvents.at(-1) : finishedCallout)
    : undefined;
  const filename = project.name || 'request-lab';

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(project)); }
    catch { setStorageError('Local saving is unavailable. Export the project to keep your changes.'); }
  }, [project]);

  function update(project: Project) {
    if (lab.current) return;
    setDocument(state => ({ now: project, past: [...state.past.slice(-49), state.now], future: [] }));
    setNotice('');
  }

  function undo() {
    if (!editable || !document.past.length) return;
    setDocument(state => ({ now: state.past.at(-1)!, past: state.past.slice(0, -1), future: [state.now, ...state.future] }));
    setSelection(undefined);
    setCapture('');
  }

  function redo() {
    if (!editable || !document.future.length) return;
    setDocument(state => ({ now: state.future[0], past: [...state.past, state.now], future: state.future.slice(1) }));
    setSelection(undefined);
    setCapture('');
  }

  function swapProject(next: Project) {
    update(next);
    setSelection(undefined);
    setCapture('');
    setClientChoice('');
    setUrl('');
    setTab('browser');
    requestAnimationFrame(() => { void reactFlow.fitView({ maxZoom: 1.15, padding: 0.18, duration: 200 }); });
  }

  function add(type: DeviceType, position?: Device['position']) {
    if (project.devices.length >= 60) { setNotice('The device limit is 60.'); return; }
    const label = deviceNames[type];
    const count = project.devices.filter(item => item.type === type).length;
    const bounds = topology.current?.getBoundingClientRect();
    const columns = Math.max(1, Math.floor((bounds?.width ?? 520) / 174));
    const point = position ?? reactFlow.screenToFlowPosition({
      x: (bounds?.left ?? 0) + 32 + project.devices.length % columns * 174,
      y: (bounds?.top ?? 0) + 80 + Math.floor(project.devices.length / columns) * 155,
    }, { snapToGrid: true, snapGrid: [10, 10] });
    const newDevice = makeDevice(type, point, count ? `${label} ${count + 1}` : label);
    update({ ...project, devices: [...project.devices, newDevice] });
    setSelection({ kind: 'device', id: newDevice.id });
    if (!position && bounds && 225 + Math.floor(project.devices.length / columns) * 155 > bounds.height) {
      requestAnimationFrame(() => { void reactFlow.fitView({ maxZoom: 1.15, padding: 0.18, duration: 200 }); });
    }
  }

  function connect(a: PortRef, b: PortRef) {
    if (!editable) return false;
    const used = new Set(project.links.flatMap(item => [portKey(item.a), portKey(item.b)]));
    if (a.deviceId === b.deviceId || used.has(portKey(a)) || used.has(portKey(b)) || !getPort(project, a) || !getPort(project, b)) {
      setNotice('Choose two unused interfaces on different devices.');
      return false;
    }
    if (project.links.length >= 120) { setNotice('The link limit is 120.'); return false; }
    const newLink = makeLink(a, b);
    update({ ...project, links: [...project.links, newLink] });
    setSelection({ kind: 'link', id: newLink.id });
    return true;
  }

  function seek(next: number) {
    if (next === 0) setFinishedCallout(undefined);
    const previous = cursorRef.current;
    if (next === previous) return;
    setActivityStart(next > previous ? previous : 0);
    cursorRef.current = next;
    setCursor(next);
  }

  function pickEvent(id?: number) {
    if (id !== undefined) setPlaying(false);
    setEventId(id);
  }

  function finish(engine: Lab) {
    const job = pending.current;
    if (!job || !engine.outcome || engine.busy || cursorRef.current !== engine.trace.length) return;
    pending.current = null;
    const outcome = engine.outcome;
    if (job.action.mode === 'wait') {
      if (outcome.error) setNotice(outcome.error);
      return;
    }
    if (job.action.mode === 'dns') {
      setLookups(previous => ({ ...previous, [job.action.clientId]: outcome }));
      return;
    }
    if (job.action.mode === 'ping') {
      setPings(previous => ({ ...previous, [job.action.clientId]: outcome }));
      return;
    }
    if (job.action.mode === 'browser-data') {
      setHistory(previous => {
        const current = previous[job.action.clientId];
        if (!current) return previous;
        const entries = current.entries.map((entry, index) => index === current.index ? {
          ...entry, outcome: { ...entry.outcome, resources: [...entry.outcome.resources, ...outcome.resources],
            actionData: outcome.data[0] ?? entry.outcome.actionData, actionError: outcome.error },
        } : entry);
        return { ...previous, [job.action.clientId]: { ...current, entries } };
      });
      return;
    }
    if (job.action.mode === 'request') {
      setResponses(previous => ({ ...previous, [job.action.clientId]: outcome }));
      return;
    }
    const { url } = job.action;
    setHistory(previous => {
      const current = previous[job.action.clientId] ?? { index: -1, entries: [] };
      const entry = { outcome, url: outcome.url || url };
      const entries = job.mode === 'replace' && current.index >= 0
        ? current.entries.map((prior, index) => index === current.index ? entry : prior)
        : [...current.entries.slice(0, current.index + 1), entry].slice(-30);
      const index = job.mode === 'replace' && current.index >= 0 ? current.index : entries.length - 1;
      return { ...previous, [job.action.clientId]: { entries, index } };
    });
    setUrl(outcome.url || url);
  }

  function advance(count: number) {
    const engine = lab.current;
    if (!engine) return false;
    const target = cursorRef.current + count;
    while (engine.busy && engine.trace.length <= target && engine.advance()) {
      // Advance the virtual clock only as the trace needs more events.
    }
    const next = Math.min(target, engine.trace.length);
    seek(next);
    finish(engine);
    const more = engine.busy || next < engine.trace.length;
    if (!more) {
      if (speed === 'super-slow') setFinishedCallout(engine.trace[next - 1]);
      setPlaying(false);
    }
    return more;
  }

  useEffect(() => {
    if (!playing) return;
    const { events, intervalMs } = speeds[speed];
    const timer = window.setInterval(() => advance(events), intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speed]);

  useEffect(() => {
    if (!finishedCallout) return;
    const timer = window.setTimeout(() => setFinishedCallout(undefined), speeds['super-slow'].intervalMs);
    return () => window.clearTimeout(timer);
  }, [finishedCallout]);

  function start(action: Action, mode: 'push' | 'replace' = 'push') {
    if (lab.current?.busy || cursorRef.current < (lab.current?.trace.length ?? 0)) return;
    try {
      const engine = lab.current ?? new Lab(project);
      engine.start('url' in action ? { ...action, url: action.url.trim() } : action);
      lab.current = engine;
      pending.current = { action, mode };
      setActivityStart(cursorRef.current);
      setFinishedCallout(undefined);
      setNotice('');
      setEventId(undefined);
      setCapture('');
      setRequest(undefined);
      if (action.mode === 'browser' || action.mode === 'request') setUrl(action.url);
      setPlaying(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  function reset() {
    setPlaying(false);
    lab.current = null;
    pending.current = null;
    seek(0);
    setEventId(undefined);
    setRequest(undefined);
    setHistory({});
    setResponses({});
    setPings({});
    setLookups({});
    setNotice('');
  }

  function inspectRequest(id: number) {
    setCapture('');
    setRequest(id);
    setEventId(undefined);
    setTab('trace');
  }

  function changeClient(id: string) {
    setClientChoice(id);
    const state = history[id];
    setUrl(state?.entries[state.index]?.url ?? '');
  }

  async function importProject(chosen?: File) {
    if (!chosen || lab.current) return;
    if (chosen.size > maxFileSize) { setNotice('Project files must be under 2 MB.'); return; }
    try {
      const imported = projectSchema.parse(JSON.parse(await chosen.text()));
      const violations = projectErrors(imported).filter(error => !error.startsWith('An enabled Ethernet switch loop'));
      if (violations.length) throw new Error(violations[0]);
      if (!lab.current) swapProject(imported);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setNotice(`Could not import project. ${message.slice(0, 360)}`);
    }
  }

  return <div className="workspace">
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><FlaskConical size={21} /></div><strong>Request Lab</strong></div>
      <span className="top-divider" />
      <input className="project-name" aria-label="Project name" maxLength={80} key={project.id + project.name}
        defaultValue={project.name} disabled={!editable} onBlur={event => {
          const name = event.target.value.trim() || project.name;
          event.target.value = name;
          if (project.name !== name) update({ ...project, name });
        }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
      <div className="header-controls">
        <button className="icon-btn" title="Undo" aria-label="Undo" disabled={!editable || !document.past.length} onClick={undo}><Undo2 size={17} /></button>
        <button className="icon-btn" title="Redo" aria-label="Redo" disabled={!editable || !document.future.length} onClick={redo}><Redo2 size={17} /></button>
        <span className="top-divider" />
        <button disabled={!editable} onClick={() => swapProject(makeProject())}><Plus size={16} /> New lab</button>
        <button disabled={!editable} onClick={() => file.current?.click()}><Upload size={15} /> Import</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={event => {
          const chosen = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          void importProject(chosen);
        }} />
        <button onClick={() => download(filename, project)}><ArrowDownToLine size={16} /> Export</button>
      </div>
    </header>
    {(notice || errors.length > 0 || storageError) && <div className="alerts" role="status">{[notice, ...errors, storageError].filter(Boolean).map((text, index) => <p key={index}>{text}</p>)}</div>}
    <main className="topology-region">
      <aside className="palette">
        <h2>Devices</h2>
        <input type="search" aria-label="Search devices" placeholder="Search devices" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="device-list">
          {types.filter(type => deviceNames[type].toLowerCase().includes(search.toLowerCase())).map(type => {
            const Icon = icons[type];
            return <button key={type} onClick={() => add(type)} disabled={!editable} draggable={editable}
              onDragStart={event => { event.dataTransfer.setData('application/request-lab-device', type); event.dataTransfer.effectAllowed = 'copy'; }}>
              <span className={`device-icon ${type}`}><Icon size={16} /></span>{deviceNames[type]}
            </button>;
          })}
        </div>
        <div className="preset-picker">
          <h2><FolderOpen size={16} /> Example labs</h2>
          <select aria-label="Load example lab" value="" disabled={!editable} onChange={event => {
            if (!event.target.value) return;
            const example = preset(event.target.value as Preset);
            swapProject(example.project);
            setUrl(example.url);
            setClientChoice(example.clientId);
          }}><option value="">Choose an example</option>
            {Object.entries(presets).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </div>
      </aside>

      <section className="topology-main" aria-label="Network topology" ref={topology}>
        <div className="panel-title"><h2>Topology</h2><span className="counts">{project.devices.length} {project.devices.length === 1 ? 'device' : 'devices'} · {project.links.length} {project.links.length === 1 ? 'link' : 'links'}</span>
          <span className={`mode ${editable ? '' : 'running'}`}>{editable ? 'Edit mode' : 'Simulation mode'}</span>
        </div>
        <Topology key={project.id} project={project} selection={selection} select={setSelection} editable={editable}
          activityEvents={activityEvents} callout={callout} inspecting={Boolean(inspected)} playing={playing} add={add} connect={connect} move={(id, position) => {
            const prior = project.devices.find(item => item.id === id);
            if (prior && (prior.position.x !== position.x || prior.position.y !== position.y)) {
              update({ ...project, devices: project.devices.map(item => item.id === id ? { ...item, position } : item) });
            }
          }} />
      </section>

      <aside className="configuration" aria-label="Configuration">
        <div className="panel-title"><h2>{device ? 'Device settings' : link ? 'Link settings' : 'Configuration'}</h2></div>
        <div className="configuration-body">
          {!editable && <p className="configuration-notice">Reset the simulation to edit the topology.</p>}
          {device && editable && <DeviceSettings key={device.id} device={device} project={project}
            commit={changed => update({ ...project, devices: project.devices.map(item => item.id === changed.id ? changed : item) })}
            remove={() => {
              update({ ...project, devices: project.devices.filter(item => item.id !== device.id),
                links: project.links.filter(item => item.a.deviceId !== device.id && item.b.deviceId !== device.id) });
              setSelection(undefined);
            }} duplicate={() => {
              if (project.devices.length >= 60) { setNotice('The device limit is 60.'); return; }
              const id = crypto.randomUUID();
              const copy = { ...structuredClone(device), id, label: `${device.label.slice(0, 59)} copy`,
                position: { x: device.position.x + 30, y: device.position.y + 35 },
                interfaces: device.interfaces.map((port, index) => ({ ...port, ipv4: '', mac: makeInterface(index, id).mac })) };
              update({ ...project, devices: [...project.devices, copy] });
              setSelection({ kind: 'device', id });
            }} />}
          {link && <>
            {editable && <LinkSettings key={link.id} project={project} link={link}
              save={changed => update({ ...project, links: project.links.map(item => item.id === changed.id ? changed : item) })}
              remove={() => { update({ ...project, links: project.links.filter(item => item.id !== link.id) }); setSelection(undefined); }} />}
            <button className="capture-link" onClick={() => { setCapture(link.id); setRequest(undefined); setTab('trace'); }}>
              <Activity size={15} aria-hidden="true" /> Capture on this link
            </button>
          </>}
          {!device && !link && editable && <p className="configuration-notice">Select a device or cable to edit its settings.</p>}
          {editable && project.devices.length >= 2 && <CableForm project={project} onConnect={connect} />}
        </div>
      </aside>
    </main>

    <div className="playback" aria-label="Simulation controls">
      <div className="inline">
        <button onClick={() => { if (!playing) setEventId(undefined); setPlaying(!playing); }} disabled={!hasNext} aria-label={playing ? 'Pause' : 'Play'}>
          {playing ? <Pause size={15} /> : <Play size={15} />}{playing ? 'Pause' : 'Play'}
        </button>
        <button onClick={() => { setPlaying(false); setEventId(undefined); setTab('trace'); advance(1); }} disabled={!hasNext}><SkipForward size={15} /> Step</button>
        <button onClick={() => { setPlaying(false); seek(0); setEventId(undefined); setTab('trace'); }} disabled={!trace.length || hasNext}><RotateCcw size={15} /> Rewind</button>
        <button onClick={reset} disabled={editable}>Reset</button>
        <label className="speed">Speed<select value={speed} onChange={event => {
          setSpeed(event.target.value as Speed);
          setFinishedCallout(undefined);
        }}>
          {speedOrder.map(value => <option key={value} value={value}>{speeds[value].label}</option>)}
        </select></label>
      </div>
      <div className="inline">
        <span className="sim-time mono">{(events.at(-1)?.timeMs ?? 0).toFixed(1)} ms <span className="muted">simulated</span></span>
        <button disabled={!events.length} onClick={() => download(`${filename}-trace`, { schemaVersion: 1, projectId: project.id, seed: project.seed, events })}>
          <ArrowDownToLine size={15} /> Trace
        </button>
      </div>
    </div>

    <section className="workbench" aria-label="Simulation workbench">
      <div className="tabs">
        <button aria-pressed={tab === 'browser'} onClick={() => setTab('browser')}><Globe2 size={16} /> Browser</button>
        <button aria-pressed={tab === 'request'} onClick={() => setTab('request')}><Send size={15} /> Requests</button>
        <button aria-pressed={tab === 'dns'} onClick={() => setTab('dns')}><Globe2 size={16} /> DNS</button>
        <button aria-pressed={tab === 'ping'} onClick={() => setTab('ping')}><Activity size={16} /> Ping</button>
        <button aria-pressed={tab === 'trace'} onClick={() => setTab('trace')}><Activity size={17} /> Events <span className="event-count">{events.length}</span></button>
      </div>
      {tab === 'dns' ? <DnsLookup key={clientId} clients={clients} clientId={clientId} setClient={changeClient}
        outcome={lookups[clientId]} disabled={hasNext} start={start} inspect={inspectRequest} /> :
        tab === 'ping' ? <Ping key={clientId} clients={clients} clientId={clientId} setClient={changeClient}
        outcome={pings[clientId]} disabled={hasNext} start={start} inspect={inspectRequest} /> :
        tab === 'trace' ? <TracePanel events={events} selected={eventId} pick={pickEvent} project={project}
        capture={project.links.some(item => item.id === capture) ? capture : ''} setCapture={setCapture} request={request} clearRequest={() => setRequest(undefined)} /> :
        <VirtualClient clients={clients} clientId={clientId} setClient={changeClient} tab={tab} disabled={hasNext} url={url} setUrl={setUrl}
          reuseConnection={reuseConnection} setReuseConnection={setReuseConnection}
          outcome={responses[clientId]} history={history[clientId]} travel={offset => {
            const current = history[clientId];
            if (!current) return;
            const index = current.index + offset;
            if (index < 0 || index >= current.entries.length) return;
            setHistory(previous => ({ ...previous, [clientId]: { ...current, index } }));
            setUrl(current.entries[index].url);
          }} start={start} filter={inspectRequest} />}
    </section>
  </div>;
}

createRoot(window.document.getElementById('root')!).render(<StrictMode><ReactFlowProvider><App /></ReactFlowProvider></StrictMode>);
