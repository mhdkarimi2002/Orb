import { makeDevice, makeLink, makeProject, type Device, type Endpoint, type Page, type Project } from './project';

export type Preset = 'home' | 'lifewebco' | 'web-flow' | 'direct' | 'switched' | 'routed-http' | 'routed' | 'load-balancer' | 'access';

export const presets: Record<Preset, string> = {
  home: 'Home network · digikala.com',
  lifewebco: 'lifewebco.com · NGINX + HAProxy',
  'web-flow': 'Full web request · lifewebco.com',
  direct: 'Direct HTTP',
  switched: 'Switched LAN',
  'routed-http': 'Routed HTTP website',
  routed: 'Routed HTTPS website',
  'load-balancer': 'HAProxy load balancing',
  access: 'Authentication and roles',
};

function connect(project: Project, a: Device, indexA: number, b: Device, indexB: number, latencyMs = 1) {
  const link = makeLink({ deviceId: a.id, interfaceId: a.interfaces[indexA].id }, { deviceId: b.id, interfaceId: b.interfaces[indexB].id });
  project.links.push({ ...link, latencyMs });
}

function homeNetwork(project: Project) {
  const pc = makeDevice('client', { x: 0, y: 30 }, 'Home PC');
  const lan = makeDevice('switch', { x: 195, y: 15 }, 'LAN switch');
  const homeRouter = makeDevice('router', { x: 390, y: 30 }, 'Home router');
  const provider = makeDevice('router', { x: 585, y: 30 }, 'Provider router');
  const services = makeDevice('switch', { x: 585, y: 215 }, 'Services switch');
  const dns = makeDevice('dns', { x: 390, y: 230 }, 'DNS resolver');
  const proxy = makeDevice('nginx', { x: 195, y: 220 }, 'Storefront proxy');
  const server = makeDevice('server', { x: 0, y: 230 }, 'Storefront server');
  if (pc.type !== 'client' || homeRouter.type !== 'router' || provider.type !== 'router' ||
      dns.type !== 'dns' || proxy.type !== 'nginx' || server.type !== 'server') throw new Error('Invalid home network device roles');

  pc.interfaces[0].ipv4 = '192.168.10.10/24';
  homeRouter.interfaces[0].ipv4 = '192.168.10.1/24';
  homeRouter.interfaces[1].ipv4 = '10.0.0.1/30';
  provider.interfaces[0].ipv4 = '10.0.0.2/30';
  provider.interfaces[1].ipv4 = '172.20.30.1/24';
  dns.interfaces[0].ipv4 = '172.20.30.53/24';
  proxy.interfaces[0].ipv4 = '172.20.30.20/24';
  proxy.interfaces[1].ipv4 = '172.20.40.1/24';
  server.interfaces[0].ipv4 = '172.20.40.20/24';

  pc.config.routes.push({ network: '0.0.0.0/0', via: '192.168.10.1' });
  homeRouter.config.routes.push({ network: '0.0.0.0/0', via: '10.0.0.2' });
  provider.config.routes.push({ network: '192.168.10.0/24', via: '10.0.0.1' });
  dns.config.routes.push({ network: '0.0.0.0/0', via: '172.20.30.1' });
  proxy.config.routes.push({ network: '0.0.0.0/0', via: '172.20.30.1' });
  proxy.config.upstream = { address: '172.20.40.20', port: 80 };
  proxy.config.preserveHost = true;
  proxy.config.reuseUpstream = true;
  pc.config.resolver = '172.20.30.53';
  pc.config.trust.push('Request Lab Demo CA');
  dns.config.records.push(
    { name: 'digikala.com', address: '172.20.30.20', ttl: 60 },
    { name: 'www.digikala.com', type: 'CNAME', target: 'digikala.com', ttl: 60 },
  );
  proxy.config.listeners = [
    { port: 80, address: '172.20.30.20' },
    { port: 443, address: '172.20.30.20', tls: { issuer: 'Request Lab Demo CA', names: ['digikala.com', 'www.digikala.com'] } },
  ];
  server.config.endpoints.push(
    { method: 'GET', path: '/', status: 200, type: 'page', body: JSON.stringify({
      title: 'DigiKala network demo',
      text: 'This simulated storefront uses a sample catalog served from the lab’s provider network.',
      resources: [{ url: '/store.css', kind: 'css' }, { url: '/api/catalog', kind: 'data' }],
      links: [{ url: '/about', label: 'About this lab' }],
      fetch: { label: 'Refresh catalog', url: '/api/catalog' },
    }) },
    { method: 'GET', path: '/store.css', status: 200, type: 'css',
      body: 'body { background-color: #edf6f6; color: #233948; } h1 { font-size: 30px; }' },
    { method: 'GET', path: '/api/catalog', status: 200, type: 'json', delayMs: 8,
      body: JSON.stringify({ catalog: ['Desk lamp', 'USB-C hub', 'Laptop stand'] }) },
    { method: 'GET', path: '/about', status: 200, type: 'page', body: JSON.stringify({
      title: 'About the network lab',
      text: 'The home PC reaches the simulated DNS resolver and storefront through two routers.',
      links: [{ url: '/', label: 'Back to the catalog' }],
    }) },
  );

  project.devices.push(pc, lan, homeRouter, provider, services, dns, proxy, server);
  connect(project, pc, 0, lan, 0);
  connect(project, lan, 1, homeRouter, 0);
  connect(project, homeRouter, 1, provider, 0, 12);
  connect(project, provider, 1, services, 0);
  connect(project, services, 1, dns, 0);
  connect(project, services, 2, proxy, 0);
  connect(project, proxy, 1, server, 0);
  return { project, clientId: pc.id, url: '' };
}

