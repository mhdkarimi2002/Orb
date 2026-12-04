import { createContext, useContext, useMemo, useState } from 'react';
import { Background, BaseEdge, ConnectionMode, Controls, EdgeToolbar, getSmoothStepPath, Handle, MiniMap, NodeToolbar, Position,
  ReactFlow, useReactFlow, type Connection, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import { Cable, Globe2, Laptop, Network, Router, Server, Split, Waypoints } from 'lucide-react';
import type { TraceEvent } from './engine/clock';
import { topologyActivity } from './topology-activity';
import { deviceNames, portKey, type Device, type DeviceType, type PortRef, type PortSide, type Project } from './models/project';
import '@xyflow/react/dist/style.css';

export const icons = {
  client: Laptop, switch: Network, router: Router, dns: Globe2, server: Server, nginx: Waypoints, haproxy: Split,
};
export type Selection = { kind: 'device' | 'link'; id: string } | undefined;

const ActivityContext = createContext<{
  activity: ReturnType<typeof topologyActivity>;
  animate: boolean;
  cableCallout?: TraceEvent;
} | null>(null);
type DeviceNode = Node<{ device: Device; enabled: boolean }, 'device'>;
const sides = [Position.Left, Position.Right] as const;

function handleId(interfaceId: string, side: PortSide) {
  return `${side}:${interfaceId}`;
}

function endpoint(deviceId: string, handle: string | null): PortRef | undefined {
  const side = sides.find(side => handle?.startsWith(`${side}:`));
  if (side && handle) return { deviceId, interfaceId: handle.slice(side.length + 1), side };
}

function EventCallout({ event }: { event: TraceEvent }) {
  return <div className="topology-callout" role="note" aria-label="Topology event" data-event-id={event.id}>
    <strong>{event.protocol}</strong> {event.summary}
  </div>;
}

function DeviceCard({ data: { device, enabled }, selected }: NodeProps<DeviceNode>) {
  const activity = useContext(ActivityContext)?.activity;
  const role = activity?.actors.has(device.id) ? 'actor' : activity?.peers.has(device.id) ? 'peer' : undefined;
  const activePorts = activity?.interfaces.get(device.id);
  const Icon = icons[device.type];
  return <div className={`device-card ${selected ? 'selected' : ''}`} data-activity={role}>
    <div className="device-title"><span className={`device-icon ${device.type}`}><Icon size={17} /></span>
      <div><strong>{device.label}</strong><small>{deviceNames[device.type]}</small></div>
    </div>
    {device.interfaces.map(port => <div className={`node-port ${port.enabled ? '' : 'disabled-port'}`} key={port.id}
      data-active={activePorts?.has(port.id) || undefined}>
      {sides.map(side => <Handle key={side} type="source" position={side} id={handleId(port.id, side)}
        className="port-handle" isConnectable={enabled}
        title={`${port.name} · ${side}`} aria-label={`Connect ${device.label} ${port.name} from ${side}`} />)}
      <span>{port.name}</span><span>{port.ipv4 || '—'}</span>
    </div>)}
  </div>;
}

function CableEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, interactionWidth }: EdgeProps) {
  const context = useContext(ActivityContext);
  const current = context?.activity.activeLinks.get(id);
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const className = [
    current && 'event-link',
    current?.failed && 'event-link-drop',
    current?.direction && context?.animate && 'event-link-live',
    current?.direction === 'reverse' && 'event-link-reverse',
  ].filter(Boolean).join(' ');
  const callout = context?.cableCallout;
  return <>
    <BaseEdge id={id} path={path} className={className} interactionWidth={interactionWidth} />
    {callout && callout.linkId === id && <EdgeToolbar edgeId={id} x={labelX} y={labelY} alignY="bottom" isVisible
      style={{ pointerEvents: 'none', marginTop: -7 }}>
      <EventCallout event={callout} />
    </EdgeToolbar>}
  </>;
}

const nodeTypes = { device: DeviceCard };
const edgeTypes = { cable: CableEdge };
const grid: [number, number] = [10, 10];

