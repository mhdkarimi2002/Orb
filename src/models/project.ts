import { z } from 'zod';
import { cidr, ipv4 } from './ipv4';
import { dnsRecordSchema } from './dns';

const id = z.string().min(1).max(64);
const ip = z.string().refine(value => ipv4(value) !== undefined, 'Use an IPv4 address');
const network = z.string().refine(value => Boolean(cidr(value)), 'Use IPv4/CIDR, e.g. 10.0.0.2/24');
const mac = z.string().regex(/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i).transform(value => value.toLowerCase());
const hostname = z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/i).transform(value => value.toLowerCase().replace(/\.$/, ''));
const short = z.string().max(512);
const delay = z.number().min(0).max(1_000);
const port = z.int().min(1).max(65_535);
export const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
export type Method = typeof methods[number];

const iface = z.object({ id, name: z.string().min(1).max(24), ipv4: network.or(z.literal('')), mac, enabled: z.boolean() });
const route = z.object({ network, via: ip });
const addressConfig = { routes: z.array(route).max(30) };
const endpoint = z.object({
  method: z.enum(methods),
  path: short.regex(/^\/[^?#]*$/),
  status: z.int().min(200).max(599),
  type: z.enum(['page', 'text', 'json', 'css', 'image', 'script']),
  body: z.string().max(8192),
  host: hostname.optional(),
  location: short.optional(),
  delayMs: delay.optional(),
  closeConnection: z.boolean().optional(),
  access: z.object({ scheme: z.enum(['Basic', 'Bearer', 'API key']), roles: z.array(short).max(12) }).optional(),
});
export const pageSchema = z.object({
  title: short,
  text: z.string().max(4096),
  resources: z.array(z.object({ url: short.min(1), kind: z.enum(['css', 'image', 'script', 'data']) })).max(12).default([]),
  links: z.array(z.object({ label: short, url: short })).max(12).default([]),
  form: z.object({ label: short, action: short, field: short.min(1), method: z.enum(['GET', 'POST']) }).optional(),
  fetch: z.object({ label: short.min(1), url: short.min(1) }).optional(),
});
const listener = z.object({
  port,
  address: ip.optional(),
  tls: z.object({ issuer: short.min(1), names: z.array(hostname).min(1).max(12) }).optional(),
});
const backend = z.object({ address: ip, port, weight: z.int().min(0).max(256).optional() });
const proxyConfig = { ...addressConfig, listeners: z.array(listener).max(12) };
const upstream = z.object({ address: ip.or(z.literal('')), port });
const nginxConfig = z.object({
  ...proxyConfig, upstream, preserveHost: z.boolean().default(false), reuseUpstream: z.boolean().default(false),
});
const base = {
  id, label: z.string().min(1).max(64),
  position: z.object({ x: z.number().min(-100_000).max(100_000), y: z.number().min(-100_000).max(100_000) }),
  interfaces: z.array(iface).min(1).max(12),
};
export const deviceSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('client'), config: z.object({ ...addressConfig, resolver: ip.or(z.literal('')), trust: z.array(short).max(12) }) }),
  z.object({ ...base, type: z.literal('switch'), config: z.object({}) }),
  z.object({ ...base, type: z.literal('router'), config: z.object({ ...addressConfig, forwarding: z.boolean() }) }),
  z.object({ ...base, type: z.literal('dns'), config: z.object({
    ...addressConfig,
    records: z.array(dnsRecordSchema).max(128),
  }) }),
  z.object({ ...base, type: z.literal('proxy'), config: z.object({ ...proxyConfig, upstream }) }),
  z.object({ ...base, type: z.literal('nginx'), config: nginxConfig }),
  z.object({ ...base, type: z.literal('haproxy'), config: z.object({
    ...proxyConfig, backends: z.array(backend).max(16), retries: z.int().min(0).max(5).default(3), redispatch: z.boolean().default(false),
  }) }),
  z.object({ ...base, type: z.literal('server'), config: z.object({
    ...addressConfig,
    listeners: z.array(listener).max(12),
    endpoints: z.array(endpoint).max(64),
    credentials: z.array(z.object({ scheme: z.enum(['Basic', 'Bearer', 'API key']), value: short, role: short })).max(32),
  }) }),
]).transform(device => device.type === 'proxy' ? {
  ...device, type: 'nginx' as const, config: { ...device.config, preserveHost: true, reuseUpstream: true },
} : device);
export type Device = z.infer<typeof deviceSchema>;
export type DeviceType = Device['type'];
export type Interface = z.infer<typeof iface>;
export type Page = z.infer<typeof pageSchema>;
export type Endpoint = z.infer<typeof endpoint>;
export type Listener = z.infer<typeof listener>;
export type Backend = z.infer<typeof backend>;

