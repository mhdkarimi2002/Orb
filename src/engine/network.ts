import { cidr, contains } from '../models/ipv4';
import { portKey, type Device, type Interface, type Link, type PortRef, type Project } from '../models/project';
import { Clock, type Context } from './clock';

const broadcast = 'ff:ff:ff:ff:ff:ff';
const arpLifetime = 60_000;
const exchangeTimeout = 5_000;

type Message = { protocol: string; summary: string; fields?: Record<string, unknown> };
type Datagram = {
  source: string;
  destination: string;
  ttl: number;
  message: Message;
  arpTimeouts: Set<() => void>;
  active: () => boolean;
  deliver: Arrival;
  receiveError?: (error: DeliveryError, cause: number) => void;
};
export type SendOptions = { ttl?: number; timeoutMs?: number; reportIcmpErrors?: boolean };
export class DeliveryError extends Error {
  constructor(readonly status: 'timeout' | 'unreachable' | 'ttl-expired', message: string, readonly origin?: string) {
    super(message);
  }
}
type Arp = { type: 'request' | 'reply'; sender: string; target: string };
type Frame = { id: number; source: string; destination: string; payload: { arp: Arp } | { packet: Datagram } };
type Port = PortRef & { device: Device; port: Interface };
type Arrival = (port: Port, cause: number) => void;

function resolveRoute(device: Device, destination: string) {
  const local = device.interfaces.flatMap(port => {
    const network = cidr(port.ipv4);
    return port.enabled && network ? [{ port, network }] : [];
  });
  const candidates = local.filter(entry => contains(entry.network, destination))
    .map(entry => ({ ...entry, next: destination, route: entry.port.ipv4 }));
  if (device.type !== 'switch') {
    for (const route of device.config.routes) {
      const network = cidr(route.network);
      const outgoing = local.filter(entry => contains(entry.network, route.via))
        .sort((a, b) => b.network.prefix - a.network.prefix)[0];
      if (network && outgoing && contains(network, destination)) {
        candidates.push({ ...outgoing, network, next: route.via, route: route.network });
      }
    }
  }
  return candidates.sort((a, b) => b.network.prefix - a.network.prefix)[0];
}

export class Network {
  private ports = new Map<string, Port>();
  private links = new Map<string, { link: Link; other: Port }>();
  private arp = new Map<string, { mac: string; until: number }>();
  private pendingArp = new Map<string, Set<(mac: string, cause: number) => void>>();
  private switches = new Map<string, Map<string, string>>();
  private frameId = 0;

  constructor(project: Project, private clock: Clock) {
    for (const device of project.devices) {
      for (const port of device.interfaces) {
        const ref = { deviceId: device.id, interfaceId: port.id };
        this.ports.set(portKey(ref), { ...ref, device, port });
      }
    }
    for (const link of project.links) {
      const a = this.ports.get(portKey(link.a));
      const b = this.ports.get(portKey(link.b));
      if (a && b) {
        this.links.set(portKey(a), { link, other: b });
        this.links.set(portKey(b), { link, other: a });
      }
    }
  }

  sourceAddress(device: Device, destination: string) {
    const local = device.interfaces.find(port => port.enabled && cidr(port.ipv4)?.address === destination);
    return cidr(local?.ipv4 ?? resolveRoute(device, destination)?.port.ipv4 ?? '')?.address;
  }

  send(device: Device, source: string, destination: string, message: Message, ctx: Context, cause: number,
    arrive: Arrival, fail: (error: DeliveryError, cause: number) => void, options: SendOptions = {}) {
    let pending = true;
    const timeout = options.timeoutMs ?? exchangeTimeout;
    const arpTimeouts = new Set<() => void>();
    const cancel = this.clock.schedule(timeout, () => {
      pending = false;
      for (const expire of arpTimeouts) expire();
      const messageText = `${message.protocol}: timed out reaching ${destination}`;
      const timer = this.clock.emit(ctx, { kind: 'timer', protocol: message.protocol, deviceId: device.id, summary: messageText,
        explanation: 'No matching delivery reached the destination before the simulated deadline.' }, cause);
      fail(new DeliveryError('timeout', messageText), timer);
    });
    this.route(device, {
      source, destination, ttl: options.ttl ?? 64, message, arpTimeouts, active: () => pending,
      deliver: (port, parent) => {
        if (!pending) return;
        pending = false;
        cancel();
        arrive(port, parent);
      },
      receiveError: options.reportIcmpErrors ? (error, parent) => {
        if (!pending) return;
        pending = false;
        cancel();
        fail(error, parent);
      } : undefined,
    }, ctx, cause);
  }