function attachBackends(project: Project, bridge: Device, backends: { server: Device; address: string }[],
  page: (backend: string) => Pick<Page, 'title' | 'text'> & Partial<Pick<Page, 'resources'>>, resources: Endpoint[] = []) {
  for (const [index, { server, address }] of backends.entries()) {
    if (server.type !== 'server') throw new Error('Invalid backend device role');
    server.interfaces[0].ipv4 = `${address}/24`;
    server.config.endpoints.push(
      { method: 'GET', path: '/', status: 200, type: 'page', body: JSON.stringify(page(server.label)) },
      ...resources.map(resource => ({ ...resource })),
    );
    project.devices.push(server);
    connect(project, bridge, index + 1, server, 0);
  }
  return backends.map(({ address }) => ({ address, port: 80 }));
}

function lifewebcoNetwork(project: Project, fullFlow: boolean) {
  const hostname = 'lifewebco.com';
  const issuer = 'Request Lab Demo CA';
  const frontendAddress = fullFlow ? '192.168.60.20' : '192.168.50.20';
  const resolverAddress = '192.168.50.53';
  const balancerAddress = '10.20.0.2';
  const client = makeDevice('client', { x: 0, y: 30 }, 'Workstation');
  const lan = makeDevice('switch', { x: 205, y: 15 }, 'LAN switch');
  const resolver = makeDevice('dns', { x: 0, y: 255 }, 'DNS resolver');
  const nginx = makeDevice('nginx', { x: fullFlow ? 615 : 410, y: 30 });
  const haproxy = makeDevice('haproxy', { x: 615, y: fullFlow ? 225 : 30 });
  const bridge = makeDevice('switch', { x: fullFlow ? 410 : 615, y: 215 }, 'Backend switch');
  if (client.type !== 'client' || resolver.type !== 'dns' || nginx.type !== 'nginx' || haproxy.type !== 'haproxy') {
    throw new Error('Invalid lifewebco.com lab device roles');
  }

  client.interfaces[0].ipv4 = '192.168.50.10/24';
  client.config.resolver = resolverAddress;
  client.config.trust = [issuer];
  resolver.interfaces[0].ipv4 = `${resolverAddress}/24`;
  resolver.config.records = [
    { name: hostname, address: frontendAddress, ttl: 60 },
    { name: `www.${hostname}`, type: 'CNAME', target: hostname, ttl: 60 },
  ];
  nginx.interfaces[0].ipv4 = `${frontendAddress}/24`;
  nginx.interfaces[1].ipv4 = '10.20.0.1/30';
  nginx.config.listeners = [{ address: frontendAddress, port: 443, tls: { issuer, names: [hostname, `www.${hostname}`] } }];
  nginx.config.upstream = { address: balancerAddress, port: 80 };
  nginx.config.preserveHost = true;
  haproxy.interfaces[0].ipv4 = `${balancerAddress}/30`;
  haproxy.interfaces[1].ipv4 = '10.20.1.1/24';
  haproxy.config.listeners = [{ address: balancerAddress, port: 80 }];

  project.devices.push(client, lan, resolver, nginx, haproxy, bridge);
  connect(project, client, 0, lan, 0);
  connect(project, lan, 1, resolver, 0);
  if (fullFlow) {
    const router = makeDevice('router', { x: 410, y: 30 }, 'Edge router');
    if (router.type !== 'router') throw new Error('Invalid edge router device role');
    router.interfaces[0].ipv4 = '192.168.50.1/24';
    router.interfaces[1].ipv4 = '192.168.60.1/24';
    client.config.routes = [{ network: '0.0.0.0/0', via: '192.168.50.1' }];
    nginx.config.routes = [{ network: '0.0.0.0/0', via: '192.168.60.1' }];
    project.devices.push(router);
    connect(project, lan, 2, router, 0);
    connect(project, router, 1, nginx, 0);
  } else {
    connect(project, lan, 2, nginx, 0);
  }
  connect(project, nginx, 1, haproxy, 0);
  connect(project, haproxy, 1, bridge, 0);
  const assets = fullFlow ? ([
    { method: 'GET', path: '/site.css', status: 200, type: 'css', body: 'body { background-color: #edf6f6; color: #233948; }' },
    { method: 'GET', path: '/station.png', status: 200, type: 'image', body: 'weather-station' },
    { method: 'GET', path: '/api/readings', status: 200, type: 'json', delayMs: 8,
      body: JSON.stringify({ temperature: '21 °C', humidity: '44%', station: 'north' }) },
  ] satisfies Endpoint[]) : [];
  haproxy.config.backends = attachBackends(project, bridge, [
    { server: makeDevice('server', { x: fullFlow ? 205 : 405, y: 175 }, 'Backend A'), address: '10.20.1.20' },
    { server: makeDevice('server', { x: fullFlow ? 205 : 405, y: 305 }, 'Backend B'), address: '10.20.1.21' },
  ], backend => ({
    title: `${hostname} · ${backend}`,
    text: fullFlow ? 'Station readings are loaded from the site API.' : 'Select Go again to see which server handles the next request.',
    resources: assets.map(asset => ({ url: asset.path, kind: asset.type === 'json' ? 'data' : asset.type })),
  }), assets);
  return { project, clientId: client.id, url: fullFlow ? '' : hostname };
}

