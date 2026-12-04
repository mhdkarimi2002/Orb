import { preset } from '../src/models/presets';
import type { Endpoint, Method, Page } from '../src/models/project';

export function interactionLab() {
  const { project, clientId, url } = preset('direct');
  const server = project.devices.find(device => device.type === 'server')!;
  server.config.listeners.push({ port: 8080 });
  server.config.credentials = [{ scheme: 'Bearer', value: 'demo-reader', role: 'reader' }];

  const document = (path: string, title: string, page: Partial<Page> = {}, method: Method = 'GET'): Endpoint => ({
    method, path, status: 200, type: 'page', body: JSON.stringify({ title, text: '', ...page }),
  });
  const redirect = (path: string, status: number, location: string, method: Method = 'GET'): Endpoint =>
    ({ method, path, status, type: 'text', body: '', location });
  const access = { scheme: 'Bearer' as const, roles: ['reader'] };
  const alternate = new URL('/secret', url);
  alternate.port = '8080';
  server.config.endpoints.push(
    document('/interaction', 'Field notes', {
      form: { label: 'Search notes', action: '/search?discard=old#results', field: 'query', method: 'GET' },
      fetch: { label: 'Load latest reading', url: '/api/latest' },
    }),
    document('/search', 'Search results'),
    redirect('/api/latest', 302, '/api/current'),
    { method: 'GET', path: '/api/current', status: 200, type: 'json', body: '{"humidity":"45%"}' },
    { ...redirect('/same-hop', 302, '/secret'), access },
    { ...redirect('/cross-hop', 302, alternate.href), access },
    { ...document('/secret', 'Private readings'), access },
    redirect('/loop/a', 302, '/loop/b#second'),
    redirect('/loop/b', 307, '/loop/a#first'),
    redirect('/unsafe', 302, 'javascript:alert(1)'),
    redirect('/wrong-target', 302, 'http://10.0.0.99/missing'),
  );
  for (const status of [301, 302, 303, 307, 308]) {
    server.config.endpoints.push(
      document(`/form/${status}`, `Submit through ${status}`, {
        form: { label: 'Send note', action: `/submit/${status}`, field: 'note', method: 'POST' },
      }),
      redirect(`/submit/${status}`, status, `../complete/${status}`, 'POST'),
      document(`/complete/${status}`, `Received via ${status}`, {}, status <= 303 ? 'GET' : 'POST'),
    );
  }
  for (let i = 0; i < 9; i++) server.config.endpoints.push(redirect(`/limit/${i}`, 302, `/limit/${i + 1}`));
  return { project, clientId, url };
}
