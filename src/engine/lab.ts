import { isDnsName, normalizeDnsName, type DnsType } from '../models/dns';
import { ipv4 } from '../models/ipv4';
import { validPingSettings, validPingTarget, type PingSettings } from '../models/ping';
import { isImageAsset, type ImageAssetId } from '../models/images';
import { pageSchema, projectErrors, projectSchema, type Backend, type Device, type Endpoint, type Method, type Page, type Project } from '../models/project';
import { Clock, type Context, type TraceEvent } from './clock';
import { answerFromZone, cacheTtl, type DnsAnswer } from './dns';
import { DeliveryError, Network, type SendOptions } from './network';
import { mergePreviewStyles, parsePreviewStyles, type PreviewStyles } from './preview-styles';

type Client = Extract<Device, { type: 'client' }>;
type Server = Extract<Device, { type: 'server' }>;
type LoadBalancer = Extract<Device, { type: 'haproxy' }>;
type Proxy = Extract<Device, { type: 'nginx' }> | LoadBalancer;
type HttpInitiator = Client | Proxy;
type HttpService = Server | Proxy;
const idleTimeoutMs = 30_000;

function isProxyDevice(device: Device): device is Proxy {
  return device.type === 'nginx' || device.type === 'haproxy';
}

class UpstreamConnectError extends Error {
  constructor(message: string, readonly timedOut = false) { super(message); }
}

type Socket = { device: Device; address: string; port: number };
type Connection = { id: number; client: Socket; server: Socket & { device: HttpService }; tls: boolean };
type ConnectionUse = { id: number; reused: boolean };
type ApplicationResponse = { status: number; type: Endpoint['type']; body: string; headers: Record<string, string>; closeByServer?: boolean };
type Result = ApplicationResponse & { connection: ConnectionUse; receivedAt: number };
type RequestOptions = { method: Method; body: string; credential: string; host?: string; reuseConnection: boolean; formEncoded?: boolean };
type Exchange = {
  from: Device;
  source: string;
  destination: string;
  protocol: string;
  summary: string;
  fields?: Record<string, unknown>;
  options?: SendOptions;
};
type Arrival = { device: Device; cause: number };
type Flow<T> = Generator<Exchange | { waitMs: number; device: Device }, T, Arrival>;
type Resource = { url: string; kind: string; method: Method; requestId: number; start: number; end: number; status: string; error?: string; connection?: ConnectionUse };
type ResourceFetch = { response: Result; url: URL; row: Resource; credential: string } | { error: string };
type PageData = { url: string; value: unknown };

export type Outcome = {
  url: string;
  status?: number;
  error?: string;
  response?: Result;
  page?: Page;
  resources: Resource[];
  data: PageData[];
  actionData?: PageData;
  actionError?: string;
  styles: PreviewStyles;
  images: { requestId: number; asset: ImageAssetId }[];
  ping?: { target: string; address: string; probes: PingProbe[] };
  dns?: DnsLookup & { name: string; type: DnsType; requestId: number };
};
export type HttpAction = {
  clientId: string;
  url: string;
  mode: 'browser' | 'request' | 'browser-data';
  method?: Method;
  body?: string;
  credential?: string;
  host?: string;
  reuseConnection?: boolean;
  formEncoded?: boolean;
};

export type PingAction = PingSettings & { mode: 'ping'; clientId: string; target: string };
export type DnsAction = { mode: 'dns'; clientId: string; name: string; type: DnsType };
export type WaitAction = { mode: 'wait'; clientId: string; durationMs: number };
export type Action = HttpAction | PingAction | DnsAction | WaitAction;
type DnsLookup = { answer: DnsAnswer; source: 'cache' | 'resolver'; expiresMs?: number };
type PingProbe = {
  requestId: number;
  sequence: number;
} & (
  | { status: 'reply'; from: string; rttMs: number }
  | { status: DeliveryError['status']; reason: string }
);

function emptyOutcome(url: string): Outcome {
  return { url, resources: [], data: [], styles: {}, images: [] };
}

