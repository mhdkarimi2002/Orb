import { describe, expect, it } from 'vitest';
import { Lab, type Action } from '../src/engine/lab';
import { preset } from '../src/models/presets';
import { makeDevice, makeLink, makeProject, projectErrors, projectSchema, type Project } from '../src/models/project';

function run(lab: Lab, action: Action) {
  lab.start(action);
  let steps = 0;
  while (lab.busy && lab.advance() && ++steps < 10_000) {
    // Execute one scheduler task at a time.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

describe('configuration-driven requests', () => {
  it('loads a website over an independently constructed link and fails when that link is removed', () => {
    const project = makeProject();
    const client = makeDevice('client', { x: 0, y: 0 });
    const server = makeDevice('server', { x: 100, y: 0 });
    if (server.type !== 'server') throw new Error('Expected server');
    client.interfaces[0].ipv4 = '172.16.0.2/24';
    server.interfaces[0].ipv4 = '172.16.0.19/24';
    server.config.endpoints.push({ path: '/hello', method: 'GET', status: 200, type: 'text', body: 'Hello' });
    project.devices.push(client, server);
    project.links.push(makeLink({ deviceId: client.id, interfaceId: 'eth0' }, { deviceId: server.id, interfaceId: 'eth0' }));
    const action = { clientId: client.id, mode: 'request', url: 'http://172.16.0.19/hello?name=lab#local' } as const;

    const lab = new Lab(project);
    expect(run(lab, action).response?.body).toBe('Hello');
    expect(lab.trace.find(event => event.kind === 'wire_tx' && event.protocol === 'HTTP')?.details?.target).toBe('/hello?name=lab');
    const disconnected = new Lab({ ...project, links: [] });
    expect(run(disconnected, action).error).toMatch(/timed out/);
    expect(disconnected.trace.some(event => event.summary.includes('No active link'))).toBe(true);
    expect(disconnected.trace.some(event => event.kind === 'wire_tx' && event.protocol === 'HTTP')).toBe(false);
  });

  it('uses configured DNS, routes and TLS while keeping application data out of link captures', () => {
    const { project, clientId, url } = preset('routed');
    const lab = new Lab(project);
    const action = { clientId, url, mode: 'browser' } as const;
    const outcome = run(lab, action);
    expect(outcome.page?.title).toBe('Field Station');
    expect(outcome.data[0].value).toMatchObject({ temperature: '21 °C' });
    expect(outcome.resources.map(item => item.status)).toEqual(['200', '200', '200', '200']);
    const syns = lab.trace.filter(event => event.kind === 'wire_tx' && event.summary === 'SYN' && event.requestId === 1);
    expect(syns.map(event => event.details?.ttl)).toEqual([64, 64, 63]);
    expect(syns[0].details?.sourceMac).not.toEqual(syns[2].details?.sourceMac);
    expect(lab.trace.some(event => event.kind === 'wire_tx' && event.protocol === 'HTTP')).toBe(false);
    expect(lab.trace.some(event => event.summary === 'Encrypted application data')).toBe(true);
    const count = lab.trace.length;
    expect(run(lab, action).status).toBe(200);
    expect(lab.trace.slice(count).some(event => event.summary === 'Cache hit for station.lab')).toBe(true);

    const restored = new Lab(projectSchema.parse(JSON.parse(JSON.stringify(project))));
    run(restored, action);
    run(restored, action);
    expect(restored.trace).toEqual(lab.trace);
    for (const event of lab.trace) {
      expect(event.parentEventId ?? 0).toBeLessThan(event.id);
    }
  });

  it('fails on untrusted TLS identity, closed ports, and incorrect static routes', () => {
    const { project, clientId, url } = preset('routed');
    const client = project.devices.find(device => device.id === clientId);
    if (client?.type !== 'client') throw new Error('Expected client');
    client.config.trust = [];
    const lab = new Lab(project);
    const action = { clientId, url, mode: 'browser' } as const;
    expect(run(lab, action).error).toMatch(/untrusted issuer/);
    expect(lab.trace.some(event => event.summary === 'Encrypted application data')).toBe(false);
    expect(run(lab, { ...action, url: 'https://station.lab:444/' }).error).toMatch(/connection refused/);
    expect(lab.trace.some(event => event.summary === 'RST, ACK')).toBe(true);
    client.config.routes[0].via = '10.0.0.99';
    const broken = new Lab(project);
    expect(run(broken, action).error).toMatch(/TCP: timed out/);
    expect(broken.trace.some(event => event.summary === 'No ARP reply from 10.0.0.99')).toBe(true);
  });

  it('distinguishes authentication and authorization outcomes', () => {
    const { project, clientId, url } = preset('access');
    const lab = new Lab(project);
    const request = { clientId, url, mode: 'request' } as const;
    expect(run(lab, request).status).toBe(401);
    expect(run(lab, { ...request, credential: 'demo-viewer' }).status).toBe(403);
    expect(run(lab, { ...request, credential: 'demo-operator' }).status).toBe(200);
    expect(lab.trace.some(event => event.protocol === 'AuthN' && event.summary === 'Identity accepted')).toBe(true);
    expect(lab.trace.some(event => event.protocol === 'AuthZ' && event.summary === 'Access denied')).toBe(true);
  });

  it('reports unsupported page URLs and renders the other resources safely', () => {
    const { project, clientId, url } = preset('direct');
    const server = project.devices.find(device => device.type === 'server')!;
    const home = server.config.endpoints[0];
    const page = JSON.parse(home.body);
    page.resources.push({ url: 'http://[', kind: 'css' }, { url: 'javascript:alert(1)', kind: 'script' });
    home.body = JSON.stringify(page);
    const outcome = run(new Lab(project), { clientId, url, mode: 'browser' });
    expect(outcome.page?.title).toBe('Field Station');
    expect(outcome.resources.map(item => item.error).slice(-2)).toEqual(['Invalid URL', expect.stringContaining('HTTP(S)')]);
    expect(outcome.data).toHaveLength(1);
  });

  it('uses approved resource bodies and reports rejected CSS and unknown raster IDs as partial loads', () => {
    const { project, clientId, url } = preset('direct');
    const action = { clientId, url, mode: 'browser' } as const;
    const valid = run(new Lab(project), action);
    expect(valid.styles).toMatchObject({ body: { color: '#233948' }, img: { borderRadius: '8px' } });
    expect(valid.images).toEqual([{ requestId: 4, asset: 'weather-station' }]);

    const server = project.devices.find(device => device.type === 'server')!;
    const css = server.config.endpoints.find(endpoint => endpoint.type === 'css')!;
    const image = server.config.endpoints.find(endpoint => endpoint.type === 'image')!;
    css.body = 'body { color: #233948; background-color: url(https://outside.invalid/pixel); }';
    image.body = 'https://outside.invalid/image.png';
    const lab = new Lab(project);
    const partial = run(lab, action);
    expect(partial.page?.title).toBe('Field Station');
    expect(partial.styles).toEqual({});
    expect(partial.images).toEqual([]);
    expect(partial.resources.find(resource => resource.kind === 'css')).toMatchObject({
      status: '200', error: 'Unsupported value for CSS background-color.',
    });
    expect(partial.resources.find(resource => resource.kind === 'image')).toMatchObject({
      status: '200', error: 'Image response does not name an approved raster asset.',
    });
    expect(lab.trace.filter(event => event.summary === 'Resource failed').map(event => event.requestId)).toEqual([2, 4]);
    expect(lab.trace.at(-1)?.summary).toBe('Render partial preview');
  });

  it('refuses switched loops but permits a disabled cable in the same topology', () => {
    const project: Project = makeProject();
    const a = makeDevice('switch', { x: 0, y: 0 });
    const b = makeDevice('switch', { x: 50, y: 0 });
    project.devices.push(a, b);
    for (const port of ['eth0', 'eth1']) project.links.push(makeLink({ deviceId: a.id, interfaceId: port }, { deviceId: b.id, interfaceId: port }));
    expect(() => new Lab(project)).toThrow(/switch loop/);
    project.links[1].enabled = false;
    expect(projectErrors(project)).toEqual([]);
  });
});