export function Topology({ project, selection, select, editable, activityEvents, callout, inspecting, playing, add, move, connect }: {
  project: Project;
  selection: Selection;
  select: (selection: Selection) => void;
  editable: boolean;
  activityEvents: readonly TraceEvent[];
  callout?: TraceEvent;
  inspecting: boolean;
  playing: boolean;
  add: (type: DeviceType, position: Device['position']) => void;
  move: (id: string, position: Device['position']) => void;
  connect: (a: PortRef, b: PortRef) => void;
}) {
  const flow = useReactFlow<DeviceNode, Edge>();
  const [positions, setPositions] = useState<Record<string, Device['position']>>({});
  const activity = useMemo(() => topologyActivity(project.links, activityEvents), [project.links, activityEvents]);
  const nodes: DeviceNode[] = useMemo(() => project.devices.map(device => ({
    id: device.id, type: 'device', data: { device, enabled: editable },
    position: positions[device.id] ?? device.position, selected: selection?.kind === 'device' && selection.id === device.id,
  })), [project.devices, selection, editable, positions]);
  const edges: Edge[] = useMemo(() => {
    const positionById = new Map(nodes.map(node => [node.id, node.position]));
    return project.links.flatMap(link => {
      const from = positionById.get(link.a.deviceId);
      const to = positionById.get(link.b.deviceId);
      if (!from || !to) return [];
      const sourceIsLeft = from.x <= to.x;
      const sourceSide = link.a.side ?? (sourceIsLeft ? Position.Right : Position.Left);
      const targetSide = link.b.side ?? (sourceIsLeft ? Position.Left : Position.Right);
      return [{
        id: link.id, source: link.a.deviceId, sourceHandle: handleId(link.a.interfaceId, sourceSide),
        target: link.b.deviceId, targetHandle: handleId(link.b.interfaceId, targetSide),
        selected: selection?.kind === 'link' && selection.id === link.id,
        className: !link.enabled ? 'inactive-link' : undefined,
        type: 'cable',
      }];
    });
  }, [nodes, project.links, selection]);
  const firstActive = activityEvents[0];
  const lastActive = activityEvents.at(-1);
  const cableCallout = callout?.linkId && activity.activeLinks.has(callout.linkId) ? callout : undefined;
  const deviceId = callout?.deviceId;
  const deviceAnchor = !cableCallout && deviceId && project.devices.some(device => device.id === deviceId) ? deviceId : undefined;
  function wire(connection: Connection) {
    const source = endpoint(connection.source, connection.sourceHandle);
    const target = endpoint(connection.target, connection.targetHandle);
    if (source && target) connect(source, target);
  }
  return <ActivityContext.Provider value={{ activity, animate: playing && !inspecting, cableCallout }}>
    <div className="canvas" data-activity-mode={inspecting ? 'inspect' : 'playback'} onDragOver={event => { if (editable) event.preventDefault(); }}
      onDrop={event => {
        event.preventDefault();
        const type = event.dataTransfer.getData('application/request-lab-device');
        if (editable && Object.hasOwn(icons, type)) add(type as DeviceType, flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: true, snapGrid: grid }));
      }}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} connectionMode={ConnectionMode.Loose}
        fitView fitViewOptions={{ maxZoom: 1.15, padding: 0.18 }} minZoom={0.25} maxZoom={2} snapToGrid snapGrid={grid}
        nodesDraggable={editable} nodesConnectable={editable} edgesReconnectable={false} deleteKeyCode={null}
        onNodeClick={(_, node) => select({ kind: 'device', id: node.id })} onEdgeClick={(_, edge) => select({ kind: 'link', id: edge.id })}
        onPaneClick={() => select(undefined)}
        onNodeDragStop={(_, node) => {
          move(node.id, node.position);
          setPositions({});
        }}
        onNodesChange={changes => {
          for (const change of changes) {
            if (change.type === 'select' && change.selected) select({ kind: 'device', id: change.id });
            if (change.type === 'position' && change.dragging && change.position) {
              const position = change.position;
              setPositions(previous => ({ ...previous, [change.id]: position }));
            }
          }
        }}
        onConnect={wire} aria-label="Topology canvas">
        <Background gap={20} color="#cbd5df" size={1.3} />
        <Controls showInteractive={false} />
        {nodes.length > 2 && <MiniMap pannable zoomable nodeColor="#7893ac" maskColor="#edf3f79c" />}
        {callout && deviceAnchor && <NodeToolbar nodeId={deviceAnchor} isVisible style={{ pointerEvents: 'none' }}>
          <EventCallout event={callout} />
        </NodeToolbar>}
      </ReactFlow>
      {callout && !cableCallout && !deviceAnchor && <div className="topology-callout-fallback"><EventCallout event={callout} /></div>}
      {firstActive && lastActive && <span className="topology-activity">
        {inspecting ? `Inspecting #${firstActive.id}` : firstActive.id === lastActive.id ? `Event #${firstActive.id}`
          : `Events #${firstActive.id}–${lastActive.id}`}
      </span>}
      {!nodes.length && <div className="canvas-empty"><span className="empty-icon"><Network size={29} /></span>
        <h2>Build your network</h2><p>Add a client and a web server to get started. Connect their interface handles or use the cable form.</p>
      </div>}
    </div>
  </ActivityContext.Provider>;
}

export function CableForm({ project, onConnect }: { project: Project; onConnect: (a: PortRef, b: PortRef) => boolean }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const occupied = new Set(project.links.flatMap(link => [portKey(link.a), portKey(link.b)]));
  const ports = project.devices.flatMap(device => device.interfaces.map(port => ({
    ref: { deviceId: device.id, interfaceId: port.id }, label: `${device.label} / ${port.name}`,
  }))).filter(port => !occupied.has(portKey(port.ref)));
  const from = ports.find(port => portKey(port.ref) === a);
  const to = ports.find(port => portKey(port.ref) === b);
  return <details className="cable-form">
    <summary><Cable size={16} /> Connect interfaces</summary>
    <label className="field">From<select value={from ? a : ''} onChange={event => setA(event.target.value)}><option value="">Select interface</option>
      {ports.map(port => <option key={portKey(port.ref)} value={portKey(port.ref)}>{port.label}</option>)}
    </select></label>
    <label className="field">To<select value={to ? b : ''} onChange={event => setB(event.target.value)}><option value="">Select interface</option>
      {ports.filter(port => port.ref.deviceId !== from?.ref.deviceId).map(port => <option key={portKey(port.ref)} value={portKey(port.ref)}>{port.label}</option>)}
    </select></label>
    <button disabled={!from || !to || from.ref.deviceId === to.ref.deviceId} onClick={() => {
      if (from && to && onConnect(from.ref, to.ref)) { setA(''); setB(''); }
    }}>Connect cable</button>
  </details>;
}