function browserAddress(input: string) {
  const address = input.trim();
  const authority = address.split(/[/?#]/, 1)[0];
  const [host, port, ...extra] = authority.split(':');
  const bare = !extra.length && isDnsName(normalizeDnsName(host)) &&
    (port === undefined || (host.includes('.') && /^[0-9]{1,5}$/.test(port)));
  return bare ? `https://${address}` : address;
}

function parseUrl(input: string, base?: URL) {
  const url = new URL(input, base);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hostname.startsWith('[') || url.port === '0') {
    throw new Error('Use an HTTP(S) URL with an IPv4 address or hostname and no embedded credentials.');
  }
  return url;
}

function tcpExchange(from: Socket, to: Socket, protocol: string, summary: string, fields: Record<string, unknown> = {}): Exchange {
  return { from: from.device, source: from.address, destination: to.address, protocol, summary,
    fields: { sourcePort: from.port, destinationPort: to.port, ...fields } };
}

function redirectKey(method: Method, url: URL) {
  return JSON.stringify([method, url.origin, url.pathname, url.search]);
}

function serverResponse(server: Server, url: URL, host: string, method: Method) {
  const matchingHost = (endpoint: Endpoint) => !endpoint.host || endpoint.host === host.toLowerCase();
  const byPath = server.config.endpoints.filter(endpoint => endpoint.path === url.pathname && matchingHost(endpoint))
    .sort((a, b) => Number(Boolean(b.host)) - Number(Boolean(a.host)));
  const endpoint = byPath.find(candidate => candidate.method === method) ??
    (method === 'HEAD' ? byPath.find(candidate => candidate.method === 'GET') : undefined);
  const allow = [...new Set(byPath.flatMap(item => item.method === 'GET' ? ['GET', 'HEAD'] : [item.method]))];
  return { endpoint, allow };
}

export class Lab {
  private clock = new Clock();
  private network: Network;
  private project: Project;
  private actionId = 0;
  private requestId = 0;
  private connectionId = 0;
  private idleConnections = new Map<string, { connection: Connection; cancelExpiry: () => void }>();
  private backendScores = new Map<string, number[]>();
  private lastCause = 0;
  private actionSteps = 0;
  private actionDeadline = 0;
  private dns = new Map<string, { answer: DnsAnswer; until: number }>();
  outcome?: Outcome;
  busy = false;

  constructor(project: Project) {
    this.project = projectSchema.parse(project);
    const errors = projectErrors(this.project);
    if (errors.length) throw new Error(errors[0]);
    this.network = new Network(this.project, this.clock);
  }

  get trace(): readonly TraceEvent[] { return this.clock.trace; }

  start(action: Action) {
    if (this.busy) throw new Error('Finish the current action first.');
    const client = this.project.devices.find(device => device.type === 'client' && device.id === action.clientId);
    if (client?.type !== 'client') throw new Error('Select a client.');
    if (this.trace.length >= 15_000 || this.connectionId >= 15_000) throw new Error('The run reached its storage limit. Reset the simulation.');
    if (action.mode === 'ping') {
      if (action.target.trim().length > 253) throw new Error('Ping: the target exceeds 253 characters.');
      if (!validPingSettings(action)) {
        throw new Error('Use 1–10 probes, a timeout of 1–10000 ms, and a TTL of 1–255.');
      }
    } else if (action.mode === 'dns') {
      if (!isDnsName(normalizeDnsName(action.name))) throw new Error('DNS: enter a valid hostname.');
    } else if (action.mode === 'wait') {
      if (!Number.isInteger(action.durationMs) || action.durationMs < 1 || action.durationMs > 86_400_000) {
        throw new Error('Advance simulated time by at most 24 hours per action.');
      }
    } else if (action.url.length > 2048 || (action.body?.length ?? 0) > 8192 ||
        (action.credential?.length ?? 0) > 512 || (action.host?.length ?? 0) > 253) {
      throw new Error('The URL, body, host or demo credential exceeds its size limit.');
    }
    const input = action.mode === 'ping' ? { ...action, target: action.target.trim() } : { ...action };
    const target = input.mode === 'ping' ? input.target
      : input.mode === 'dns' ? input.name
      : input.mode === 'wait' ? `Advance ${input.durationMs / 1000}s of simulated time` : input.url;
    const protocol = { browser: 'Browser', 'browser-data': 'Browser', request: 'Request', ping: 'ICMP', dns: 'DNS', wait: 'Simulation' }[input.mode];
    const ctx = { actionId: ++this.actionId };
    this.busy = true;
    this.outcome = undefined;
    this.actionSteps = 0;
    this.actionDeadline = this.clock.time + (input.mode === 'wait' ? input.durationMs : 180_000);
    this.clock.schedule(0, () => {
      this.lastCause = this.clock.emit(ctx, { protocol, deviceId: client.id,
        summary: target,
        explanation: input.mode === 'browser' ? 'The browser submitted this address for navigation.'
          : 'A new action was initiated in this client’s simulated network.',
        details: input.mode === 'browser' ? { address: target } : undefined,
      });
      const resume = (flow: Flow<Outcome>, item: IteratorResult<Exchange | { waitMs: number; device: Device }, Outcome>) => {
        if (item.done) {
          this.outcome = item.value;
          this.busy = false;
          return;
        }

        const { requestId, connectionId, parentConnectionId } = this.trace[this.lastCause - 1];
        const receive = (next: () => IteratorResult<Exchange | { waitMs: number; device: Device }, Outcome>, cause: number) => {
          if (!this.busy) return;
          this.lastCause = cause;
          this.clock.schedule(0, () => {
            try { resume(flow, next()); }
            catch (error) { this.finishError(target, ctx, error); }
          });
        };
        if ('waitMs' in item.value) {
          const { waitMs, device } = item.value;
          const cause = this.lastCause;
          this.clock.schedule(waitMs, () => receive(() => flow.next({ device, cause }), cause));
          return;
        }
        const { from, source, destination, protocol, summary, fields, options } = item.value;
        this.network.send(from, source, destination, { protocol, summary, fields }, { ...ctx, requestId, connectionId, parentConnectionId }, this.lastCause,
          (port, cause) => receive(() => flow.next({ device: port.device, cause }), cause),
          (error, cause) => receive(() => flow.throw(error), cause), options);
      };
      try {
        const flow = input.mode === 'ping' ? this.ping(client, input, ctx)
          : input.mode === 'dns' ? this.lookup(client, input, ctx)
          : input.mode === 'wait' ? this.wait(client, input.durationMs, ctx)
          : this.navigate(client, input, ctx);
        resume(flow, flow.next());
      } catch (error) {
        this.finishError(target, ctx, error);
      }
    });
  }

  advance() {
    if (!this.busy) return false;
    if (this.trace.length >= 15_000 || ++this.actionSteps > 30_000 || this.clock.time > this.actionDeadline) {
      this.clock.stop();
      this.idleConnections.clear();
      this.finishError('', { actionId: this.actionId }, new Error('The simulation reached its event or time limit. Reset to continue.'));
      return true;
    }
    return this.clock.advance();
  }

  private finishError(url: string, ctx: Context, error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.emit(ctx, 'Simulation', message, 'The action stopped at the failing stage.');
    this.outcome = { ...emptyOutcome(url), error: message };
    this.busy = false;
  }

  private emit(ctx: Context, protocol: string, summary: string, explanation: string, details?: Record<string, unknown>, deviceId?: string) {
    this.lastCause = this.clock.emit(ctx, { protocol, summary, explanation, details, deviceId }, this.lastCause);
  }

  private *wait(client: Client, durationMs: number, ctx: Context): Flow<Outcome> {
    yield { waitMs: durationMs, device: client };
    this.emit(ctx, 'Simulation', 'Clock advanced', 'Simulated time elapsed without sending any traffic.',
      { durationMs, timeMs: this.clock.time });
    return emptyOutcome('');
  }

  private *lookup(client: Client, action: DnsAction, ctx: Context): Flow<Outcome> {
    const name = normalizeDnsName(action.name);
    const requestId = ++this.requestId;
    this.emit({ ...ctx, requestId }, 'DNS', `Look up ${action.type} ${name}`,
      'The client checks its DNS cache before querying the configured resolver.', undefined, client.id);
    const result = yield* this.queryDns(client, name, action.type, { ...ctx, requestId });
    return { ...emptyOutcome(name), dns: { ...result, name, type: action.type, requestId } };
  }

  private *resolve(client: Client, hostname: string, ctx: Context): Flow<string> {
    if (ipv4(hostname) !== undefined) return hostname;
    const name = normalizeDnsName(hostname);
    const { answer } = yield* this.queryDns(client, name, 'A', ctx);
    if (answer.code !== 'NOERROR') {
      throw new Error(`DNS: ${answer.code} for ${name}${answer.diagnostic ? ` · ${answer.diagnostic}` : ''}`);
    }
    const address = answer.records.find(record => record.type === 'A')?.value;
    if (!address) throw new Error(`DNS: no IPv4 answer for ${name}`);
    return address;
  }

  private *queryDns(client: Client, name: string, type: DnsType, ctx: Context): Flow<DnsLookup> {
    const key = JSON.stringify([client.id, name, type]);
    const cached = this.dns.get(key);
    if (cached) {
      if (cached.until > this.clock.time) {
        this.emit(ctx, 'DNS', `Cache hit for ${name}`, 'The client reused an unexpired DNS answer.',
          { type, ...cached.answer, expiresMs: cached.until, remainingMs: cached.until - this.clock.time }, client.id);
        return { answer: cached.answer, source: 'cache', expiresMs: cached.until };
      }
      this.dns.delete(key);
      this.emit(ctx, 'DNS', `Cache expired for ${name}`, 'The simulated clock reached the cached answer’s expiry. The client must query again.',
        { type, expiresMs: cached.until, timeMs: this.clock.time }, client.id);
    }
    const resolver = client.config.resolver;
    if (!resolver) throw new Error('DNS: this client has no configured resolver.');
    const source = this.network.sourceAddress(client, resolver);
    if (!source) throw new Error(`DNS: no IPv4 route to resolver ${resolver}`);
    const sourcePort = 49_152 + (ctx.requestId ?? 0) % 16_384;
    const { device } = yield { from: client, source, destination: resolver, protocol: 'DNS', summary: `${type}? ${name}`,
      fields: { transport: 'UDP', sourcePort, destinationPort: 53, name, queryType: type } };
    if (device.type !== 'dns') throw new Error(`DNS: no UDP DNS service at ${resolver}`);
    const { aliases, ...answer } = answerFromZone(device.config.records, name, type);
    for (const alias of aliases) {
      this.emit(ctx, 'DNS', `Follow CNAME ${alias.name} → ${alias.value}`,
        'The resolver found an alias and continued the A lookup at its canonical name in the configured zone.', alias, device.id);
    }
    if (answer.diagnostic) {
      this.emit(ctx, 'DNS', answer.diagnostic, 'The resolver stopped following the alias chain.', { name, rcode: answer.code }, device.id);
    }
    const final = answer.records.find(record => record.type === type);
    const summary = answer.code !== 'NOERROR' ? `${answer.code} ${name}`
      : final ? `${name} = ${final.value}` : `NOERROR ${name} (no ${type} records)`;
    yield { from: device, source: resolver, destination: source, protocol: 'DNS', summary,
      fields: { transport: 'UDP', sourcePort: 53, destinationPort: sourcePort, name, queryType: type, answers: answer.records, rcode: answer.code } };
    const ttl = cacheTtl(answer);
    if (ttl === 0) {
      this.emit(ctx, 'DNS', 'Answer was not cached', 'This answer has no reusable time-to-live in the DNS model.',
        { name, type, rcode: answer.code }, client.id);
      return { answer, source: 'resolver' };
    }
    const until = this.clock.time + ttl * 1000;
    this.dns.set(key, { answer, until });
    this.emit(ctx, 'DNS', `Cache answer for ${name}`,
      'The answer stays available to this client until the shortest modeled TTL expires.',
      { type, ttl, expiresMs: until }, client.id);
    return { answer, source: 'resolver', expiresMs: until };
  }

  private *ping(client: Client, action: PingAction, ctx: Context): Flow<Outcome> {
    const { target, count, ttl, timeoutMs } = action;
    const name = normalizeDnsName(target);
    if (!validPingTarget(target)) {
      throw new Error('Ping: enter a valid IPv4 address or hostname.');
    }
    const resolution = { ...ctx, requestId: ++this.requestId };
    this.emit(resolution, 'ICMP', `Ping ${target}`, 'The client prepares sequential ICMP echo probes.', { count, ttl, timeoutMs }, client.id);
    const address = yield* this.resolve(client, name, resolution);
    const numeric = ipv4(address)!;
    if (numeric < 2 ** 24 || numeric >= 224 * 2 ** 24) {
      throw new Error('Ping: the destination must be a unicast IPv4 address.');
    }
    const source = this.network.sourceAddress(client, address);
    const probes: PingProbe[] = [];
    const identifier = ctx.actionId % 65_536;
    for (let sequence = 1; sequence <= count; sequence++) {
      const probe = { ...ctx, requestId: ++this.requestId };
      const started = this.clock.time;
      const fields = { code: 0, identifier, sequence };
      this.emit(probe, 'ICMP', `Send probe ${sequence}`, 'Round-trip timing starts before route and neighbor resolution for this probe.',
        { destination: address, ttl, timeoutMs, ...fields }, client.id);
      try {
        if (!source) throw new DeliveryError('unreachable', `No IPv4 route to ${address}`);
        const { device } = yield {
          from: client, source, destination: address, protocol: 'ICMP', summary: 'Echo Request', fields: { ...fields, type: 8 },
          options: { ttl, timeoutMs, reportIcmpErrors: true },
        };
        this.emit(probe, 'ICMP', 'Generate Echo Reply', 'The destination received the request and copied its identifier and sequence into the reply.',
          fields, device.id);
        yield {
          from: device, source: address, destination: source, protocol: 'ICMP', summary: 'Echo Reply', fields: { ...fields, type: 0 },
          options: { timeoutMs: timeoutMs - (this.clock.time - started) },
        };
        const rttMs = this.clock.time - started;
        probes.push({ requestId: probe.requestId, sequence, status: 'reply', from: address, rttMs });
        this.emit(probe, 'ICMP', `Reply from ${address}`, 'The matching echo reply reached the client before the probe deadline.',
          { rttMs, ...fields }, client.id);
      } catch (error) {
        if (!(error instanceof DeliveryError)) throw error;
        const reason = error.status === 'timeout' ? 'No echo reply before the probe deadline.' : error.message;
        probes.push({ requestId: probe.requestId, sequence, status: error.status, reason });
        const summary = { timeout: 'Request timed out', unreachable: 'Destination unreachable', 'ttl-expired': 'TTL expired in transit' }[error.status];
        this.emit(probe, 'ICMP', summary, reason, { from: error.origin, destination: address, ...fields }, client.id);
      }
      const remaining = 1000 - (this.clock.time - started);
      if (sequence < count && remaining > 0) yield { waitMs: remaining, device: client };
    }
    return { ...emptyOutcome(target), ping: { target, address, probes } };
  }

  private *openConnection(client: HttpInitiator, url: URL, source: string, address: string, ctx: Context): Flow<Connection> {
    const tls = url.protocol === 'https:';
    const port = Number(url.port || (tls ? 443 : 80));
    const connectionId = ++this.connectionId;
    const connectionCtx = { ...ctx, connectionId };
    const local = { device: client, address: source, port: 49_152 + (connectionId - 1) % 16_384 };
    this.emit(connectionCtx, 'TCP', 'SYN-SENT', 'The client opened a connection from an ephemeral port.',
      { source, sourcePort: local.port, destination: address, destinationPort: port }, client.id);
    // The remote device is identified when the initial SYN reaches the destination.
    const { device } = yield {
      from: client, source, destination: address, protocol: 'TCP', summary: 'SYN',
      fields: { sourcePort: local.port, destinationPort: port, flags: ['SYN'], seq: 1000 },
    };
    const remote = { device, address, port };
    const outbound = (protocol: string, summary: string, fields?: Record<string, unknown>) => tcpExchange(local, remote, protocol, summary, fields);
    const incoming = (protocol: string, summary: string, fields?: Record<string, unknown>) => tcpExchange(remote, local, protocol, summary, fields);
    const service = device.type === 'server' || isProxyDevice(device) ? device : undefined;
    const listener = service?.config.listeners.find(item => item.port === port && (!item.address || item.address === address));
    if (!service || !listener) {
      yield incoming('TCP', 'RST, ACK', { flags: ['RST', 'ACK'], ack: 1001 });
      throw new Error(`TCP: connection refused by ${address}:${port}`);
    }
    yield incoming('TCP', 'SYN, ACK', { flags: ['SYN', 'ACK'], seq: 2000, ack: 1001 });
    yield outbound('TCP', 'ACK', { flags: ['ACK'], seq: 1001, ack: 2001 });
    this.emit(connectionCtx, 'TCP', 'ESTABLISHED', 'The listener and client completed the three-way handshake.', undefined, device.id);

    if (tls) {
      yield outbound('TLS', 'ClientHello', { version: 'TLS 1.3 (modeled)', sni: ipv4(url.hostname) === undefined ? url.hostname : undefined });
      if (!listener.tls) throw new Error('TLS: this listener expects cleartext HTTP.');
      yield incoming('TLS', 'ServerHello + encrypted handshake', { version: 'TLS 1.3 (modeled)' });
      const issuerTrusted = client.type === 'client' && client.config.trust.includes(listener.tls.issuer);
      const identityMatches = listener.tls.names.includes(url.hostname.toLowerCase().replace(/\.$/, ''));
      this.emit(connectionCtx, 'TLS', 'Verify server identity', 'In this model the client checks the configured issuer and exact certificate identity.',
        { issuer: listener.tls.issuer, names: listener.tls.names, issuerTrusted, identityMatches }, client.id);
      if (!issuerTrusted) throw new Error(`TLS: untrusted issuer ${listener.tls.issuer}`);
      if (!identityMatches) throw new Error(`TLS: certificate does not match ${url.hostname}`);
      yield outbound('TLS', 'Encrypted Finished');
    } else if (listener.tls) {
      yield incoming('TCP', 'RST', { flags: ['RST'] });
      throw new Error('HTTP: this listener requires TLS.');
    }

    return { id: connectionId, client: local, server: { ...remote, device: service }, tls };
  }

  private retainConnection(key: string, connection: Connection, ctx: Context) {
    const parent = this.lastCause;
    const expiresMs = this.clock.time + idleTimeoutMs;
    const timerContext = { actionId: ctx.actionId, connectionId: connection.id, parentConnectionId: ctx.parentConnectionId };
    const cancelExpiry = this.clock.schedule(idleTimeoutMs, () => {
      this.idleConnections.delete(key);
      this.clock.emit(timerContext, { protocol: 'TCP', kind: 'timer', deviceId: connection.client.device.id,
        summary: 'Idle connection expired', explanation: `The model retired this connection after ${idleTimeoutMs / 1000} seconds without an HTTP exchange.`,
        details: { idleTimeoutMs, expiresMs } }, parent);
    });
    this.idleConnections.set(key, { connection, cancelExpiry });
    this.emit(ctx, 'HTTP', 'Keep connection open', 'The completed response allows another request to use this connection.',
      { idleTimeoutMs, expiresMs }, connection.client.device.id);
  }

  private *closeConnection(connection: Connection, byServer: boolean, ctx: Context): Flow<void> {
    const { client, server } = connection;
    const opener = byServer ? server : client;
    const peer = byServer ? client : server;
    this.emit(ctx, 'TCP', byServer ? 'Server closes connection' : 'Client closes connection',
      'The connection close option ends this connection after the delivered response.', undefined, opener.device.id);
    try {
      yield tcpExchange(opener, peer, 'TCP', 'FIN, ACK', { flags: ['FIN', 'ACK'] });
      yield tcpExchange(peer, opener, 'TCP', 'FIN, ACK', { flags: ['FIN', 'ACK'] });
      yield tcpExchange(opener, peer, 'TCP', 'ACK', { flags: ['ACK'] });
      this.emit(ctx, 'TCP', 'Connection closed', 'Both peers completed a modeled FIN exchange.', undefined, opener.device.id);
    } catch (error) {
      if (!(error instanceof DeliveryError)) throw error;
      this.emit(ctx, 'TCP', 'Close incomplete', 'The response had already arrived. The connection was discarded after teardown failed.',
        { error: error.message }, opener.device.id);
    }
  }

  private *request(client: HttpInitiator, url: URL, options: RequestOptions, ctx: Context, forwardedBy: readonly string[] = []): Flow<Result> {
    const { method, body, reuseConnection } = options;
    const target = url.pathname + url.search;
    const host = options.host || url.host;
    const requestHeaders: Record<string, string> = { Host: host };
    if (!reuseConnection) requestHeaders.Connection = 'close';
    if (options.formEncoded) requestHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
    if (body || ['POST', 'PUT', 'PATCH'].includes(method)) requestHeaders['Content-Length'] = String(new TextEncoder().encode(body).length);
    this.emit(ctx, 'HTTP', `${method} ${target}`, 'The client prepared an HTTP request. URL fragments remain in the browser.',
      { host, headers: requestHeaders }, client.id);
    const address = client.type === 'client' ? yield* this.resolve(client, url.hostname, ctx) : url.hostname;
    const source = this.network.sourceAddress(client, address);
    if (!source) throw new UpstreamConnectError(`IPv4: no route to ${address}`);

    const key = JSON.stringify([client.id, url.origin, host.toLowerCase(), source, address]);
    const idle = reuseConnection ? this.idleConnections.get(key) : undefined;
    if (idle) {
      idle.cancelExpiry();
      this.idleConnections.delete(key);
    }
    let connection = idle?.connection;
    if (!connection) {
      try {
        connection = yield* this.openConnection(client, url, source, address, ctx);
      } catch (error) {
        if (client.type === 'client') throw error;
        throw new UpstreamConnectError(
          error instanceof Error ? error.message : String(error), error instanceof DeliveryError && error.status === 'timeout',
        );
      }
    }
    const { server, client: local, tls } = connection;
    const device = server.device;
    const connectionCtx = { ...ctx, connectionId: connection.id };
    if (idle) {
      this.emit(connectionCtx, 'TCP', 'Reuse connection', 'An established connection to the same origin and resolved destination is available.',
        { origin: url.origin, source, sourcePort: local.port, destination: address, destinationPort: server.port, tls }, client.id);
    }
    try {
      yield tls ? tcpExchange(local, server, 'TLS', 'Encrypted application data')
        : tcpExchange(local, server, 'HTTP', `${method} ${target}`, { method, target, host, headers: requestHeaders, body });
    } catch (error) {
      this.emit(connectionCtx, 'TCP', 'Discard connection', 'The request could not be delivered and the connection is unavailable for reuse.',
        undefined, client.id);
      throw error;
    }
    const application = isProxyDevice(device)
      ? yield* this.proxyResponse(device, url, options, host, connectionCtx, forwardedBy)
      : yield* this.originResponse(device, url, options, host, connectionCtx);
    const { status, type, body: responseBody, headers, closeByServer } = application;
    if (!reuseConnection || closeByServer) headers.Connection = 'close';

    try {
      yield tls ? tcpExchange(server, local, 'TLS', 'Encrypted application data')
        : tcpExchange(server, local, 'HTTP', `HTTP/1.1 ${status}`, { status, headers, body: responseBody });
    } catch (error) {
      this.emit(connectionCtx, 'TCP', 'Discard connection', 'The response could not be delivered and the connection is unavailable for reuse.',
        undefined, client.id);
      throw error;
    }
    this.emit(connectionCtx, 'HTTP', `Response ${status}`, 'The response is available to the client after delivery.',
      { status, headers, body: responseBody }, client.id);
    const receivedAt = this.clock.time;
    if (headers.Connection === 'close') yield* this.closeConnection(connection, Boolean(closeByServer), connectionCtx);
    else this.retainConnection(key, connection, connectionCtx);
    return { status, headers, body: responseBody, type, receivedAt, connection: { id: connection.id, reused: Boolean(idle) } };
  }

  private *originResponse(device: Server, url: URL, options: RequestOptions, host: string, ctx: Context): Flow<ApplicationResponse> {
    const { method, credential } = options;
    this.emit(ctx, 'HTTP', 'Match endpoint', 'The server matched the HTTP Host, path and method to its configured endpoints.',
      { method, path: url.pathname, host }, device.id);
    const { endpoint, allow } = serverResponse(device, url, host.replace(/:\d+$/, ''), method);
    let status = endpoint?.status ?? (allow.length ? 405 : 404);
    let responseBody = endpoint?.body ?? (allow.length ? 'Method not allowed' : 'No route matches this path.');
    const headers: Record<string, string> = {};
    let type = endpoint?.type ?? 'text';
    if (!endpoint && allow.length) headers.Allow = allow.join(', ');
    if (endpoint?.access) {
      const access = endpoint.access;
      const identity = device.config.credentials.find(item => item.scheme === access.scheme && item.value === credential);
      this.emit(ctx, 'AuthN', identity ? 'Identity accepted' : 'Credential rejected', 'The server compared a synthetic credential with its configured identities.', { scheme: access.scheme }, device.id);
      if (!identity) {
        status = 401;
        responseBody = 'Authentication required';
        headers['WWW-Authenticate'] = access.scheme === 'Basic' ? 'Basic realm="Request Lab"' : access.scheme === 'Bearer' ? 'Bearer' : 'ApiKey';
      } else {
        const allowed = access.roles.length === 0 || access.roles.includes(identity.role);
        this.emit(ctx, 'AuthZ', allowed ? 'Access granted' : 'Access denied', 'The authenticated identity’s role was evaluated against the endpoint’s role list.', { role: identity.role, allowedRoles: access.roles }, device.id);
        if (!allowed) {
          status = 403;
          responseBody = 'Permission denied';
        }
      }
      if (status === 401 || status === 403) type = 'text';
    }
    if (endpoint?.location && [301, 302, 303, 307, 308].includes(status)) headers.Location = endpoint.location;
    if ([204, 205, 304].includes(status) || method === 'HEAD') responseBody = '';
    headers['Content-Type'] = { page: 'application/vnd.request-lab.page+json', text: 'text/plain', json: 'application/json',
      css: 'text/css', image: 'application/vnd.request-lab.image-id', script: 'application/javascript' }[type];
    if (method !== 'HEAD' && ![204, 304].includes(status)) headers['Content-Length'] = String(new TextEncoder().encode(responseBody).length);

    if (endpoint?.delayMs) {
      const delay = endpoint.delayMs;
      this.emit(ctx, 'HTTP', `Process response (${delay} ms)`, 'The endpoint’s configured processing delay contributes to response timing.', undefined, device.id);
      yield { waitMs: delay, device };
    }
    return { status, type, body: responseBody, headers, closeByServer: endpoint?.closeConnection };
  }

  private selectBackend(device: LoadBalancer, ctx: Context, exclude?: Backend): Backend | undefined {
    const { backends } = device.config;
    const scores = this.backendScores.get(device.id) ?? backends.map(() => 0);
    this.backendScores.set(device.id, scores);
    let totalWeight = 0;
    let selected = -1;
    for (const [index, backend] of backends.entries()) {
      const weight = backend.weight ?? 1;
      if (weight === 0 || backend === exclude) continue;
      totalWeight += weight;
      scores[index] += weight;
      if (selected === -1 || scores[index] > scores[selected]) selected = index;
    }
    if (selected === -1) return;
    scores[selected] -= totalWeight;
    const backend = backends[selected];
    this.emit(ctx, 'HAProxy', `Select backend ${backend.address}:${backend.port}`,
      'Weighted round robin selects a backend for this HTTP request.',
      { ...backend, weight: backend.weight ?? 1, strategy: 'round robin', position: selected + 1, totalBackends: backends.length }, device.id);
    return backend;
  }

  private *forwardRequest(device: Proxy, backend: Backend, url: URL, options: RequestOptions, host: string, ctx: Context,
    forwardedBy: readonly string[]): Flow<Result> {
    const { address, port } = backend;
    if (!address) throw new Error('No upstream IPv4 address is configured.');
    const upstream = new URL(`http://${address}:${port}/`);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const upstreamHost = device.type === 'nginx' && !device.config.preserveHost ? upstream.host : host;
    const reuseConnection = device.type === 'haproxy' || device.config.reuseUpstream;
    this.emit(ctx, 'Proxy', 'Forward to HTTP upstream',
      'The proxy sends the request on a separate cleartext HTTP connection.',
      { address, port, host: upstreamHost, method: options.method, path: url.pathname + url.search, reuseConnection }, device.id);
    const upstreamContext = { actionId: ctx.actionId, requestId: ctx.requestId, parentConnectionId: ctx.connectionId };
    return yield* this.request(device, upstream, { ...options, host: upstreamHost, reuseConnection }, upstreamContext, [...forwardedBy, device.id]);
  }

  private *balanceRequest(device: LoadBalancer, url: URL, options: RequestOptions, host: string, ctx: Context,
    forwardedBy: readonly string[]): Flow<Result> {
    let backend = this.selectBackend(device, ctx);
    if (!backend) throw new UpstreamConnectError('No HTTP backends are available.');
    const { retries, redispatch } = device.config;
    for (let attempt = 0; ; attempt++) {
      try {
        return yield* this.forwardRequest(device, backend, url, options, host, ctx, forwardedBy);
      } catch (error) {
        if (!(error instanceof UpstreamConnectError) || attempt >= retries) throw error;
        this.emit(ctx, 'HAProxy', 'Retry backend connection',
          'The connection failed before an HTTP request could be sent.',
          { attempt: attempt + 1, address: backend.address, port: backend.port, error: error.message }, device.id);
        if (redispatch && attempt + 1 === retries) backend = this.selectBackend(device, ctx, backend) ?? backend;
      }
    }
  }

  private *proxyResponse(device: Proxy, url: URL, options: RequestOptions, host: string, ctx: Context,
    forwardedBy: readonly string[]): Flow<ApplicationResponse> {
    try {
      if (forwardedBy.includes(device.id)) throw new Error(`The upstream route loops back to ${device.label}.`);
      const response = device.type === 'haproxy'
        ? yield* this.balanceRequest(device, url, options, host, ctx, forwardedBy)
        : yield* this.forwardRequest(device, device.config.upstream, url, options, host, ctx, forwardedBy);
      const { Connection: upstreamClose, ...headers } = response.headers;
      this.emit(ctx, 'Proxy', 'Relay upstream response',
        'The proxy returns the upstream response on the original client-side connection.',
        { status: response.status, upstreamConnectionId: response.connection.id, upstreamClose: Boolean(upstreamClose) }, device.id);
      return { status: response.status, type: response.type, body: response.body, headers };
    } catch (failure) {
      const error = failure instanceof Error ? failure.message : String(failure);
      const unavailable = device.type === 'haproxy' && failure instanceof UpstreamConnectError;
      const timedOut = (failure instanceof UpstreamConnectError && failure.timedOut) ||
        (failure instanceof DeliveryError && failure.status === 'timeout');
      const status = unavailable ? 503 : timedOut ? 504 : 502;
      this.emit(ctx, 'Proxy', 'Upstream request failed',
        `The proxy could not complete its upstream HTTP request and returns ${status} to the client.`, { error, status }, device.id);
      const body = unavailable ? 'Service Unavailable' : timedOut ? 'Gateway Timeout' : 'Bad Gateway';
      return { status, type: 'text', body: options.method === 'HEAD' ? '' : body, headers: { 'Content-Type': 'text/plain', 'Content-Length': String(body.length) } };
    }
  }

  private *fetchHttp(client: Client, target: string, initialOptions: RequestOptions, outcome: Outcome,
    kind: string, ctx: Context, follow: boolean, base?: URL): Flow<ResourceFetch> {
    const visited = new Set<string>();
    const document = kind === 'Document' || kind === 'Request';
    let options = initialOptions;
    for (let redirects = 0; ; redirects++) {
      const row: Resource = { url: target, kind, method: options.method, requestId: ++this.requestId,
        start: this.clock.time, end: this.clock.time, status: '—' };
      const requestCtx = { ...ctx, requestId: row.requestId };
      outcome.resources.push(row);
      try {
        const url = parseUrl(target, base);
        if (kind === 'Document' && redirects === 0) {
          this.emit(requestCtx, 'Browser', 'Parse address', 'The browser determines the hostname, protocol, port, and request path.',
            { url: url.href, hostname: url.hostname, protocol: url.protocol.slice(0, -1),
              port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)), path: url.pathname + url.search }, client.id);
        }
        if (base && redirects === 0 && url.origin !== base.origin) options = { ...options, credential: '' };
        row.url = url.href;
        if (document) outcome.url = row.url;
        visited.add(redirectKey(options.method, url));
        const response = yield* this.request(client, url, options, requestCtx);
        row.status = String(response.status);
        row.end = response.receivedAt;
        row.connection = response.connection;
        const location = response.headers.Location;
        if (!follow || !location) return { response, url, row, credential: options.credential };

        row.kind = 'Redirect';
        if (redirects >= 7) throw new Error('Browser: redirect limit reached.');
        const next = parseUrl(location, url);
        if (!location.includes('#')) next.hash = url.hash;
        const dropBody = (response.status === 303 && options.method !== 'HEAD') ||
          ([301, 302].includes(response.status) && options.method === 'POST');
        const nextMethod = dropBody ? 'GET' : options.method;
        if (visited.has(redirectKey(nextMethod, next))) throw new Error('Browser: redirect loop detected.');
        const sameOrigin = next.origin === url.origin;
        this.emit({ ...requestCtx, connectionId: response.connection.id }, 'Browser', 'Follow redirect',
          'The response Location determines the next simulated request.',
          { status: response.status, from: url.href, to: next.href, method: options.method, nextMethod,
            credentialsStripped: !sameOrigin && Boolean(options.credential) }, client.id);
        options = { ...options, method: nextMethod, body: dropBody ? '' : options.body,
          formEncoded: !dropBody && options.formEncoded, credential: sameOrigin ? options.credential : '' };
        target = next.href;
      } catch (failure) {
        const error = failure instanceof Error ? failure.message : String(failure);
        row.error = error;
        if (!row.connection) row.end = this.clock.time;
        this.emit(requestCtx, 'Browser', kind === 'Request' ? 'Request failed' : document ? 'Navigation failed' : 'Resource failed', error,
          { url: row.url, httpStatus: row.status === '—' ? undefined : row.status }, client.id);
        return { error };
      }
    }
  }

  private readResource(client: Client, kind: string, fetched: Exclude<ResourceFetch, { error: string }>, outcome: Outcome, ctx: Context) {
    const { response, url, row } = fetched;
    try {
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      const expectedType = kind === 'data' ? 'json' : kind;
      if (response.type !== expectedType) throw new Error(`Expected a ${expectedType} response, received ${response.type}.`);
      const resourceContext = { ...ctx, requestId: row.requestId, connectionId: response.connection.id };
      if (kind === 'data') {
        outcome.data.push({ url: url.href, value: JSON.parse(response.body) });
        this.emit(resourceContext, 'Browser', 'Read JSON data', 'The browser parses the response body as JSON.',
          { url: url.href, body: response.body }, client.id);
      } else if (kind === 'css') {
        outcome.styles = mergePreviewStyles(outcome.styles, parsePreviewStyles(response.body));
        this.emit(resourceContext, 'Browser', 'Apply stylesheet', 'The browser applies the supported styles to the preview.',
          { url: url.href }, client.id);
      } else if (kind === 'image') {
        const asset = response.body.trim();
        if (!isImageAsset(asset)) throw new Error('Image response does not name an approved raster asset.');
        outcome.images.push({ requestId: row.requestId, asset });
        this.emit(resourceContext, 'Browser', 'Load image', 'The browser loads the image named by the response.',
          { url: url.href, asset }, client.id);
      }
    } catch (failure) {
      row.error = failure instanceof Error ? failure.message : String(failure);
      this.emit({ ...ctx, requestId: row.requestId }, 'Browser', 'Resource failed', row.error,
        { url: row.url, httpStatus: row.status }, client.id);
    }
  }

  private *navigate(client: Client, action: HttpAction, ctx: Context): Flow<Outcome> {
    const target = action.mode === 'browser' ? browserAddress(action.url) : action.url;
    const outcome = emptyOutcome(target);
    const reuseConnection = action.reuseConnection ?? true;
    const options: RequestOptions = { method: action.method ?? 'GET', body: action.body ?? '', credential: action.credential ?? '',
      reuseConnection, host: action.mode === 'request' ? action.host : undefined, formEncoded: action.formEncoded };
    const mode = action.mode;
    const kind = { browser: 'Document', request: 'Request', 'browser-data': 'data' }[mode];
    const fetched = yield* this.fetchHttp(client, target, options, outcome, kind, ctx, mode !== 'request');
    if ('error' in fetched) {
      outcome.error = fetched.error;
      return outcome;
    }
    const { response, url, credential } = fetched;
    if (mode === 'browser-data') {
      this.readResource(client, 'data', fetched, outcome, ctx);
      outcome.error = fetched.row.error;
      return outcome;
    }
    outcome.status = response.status;
    outcome.response = response;
    if (mode !== 'browser' || response.type !== 'page' || response.status >= 400) return outcome;

    let document: unknown;
    try { document = JSON.parse(response.body); } catch { outcome.error = 'Browser: the page body is malformed JSON.'; }
    const parsed = pageSchema.safeParse(document);
    if (!parsed.success) {
      outcome.error ??= 'Browser: the document does not match the safe page schema.';
      fetched.row.error = outcome.error;
      this.emit({ ...ctx, requestId: fetched.row.requestId }, 'Browser', 'Navigation failed', outcome.error, { url: url.href }, client.id);
      return outcome;
    }
    outcome.page = parsed.data;
    const documentContext = { ...ctx, requestId: fetched.row.requestId, connectionId: response.connection.id };
    this.emit(documentContext, 'Browser', 'Parse document', 'The browser reads the page title, content, and resource declarations.',
      { url: url.href, title: parsed.data.title }, client.id);
    this.emit(documentContext, 'Browser', 'Discover page resources', 'The virtual browser discovered resources declared by the document.',
      { count: parsed.data.resources.length, resources: parsed.data.resources }, client.id);
    for (const resource of parsed.data.resources) {
      const resourceOptions: RequestOptions = { method: 'GET', body: '', reuseConnection, credential };
      const result = yield* this.fetchHttp(client, resource.url, resourceOptions, outcome, resource.kind, ctx, true, url);
      if (!('error' in result)) this.readResource(client, resource.kind, result, outcome, ctx);
    }
    const failed = outcome.resources.filter(resource => resource.error).length;
    this.emit(documentContext, 'Browser', failed ? 'Render partial preview' : 'Render preview',
      'The safe preview uses the document and its successfully processed resources.', { failed }, client.id);
    return outcome;
  }
}