  private routerError(device: Device, packet: Datagram, ctx: Context, cause: number, type: 3 | 11, code: number) {
    if (device.type !== 'router' || !packet.receiveError) return;
    const origin = this.sourceAddress(device, packet.source);
    const summary = type === 11 ? 'Time Exceeded' : 'Destination Unreachable';
    if (!origin) {
      this.clock.emit(ctx, { kind: 'drop', protocol: 'ICMP', deviceId: device.id, summary: `${summary} could not be sent`,
        explanation: 'The router has no route back to the original source.' }, cause);
      return;
    }
    const error = new DeliveryError(type === 11 ? 'ttl-expired' : 'unreachable', `${summary} from ${origin}`, origin);
    const parent = this.clock.emit(ctx, { protocol: 'ICMP', deviceId: device.id, summary: `Generate ${summary}`,
      explanation: 'The router generated an ICMP error and will route it toward the original source.' }, cause);
    this.route(device, {
      source: origin, destination: packet.source, ttl: 64, arpTimeouts: packet.arpTimeouts, active: packet.active,
      message: { protocol: 'ICMP', summary, fields: {
        type, code, originalSource: packet.source, originalDestination: packet.destination,
        identifier: packet.message.fields?.identifier, sequence: packet.message.fields?.sequence,
      } },
      deliver: (_, arrival) => packet.receiveError?.(error, arrival),
    }, ctx, parent);
  }

  private route(device: Device, packet: Datagram, ctx: Context, cause: number) {
    if (!packet.active()) return;
    const ownPort = device.interfaces.find(port => port.enabled && cidr(port.ipv4)?.address === packet.destination);
    if (ownPort) {
      const port = this.ports.get(portKey({ deviceId: device.id, interfaceId: ownPort.id }))!;
      const local = this.clock.emit(ctx, { protocol: 'IPv4', deviceId: device.id, summary: 'Local delivery',
        explanation: 'The destination address belongs to this device. No physical link is needed.' }, cause);
      packet.deliver(port, local);
      return;
    }
    const route = resolveRoute(device, packet.destination);
    if (!route || packet.ttl <= 0) {
      const expired = packet.ttl <= 0;
      const drop = this.clock.emit(ctx, { protocol: 'IPv4', kind: 'drop', deviceId: device.id,
        summary: expired ? 'TTL expired' : `No route to ${packet.destination}`,
        explanation: expired ? 'The IPv4 hop limit was exhausted.' : 'No connected prefix or usable static next hop matches the destination.' }, cause);
      this.routerError(device, packet, ctx, drop, expired ? 11 : 3, 0);
      return;
    }
    const output = this.ports.get(portKey({ deviceId: device.id, interfaceId: route.port.id }))!;
    const routed = this.clock.emit(ctx, { protocol: 'IPv4', deviceId: device.id, interfaceId: route.port.id, summary: `Next hop ${route.next}`,
      explanation: 'The device selected the longest matching IPv4 prefix with an on-link next hop.',
      details: { destination: packet.destination, route: route.route, nextHop: route.next, ttl: packet.ttl, interface: route.port.name } }, cause);
    this.resolveArp(output, route.next, ctx, routed, packet.arpTimeouts, (mac, parent) => {
      if (!packet.active()) return;
      this.transmit(output, { id: ++this.frameId, source: route.port.mac, destination: mac, payload: { packet } }, ctx, parent);
    });
  }

  private arpKey(port: Port, address: string) {
    return JSON.stringify([port.deviceId, port.interfaceId, address]);
  }

  private resolveArp(port: Port, address: string, ctx: Context, cause: number, arpTimeouts: Set<() => void>, resolved: (mac: string, cause: number) => void) {
    const key = this.arpKey(port, address);
    const cached = this.arp.get(key);
    if (cached && cached.until > this.clock.time) {
      const event = this.clock.emit(ctx, { protocol: 'ARP', deviceId: port.deviceId, interfaceId: port.interfaceId, summary: `Cache hit for ${address}`,
        explanation: 'An unexpired mapping provides the next-hop Ethernet address.', details: { mac: cached.mac, expiresMs: cached.until } }, cause);
      resolved(cached.mac, event);
      return;
    }
    const request = this.clock.emit(ctx, { protocol: 'ARP', deviceId: port.deviceId, interfaceId: port.interfaceId, summary: `Resolve ${address}`,
      explanation: 'The sender needs the on-link next hop’s MAC address before it can encapsulate the IPv4 datagram.' }, cause);
    const waiting = this.pendingArp.get(key) ?? new Set<(mac: string, cause: number) => void>();
    this.pendingArp.set(key, waiting);
    const remove = () => {
      waiting.delete(receive);
      arpTimeouts.delete(expire);
      if (!waiting.size) this.pendingArp.delete(key);
    };
    const expire = () => {
      remove();
      this.clock.emit(ctx, { kind: 'timer', protocol: 'ARP', deviceId: port.deviceId, interfaceId: port.interfaceId, summary: `No ARP reply from ${address}`,
        explanation: 'The on-link next hop did not supply a MAC address before the deadline.' }, request);
    };
    const receive = (mac: string, event: number) => {
      remove();
      resolved(mac, event);
    };
    arpTimeouts.add(expire);
    waiting.add(receive);
    this.transmit(port, {
      id: ++this.frameId, source: port.port.mac, destination: broadcast,
      payload: { arp: { type: 'request', sender: cidr(port.port.ipv4)!.address, target: address } },
    }, ctx, request);
  }

