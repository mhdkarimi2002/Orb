import type { TraceEvent } from './engine/clock';
import type { Link } from './models/project';

type LinkActivity = { failed: boolean; direction?: 'forward' | 'reverse' };

export function topologyActivity(links: Link[], events: readonly TraceEvent[]) {
  const linksById = new Map(links.map(link => [link.id, link]));
  const actors = new Set<string>();
  const peers = new Set<string>();
  const interfaces = new Map<string, Set<string>>();
  const activeLinks = new Map<string, LinkActivity>();

  function addInterface(deviceId: string, interfaceId: string) {
    const ports = interfaces.get(deviceId) ?? new Set<string>();
    ports.add(interfaceId);
    interfaces.set(deviceId, ports);
  }

  for (const event of events) {
    if (event.deviceId) {
      actors.add(event.deviceId);
      if (event.interfaceId) addInterface(event.deviceId, event.interfaceId);
      for (const port of event.relatedInterfaceIds ?? []) addInterface(event.deviceId, port);
    }
    const link = event.linkId ? linksById.get(event.linkId) : undefined;
    if (!link) continue;
    for (const port of [link.a, link.b]) {
      peers.add(port.deviceId);
      addInterface(port.deviceId, port.interfaceId);
    }

    let direction: LinkActivity['direction'];
    if (event.kind === 'wire_tx' || event.kind === 'wire_rx') {
      const startsAtA = event.kind === 'wire_tx' ? event.deviceId === link.a.deviceId : event.deviceId === link.b.deviceId;
      direction = startsAtA ? 'forward' : 'reverse';
    }
    activeLinks.set(link.id, { failed: event.kind === 'drop', direction });
  }
  return { actors, peers, interfaces, activeLinks };
}