const side = z.enum(['left', 'right']);
export type PortSide = z.infer<typeof side>;
const ref = z.object({ deviceId: id, interfaceId: id, side: side.optional() });
export type PortRef = z.infer<typeof ref>;
export const linkSchema = z.object({ id, a: ref, b: ref, enabled: z.boolean(), latencyMs: delay });
export type Link = z.infer<typeof linkSchema>;
export const projectSchema = z.object({
  schemaVersion: z.literal(1), id, name: z.string().min(1).max(80), seed: z.int().min(0).max(4_294_967_295),
  devices: z.array(deviceSchema).max(60), links: z.array(linkSchema).max(120),
});
export type Project = z.infer<typeof projectSchema>;

export const deviceNames: Record<DeviceType, string> = {
  client: 'Client', switch: 'Switch', router: 'Router', dns: 'DNS server', server: 'Web server',
  nginx: 'NGINX', haproxy: 'HAProxy',
};

export function portKey(ref: PortRef) {
  return JSON.stringify([ref.deviceId, ref.interfaceId]);
}

export function getPort(project: Project, ref: PortRef) {
  return project.devices.find(device => device.id === ref.deviceId)?.interfaces.find(port => port.id === ref.interfaceId);
}

export function projectErrors(project: Project) {
  const errors = [];
  if (new Set(project.devices.map(device => device.id)).size !== project.devices.length) errors.push('Device IDs must be unique.');
  if (new Set(project.links.map(link => link.id)).size !== project.links.length) errors.push('Link IDs must be unique.');
  const usedPorts = new Set<string>();
  const components = new Map<string, Set<string>>();
  for (const device of project.devices) {
    if (new Set(device.interfaces.map(port => port.id)).size !== device.interfaces.length) {
      errors.push(`${device.label} has repeated interface IDs.`);
    }
    if (device.type === 'switch') components.set(device.id, new Set([device.id]));
  }
  for (const link of project.links) {
    const a = getPort(project, link.a);
    const b = getPort(project, link.b);
    if (!a || !b) errors.push(`Link ${link.id} references a missing interface.`);
    if (link.a.deviceId === link.b.deviceId) errors.push('Connect interfaces on different devices.');
    for (const endpoint of [link.a, link.b]) {
      const key = portKey(endpoint);
      if (usedPorts.has(key)) errors.push(`Interface ${endpoint.interfaceId} is connected more than once.`);
      usedPorts.add(key);
    }
    const groupA = components.get(link.a.deviceId);
    const groupB = components.get(link.b.deviceId);
    if (link.enabled && a?.enabled && b?.enabled && groupA && groupB) {
      if (groupA === groupB) errors.push('An enabled Ethernet switch loop requires spanning tree, which is outside this model.');
      else for (const member of groupB) {
        groupA.add(member);
        components.set(member, groupA);
      }
    }
  }
  return errors;
}

export function makeProject(name = 'Untitled lab'): Project {
  return { schemaVersion: 1, id: crypto.randomUUID(), name, seed: 1, devices: [], links: [] };
}

export function makeInterface(index: number, deviceId: string): Interface {
  const bytes = deviceId.replaceAll('-', '').slice(0, 8).match(/.{2}/g)?.join(':') ?? '00:00:00:00';
  return { id: `eth${index}`, name: `eth${index}`, ipv4: '', enabled: true, mac: `02:${bytes}:${index.toString(16).padStart(2, '0')}` };
}

export function makeDevice(type: DeviceType, position: Device['position'], label = deviceNames[type]): Device {
  const id = crypto.randomUUID();
  const count = type === 'switch' ? 4 : ['router', 'nginx', 'haproxy'].includes(type) ? 2 : 1;
  const base = { id, label, position, interfaces: Array.from({ length: count }, (_, index) => makeInterface(index, id)) };
  switch (type) {
    case 'client': return { ...base, type, config: { routes: [], resolver: '', trust: [] } };
    case 'switch': return { ...base, type, config: {} };
    case 'router': return { ...base, type, config: { routes: [], forwarding: true } };
    case 'dns': return { ...base, type, config: { routes: [], records: [] } };
    case 'nginx': return { ...base, type, config: { routes: [], listeners: [{ port: 80 }], upstream: { address: '', port: 80 }, preserveHost: false, reuseUpstream: false } };
    case 'haproxy': return { ...base, type, config: { routes: [], listeners: [{ port: 80 }], backends: [], retries: 3, redispatch: false } };
    case 'server': return { ...base, type, config: { routes: [], listeners: [{ port: 80 }], endpoints: [], credentials: [] } };
  }
}

export function makeLink(a: PortRef, b: PortRef): Link {
  return { id: crypto.randomUUID(), a, b, enabled: true, latencyMs: 1 };
}