  private transmit(port: Port, frame: Frame, ctx: Context, cause: number) {
    const connected = this.links.get(portKey(port));
    const { link, other } = connected ?? {};
    if (!link?.enabled || !other?.port.enabled || !port.port.enabled) {
      this.clock.emit(ctx, { kind: 'drop', protocol: 'Ethernet', deviceId: port.deviceId, interfaceId: port.interfaceId,
        linkId: link?.id, summary: `No active link on ${port.port.name}`, explanation: 'The cable or one of its interfaces is unavailable.' }, cause);
      return;
    }
    const { payload } = frame;
    const ethernet = { sourceMac: frame.source, destinationMac: frame.destination };
    const fields = 'arp' in payload
      ? { protocol: 'ARP', summary: payload.arp.type === 'request' ? `Who has ${payload.arp.target}?` : `${payload.arp.sender} is at ${frame.source}`,
          details: { ...ethernet, ...payload.arp } }
      : { protocol: payload.packet.message.protocol, summary: payload.packet.message.summary,
          details: { ...ethernet, sourceIp: payload.packet.source, destinationIp: payload.packet.destination, ttl: payload.packet.ttl, ...payload.packet.message.fields } };
    const tx = this.clock.emit(ctx, { ...fields, kind: 'wire_tx', frameId: frame.id, linkId: link.id,
      deviceId: port.deviceId, interfaceId: port.interfaceId, explanation: 'This modeled Ethernet frame was sent on the selected link.' }, cause);
    this.clock.schedule(link.latencyMs, () => {
      if ('packet' in payload && !payload.packet.active()) return;
      const rx = this.clock.emit(ctx, { ...fields, kind: 'wire_rx', frameId: frame.id, linkId: link.id,
        deviceId: other.deviceId, interfaceId: other.interfaceId, explanation: 'The frame arrived at the peer after the link’s configured propagation delay.' }, tx);
      this.receive(other, frame, ctx, rx);
    });
  }

  private receive(port: Port, frame: Frame, ctx: Context, cause: number) {
    const device = port.device;
    if (device.type === 'switch') {
      const table = this.switches.get(device.id) ?? new Map<string, string>();
      this.switches.set(device.id, table);
      table.set(frame.source, port.interfaceId);
      const known = table.get(frame.destination);
      const outputs = device.interfaces.flatMap(candidate => {
        if (candidate.id === port.interfaceId || !candidate.enabled || (known && known !== candidate.id)) return [];
        const output = this.ports.get(portKey({ deviceId: device.id, interfaceId: candidate.id }))!;
        const link = this.links.get(portKey(output));
        return link?.link.enabled && link.other.port.enabled ? [output] : [];
      });
      const switched = this.clock.emit(ctx, { protocol: 'Ethernet', deviceId: device.id, frameId: frame.id,
        interfaceId: port.interfaceId, relatedInterfaceIds: outputs.map(output => output.interfaceId),
        summary: known ? `Forward on ${known}` : 'Flood eligible ports', explanation: 'The switch learned the source MAC on ingress and looked up the destination.',
        details: { learnedMac: frame.source, ingress: port.interfaceId, egress: known } }, cause);
      for (const output of outputs) this.transmit(output, frame, ctx, switched);
      return;
    }
    if (frame.destination !== port.port.mac && frame.destination !== broadcast) return;
    if ('arp' in frame.payload) {
      const arp = frame.payload.arp;
      if (cidr(port.port.ipv4)?.address !== arp.target) return;
      const key = this.arpKey(port, arp.sender);
      this.arp.set(key, { mac: frame.source, until: this.clock.time + arpLifetime });
      if (arp.type === 'request') {
        this.transmit(port, { id: ++this.frameId, source: port.port.mac, destination: frame.source,
          payload: { arp: { type: 'reply', sender: arp.target, target: arp.sender } } }, ctx, cause);
      } else {
        for (const receive of this.pendingArp.get(key) ?? []) receive(frame.source, cause);
      }
      return;
    }
    const packet = frame.payload.packet;
    if (device.interfaces.some(candidate => candidate.enabled && cidr(candidate.ipv4)?.address === packet.destination)) {
      packet.deliver(port, cause);
    } else if (device.type === 'router' && device.config.forwarding) {
      this.route(device, { ...packet, ttl: packet.ttl - 1 }, ctx, cause);
    } else {
      const drop = this.clock.emit(ctx, { protocol: 'IPv4', kind: 'drop', deviceId: device.id, interfaceId: port.interfaceId, summary: 'Forwarding unavailable',
        explanation: 'The destination is elsewhere and this device does not forward IPv4 datagrams.' }, cause);
      this.routerError(device, packet, ctx, drop, 3, 13);
    }
  }
}
