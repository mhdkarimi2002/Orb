import { describe, expect, it } from 'vitest';
import { Lab, type Action } from '../src/engine/lab';
import { preset } from '../src/models/presets';

function run(lab: Lab, action: Action) {
  lab.start(action);
  let steps = 0;
  while (lab.busy && lab.advance() && ++steps < 10_000) {
    // Drain simulated work until the action resolves.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

describe('HTTP/1.1 connections', () => {
  it('uses one TCP and TLS handshake across a page and its same-origin resources', () => {
    const { project, clientId, url } = preset('routed');
    const lab = new Lab(project);
    const outcome = run(lab, { mode: 'browser', clientId, url });
    expect(outcome.resources.map(item => item.connection)).toEqual([
      { id: 1, reused: false }, { id: 1, reused: true }, { id: 1, reused: true }, { id: 1, reused: true },
    ]);
    expect(new Set(outcome.resources.map(item => item.requestId)).size).toBe(4);
    expect(lab.trace.filter(event => event.summary === 'SYN-SENT')).toHaveLength(1);
    expect(lab.trace.filter(event => event.kind === 'wire_tx' && event.deviceId === clientId && event.summary === 'ClientHello')).toHaveLength(1);
    for (const resource of outcome.resources) {
      expect(lab.trace.some(event => event.connectionId === 1 && event.requestId === resource.requestId && event.summary === 'Response 200')).toBe(true);
    }
    expect(lab.trace.filter(event => event.kind === 'wire_tx' && event.protocol === 'HTTP')).toHaveLength(0);
  });

  it('opens and closes separate connections when reuse is disabled', () => {
    const { project, clientId, url } = preset('direct');
    const lab = new Lab(project);
    const outcome = run(lab, { mode: 'browser', clientId, url, reuseConnection: false });
    expect(outcome.resources.map(item => item.connection)).toEqual(
      [1, 2, 3, 4].map(id => ({ id, reused: false })),
    );
    expect(outcome.response?.headers.Connection).toBe('close');
    expect(lab.trace.filter(event => event.summary === 'Connection closed')).toHaveLength(4);
    expect(lab.trace.find(event => event.kind === 'wire_tx' && event.summary === 'GET /')?.details?.headers).toMatchObject({ Connection: 'close' });
  });

  it('reuses across actions until the idle timer expires and refreshes the deadline on use', () => {
    const { project, clientId, url } = preset('routed');
    const lab = new Lab(project);
    const action = { mode: 'request', clientId, url } as const;
    expect(run(lab, action).response?.connection).toEqual({ id: 1, reused: false });
    run(lab, { mode: 'wait', clientId, durationMs: 20_000 });
    expect(run(lab, action).response?.connection).toEqual({ id: 1, reused: true });
    run(lab, { mode: 'wait', clientId, durationMs: 20_000 });
    expect(lab.trace.some(event => event.summary === 'Idle connection expired')).toBe(false);
    run(lab, { mode: 'wait', clientId, durationMs: 10_000 });
    expect(lab.trace.find(event => event.summary === 'Idle connection expired')).toMatchObject({ kind: 'timer', connectionId: 1 });
    expect(run(lab, action).response?.connection).toEqual({ id: 2, reused: false });
  });

  it('starts a new handshake after a server sends Connection: close', () => {
    const { project, clientId, url } = preset('direct');
    const server = project.devices.find(device => device.type === 'server')!;
    server.config.endpoints[0].closeConnection = true;
    const lab = new Lab(project);
    const outcome = run(lab, { mode: 'browser', clientId, url });
    expect(outcome.response?.headers.Connection).toBe('close');
    expect(outcome.resources.map(item => item.connection)).toEqual([
      { id: 1, reused: false }, { id: 2, reused: false }, { id: 2, reused: true }, { id: 2, reused: true },
    ]);
    const firstFin = lab.trace.find(event => event.kind === 'wire_tx' && event.summary === 'FIN, ACK');
    expect(firstFin?.deviceId).toBe(server.id);
    expect(outcome.resources[0].end).toBe(firstFin!.timeMs);
  });

  it('never shares a connection across destinations or virtual hosts', () => {
    const { project, clientId, url } = preset('direct');
    const client = project.devices.find(device => device.type === 'client')!;
    const server = project.devices.find(device => device.type === 'server')!;
    client.interfaces.push({ id: 'eth1', name: 'eth1', enabled: true, mac: '02:aa:01:00:00:01', ipv4: '10.0.1.2/24' });
    server.interfaces.push({ id: 'eth1', name: 'eth1', enabled: true, mac: '02:aa:01:00:00:02', ipv4: '10.0.1.20/24' });
    project.links.push({ id: 'second-cable', a: { deviceId: client.id, interfaceId: 'eth1' },
      b: { deviceId: server.id, interfaceId: 'eth1' }, enabled: true, latencyMs: 1 });
    const lab = new Lab(project);
    const action = { mode: 'request', clientId, url } as const;
    expect(run(lab, action).response?.connection).toEqual({ id: 1, reused: false });
    expect(run(lab, { ...action, url: 'http://10.0.1.20/' }).response?.connection).toEqual({ id: 2, reused: false });
    expect(run(lab, { ...action, host: 'different.lab' }).response?.connection).toEqual({ id: 3, reused: false });
    expect(run(lab, action).response?.connection).toEqual({ id: 1, reused: true });
  });
});