function loadBalancer(project: Project) {
  const client = makeDevice('client', { x: 0, y: 120 }, 'Workstation');
  const haproxy = makeDevice('haproxy', { x: 205, y: 110 });
  const bridge = makeDevice('switch', { x: 410, y: 100 }, 'Backend switch');
  const backends = [
    { server: makeDevice('server', { x: 635, y: 40 }, 'Backend A'), address: '10.0.1.20' },
    { server: makeDevice('server', { x: 635, y: 200 }, 'Backend B'), address: '10.0.1.21' },
  ];
  if (haproxy.type !== 'haproxy') throw new Error('Invalid load balancer device role');

  const frontend = '10.0.0.10';
  client.interfaces[0].ipv4 = '10.0.0.2/24';
  haproxy.interfaces[0].ipv4 = `${frontend}/24`;
  haproxy.interfaces[1].ipv4 = '10.0.1.1/24';
  haproxy.config.listeners = [{ address: frontend, port: 80 }];

  project.devices.push(client, haproxy, bridge);
  connect(project, client, 0, haproxy, 0);
  connect(project, haproxy, 1, bridge, 0);
  haproxy.config.backends = attachBackends(project, bridge, backends, backend => ({
    title: `Served by ${backend}`,
    text: 'Select Go again to send another request to the same address.',
  }));
  return { project, clientId: client.id, url: `http://${frontend}/` };
}

