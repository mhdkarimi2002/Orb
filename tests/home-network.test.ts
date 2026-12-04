import { describe, expect, it } from 'vitest';
import { Lab } from '../src/engine/lab';
import { preset } from '../src/models/presets';
import { projectSchema } from '../src/models/project';

function navigate(lab: Lab, clientId: string, url: string) {
  lab.start({ clientId, mode: 'browser', url });
  while (lab.busy && lab.advance()) {
    // Drain scheduled traffic.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

describe('home network example', () => {
  it('resolves digikala.com and loads HTTPS through both routers', () => {
    const { project, clientId } = preset('home');
    const lab = new Lab(projectSchema.parse(JSON.parse(JSON.stringify(project))));
    const outcome = navigate(lab, clientId, 'digikala.com');
    expect(outcome).toMatchObject({ url: 'https://digikala.com/', status: 200, page: { title: 'DigiKala network demo' } });
    expect(outcome.data[0]?.value).toEqual({ catalog: ['Desk lamp', 'USB-C hub', 'Laptop stand'] });
    const syn = lab.trace.filter(event => event.kind === 'wire_tx' && event.summary === 'SYN' && event.connectionId === outcome.response?.connection.id);
    expect(syn.map(event => event.details?.ttl)).toEqual([64, 64, 63, 62, 62]);
    const routers = project.devices.filter(device => device.type === 'router');
    for (const router of routers) {
      expect(syn.some(event => event.deviceId === router.id)).toBe(true);
    }
    expect(lab.trace.some(event => event.kind === 'wire_tx' && event.summary === 'A? digikala.com')).toBe(true);
    expect(lab.trace.some(event => event.kind === 'wire_tx' && event.protocol === 'TLS' && event.details?.sni === 'digikala.com')).toBe(true);
  });

  it('terminates TLS and carries HTTP over a separate, correlated backend connection', () => {
    const { project, clientId } = preset('home');
    const proxy = project.devices.find(device => device.type === 'nginx')!;
    const server = project.devices.find(device => device.type === 'server')!;
    const frontend = project.links.find(link => link.b.deviceId === proxy.id)!;
    const backend = project.links.find(link => link.a.deviceId === proxy.id && link.b.deviceId === server.id)!;
    const lab = new Lab(project);
    expect(navigate(lab, clientId, 'digikala.com').status).toBe(200);

    const sent = lab.trace.filter(event => event.kind === 'wire_tx');
    expect(sent.some(event => event.linkId === frontend.id && event.protocol === 'HTTP')).toBe(false);
    expect(sent.some(event => event.linkId === backend.id && event.protocol === 'TLS')).toBe(false);
    const encrypted = sent.find(event => event.linkId === frontend.id && event.summary === 'Encrypted application data')!;
    const plaintext = sent.find(event => event.linkId === backend.id && event.summary === 'GET /')!;
    expect(plaintext).toMatchObject({
      actionId: encrypted.actionId, requestId: encrypted.requestId, parentConnectionId: encrypted.connectionId,
      details: { host: 'digikala.com', sourceIp: '172.20.40.1', destinationIp: '172.20.40.20' },
    });
    expect(plaintext.connectionId).not.toBe(encrypted.connectionId);
    expect(sent.find(event => event.linkId === backend.id && event.summary === 'HTTP/1.1 200')?.details?.body)
      .toContain('DigiKala network demo');
    expect(sent.filter(event => event.linkId === backend.id && event.summary === 'SYN')).toHaveLength(1);
  });

  it('returns 504 from NGINX when its upstream connection times out', () => {
    const { project, clientId } = preset('home');
    const proxy = project.devices.find(device => device.type === 'nginx')!;
    const backend = project.links.find(link => link.a.deviceId === proxy.id)!;
    backend.enabled = false;
    const lab = new Lab(project);
    const outcome = navigate(lab, clientId, 'digikala.com');
    expect(outcome).toMatchObject({ status: 504, response: { body: 'Gateway Timeout' } });
    expect(lab.trace.find(event => event.summary === 'Upstream request failed')?.details?.error).toMatch(/timed out/);
  });

  it('migrates a legacy proxy to NGINX with the old forwarding settings', () => {
    const { project, clientId } = preset('home');
    const proxy = project.devices.find(device => device.type === 'nginx')!;
    const legacy = { ...project, devices: project.devices.map(device => device.id === proxy.id ? { ...proxy, type: 'proxy' } : device) };
    const migrated = projectSchema.parse(legacy);
    expect(migrated.devices.find(device => device.id === proxy.id)).toMatchObject({
      type: 'nginx', config: { preserveHost: true, reuseUpstream: true },
    });
    expect(navigate(new Lab(migrated), clientId, 'digikala.com').status).toBe(200);
  });

  it('uses the upstream Host and closes upstream connections with default NGINX settings', () => {
    const { project, clientId } = preset('home');
    const proxy = project.devices.find(device => device.type === 'nginx')!;
    proxy.config.preserveHost = false;
    proxy.config.reuseUpstream = false;
    const lab = new Lab(project);
    expect(navigate(lab, clientId, 'digikala.com').status).toBe(200);
    const wire = lab.trace.filter(event => event.kind === 'wire_tx' && event.deviceId === proxy.id);
    const request = wire.find(event => event.summary === 'GET /')!;
    expect(request.details).toMatchObject({ host: '172.20.40.20', headers: { Connection: 'close' } });
    expect(wire.filter(event => event.summary === 'SYN')).toHaveLength(3);
    expect(lab.trace.filter(event => event.summary === 'Reuse connection' && event.deviceId === clientId)).toHaveLength(2);
  });

  it('rejects a forwarding loop through NGINX and HAProxy', () => {
    const { project, clientId } = preset('home');
    const proxy = project.devices.find(device => device.type === 'nginx');
    const server = project.devices.find(device => device.type === 'server');
    if (!proxy || !server) throw new Error('Expected the storefront proxy and server');

    proxy.config.listeners.push({ port: 80, address: '172.20.40.1' });
    project.devices = project.devices.map(device => device.id !== server.id ? device : {
      ...server, type: 'haproxy', config: {
        routes: [], listeners: [{ port: 80 }], backends: [{ address: '172.20.40.1', port: 80 }], retries: 3, redispatch: false,
      },
    });
    const loop = new Lab(project);
    expect(navigate(loop, clientId, 'digikala.com').status).toBe(502);
    expect(loop.trace.find(event => event.summary === 'Upstream request failed')?.details?.error)
      .toBe('The upstream route loops back to Storefront proxy.');
  });

  it('leaves DNS unresolved when the transit cable is disabled', () => {
    const { project, clientId } = preset('home');
    const routers = new Set(project.devices.filter(device => device.type === 'router').map(device => device.id));
    const transit = project.links.find(link => routers.has(link.a.deviceId) && routers.has(link.b.deviceId))!;
    transit.enabled = false;

    const lab = new Lab(project);
    expect(navigate(lab, clientId, 'digikala.com').error).toMatch(/DNS: timed out/);
    expect(lab.trace.some(event => event.linkId === transit.id && event.kind === 'drop')).toBe(true);
    expect(lab.trace.some(event => event.protocol === 'TCP' && event.kind === 'wire_tx')).toBe(false);
  });
});

describe('HAProxy load balancing example', () => {
  it('uses backend weights and skips backends with zero weight', () => {
    const { project, clientId, url } = preset('load-balancer');
    const haproxy = project.devices.find(device => device.type === 'haproxy')!;
    haproxy.config.backends[0].weight = 2;
    const weighted = new Lab(project);
    expect(Array.from({ length: 6 }, () => navigate(weighted, clientId, url).page?.title)).toEqual([
      'Served by Backend A', 'Served by Backend B', 'Served by Backend A',
      'Served by Backend A', 'Served by Backend B', 'Served by Backend A',
    ]);

    haproxy.config.backends[0].weight = 0;
    expect(navigate(new Lab(project), clientId, url).page?.title).toBe('Served by Backend B');
    haproxy.config.backends[1].weight = 0;
    expect(navigate(new Lab(project), clientId, url).status).toBe(503);
  });

  it('retries a failed connection and can use a different backend on its final attempt', () => {
    const { project, clientId, url } = preset('load-balancer');
    const haproxy = project.devices.find(device => device.type === 'haproxy')!;
    haproxy.config.backends[0].port = 8080;
    haproxy.config.retries = 2;
    const unavailable = new Lab(project);
    expect(navigate(unavailable, clientId, url).status).toBe(503);
    expect(unavailable.trace.filter(event => event.summary === 'Retry backend connection')).toHaveLength(2);

    haproxy.config.redispatch = true;
    const redispatched = new Lab(project);
    expect(navigate(redispatched, clientId, url).page?.title).toBe('Served by Backend B');
    expect(redispatched.trace.filter(event => event.summary === 'Forward to HTTP upstream').map(event => event.details?.port))
      .toEqual([8080, 8080, 80]);
  });
});