export function preset(kind: Preset): { project: Project; url: string; clientId: string } {
  const project = makeProject(presets[kind]);
  if (kind === 'home') return homeNetwork(project);
  if (kind === 'lifewebco' || kind === 'web-flow') return lifewebcoNetwork(project, kind === 'web-flow');
  if (kind === 'load-balancer') return loadBalancer(project);
  const routed = kind === 'routed' || kind === 'routed-http';
  const client = makeDevice('client', { x: 10, y: 30 }, 'Workstation');
  const server = makeDevice('server', { x: routed ? 780 : kind === 'switched' ? 505 : 275, y: 30 }, 'Website');
  if (client.type !== 'client' || server.type !== 'server') throw new Error('Invalid preset roles');
  client.interfaces[0].ipv4 = '10.0.0.2/24';
  server.interfaces[0].ipv4 = routed ? '10.0.1.20/24' : '10.0.0.20/24';
  server.config.endpoints.push(
    { method: 'GET', path: '/', status: 200, type: 'page', body: JSON.stringify({
      title: 'Field Station',
      text: 'Readings from the lab’s weather instruments.',
      resources: [{ url: '/styles.css', kind: 'css' }, { url: '/api/readings', kind: 'data' }, { url: '/station.png', kind: 'image' }],
      links: [{ url: '/about', label: 'About the station' }],
      form: { label: 'Send a note', action: '/notes', field: 'note', method: 'POST' },
      fetch: { label: 'Refresh readings', url: '/api/readings' },
    }, null, 2) },
    { method: 'GET', path: '/styles.css', status: 200, type: 'css', body: 'body { color: #233948; background-color: #edf6f6; } h1 { font-size: 30px; } img { border-radius: 8px; }' },
    { method: 'GET', path: '/api/readings', status: 200, type: 'json', delayMs: 8, body: JSON.stringify({ temperature: '21 °C', humidity: '44%', wind: '7 km/h' }) },
    { method: 'GET', path: '/station.png', status: 200, type: 'image', body: 'weather-station' },
    { method: 'GET', path: '/about', status: 200, type: 'page', body: JSON.stringify({ title: 'About the station', text: 'The Field Station uses synthetic weather readings for this lab.', links: [{ url: '/', label: 'View readings' }] }) },
    { method: 'POST', path: '/notes', status: 201, type: 'page', body: JSON.stringify({ title: 'Note received', text: 'The simulated server accepted the form submission.', links: [{ url: '/', label: 'Return to the station' }] }) },
  );
  if (kind === 'access') {
    server.config.endpoints.push({ method: 'GET', path: '/api/private', status: 200, type: 'json', body: '{"station":"north"}',
      access: { scheme: 'Bearer', roles: ['operator'] } });
    server.config.credentials = [
      { scheme: 'Bearer', value: 'demo-viewer', role: 'viewer' },
      { scheme: 'Bearer', value: 'demo-operator', role: 'operator' },
    ];
  }
  project.devices.push(client, server);
  if (kind === 'switched' || routed) {
    const bridge = makeDevice('switch', { x: 255, y: 15 }, 'LAN switch');
    project.devices.push(bridge);
    connect(project, client, 0, bridge, 0);
    if (routed) {
      const router = makeDevice('router', { x: 520, y: 30 }, 'Edge router');
      const dns = makeDevice('dns', { x: 255, y: 252 }, 'LAN resolver');
      if (dns.type !== 'dns') throw new Error('Invalid preset roles');
      router.interfaces[0].ipv4 = '10.0.0.1/24';
      router.interfaces[1].ipv4 = '10.0.1.1/24';
      dns.interfaces[0].ipv4 = '10.0.0.53/24';
      dns.config.records.push({ name: 'station.lab', address: '10.0.1.20', ttl: 120 });
      client.config.resolver = '10.0.0.53';
      client.config.routes.push({ network: '0.0.0.0/0', via: '10.0.0.1' });
      server.config.routes.push({ network: '0.0.0.0/0', via: '10.0.1.1' });
      if (kind === 'routed') {
        client.config.trust.push('Lab Training CA');
        server.config.listeners = [{ port: 443, tls: { issuer: 'Lab Training CA', names: ['station.lab'] } }];
      }
      project.devices.push(router, dns);
      connect(project, bridge, 1, router, 0);
      connect(project, bridge, 2, dns, 0);
      connect(project, router, 1, server, 0);
    } else {
      connect(project, bridge, 1, server, 0);
    }
  } else {
    connect(project, client, 0, server, 0);
  }
  const url = routed ? `${kind === 'routed' ? 'https' : 'http'}://station.lab/`
    : `http://10.0.0.20/${kind === 'access' ? 'api/private' : ''}`;
  return { project, clientId: client.id, url };
}
