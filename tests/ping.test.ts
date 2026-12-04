import { describe, expect, it } from 'vitest';
import { Lab, type PingAction } from '../src/engine/lab';
import { preset } from '../src/models/presets';

function run(lab: Lab, action: PingAction) {
  lab.start(action);
  let steps = 0;
  while (lab.busy && lab.advance() && ++steps < 10_000) {
    // Drain simulated work until the action resolves.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

function routedPing(target = 'station.lab', overrides: Partial<PingAction> = {}) {
  const { project, clientId } = preset('routed');
  const action: PingAction = { mode: 'ping', clientId, target, count: 1, timeoutMs: 1000, ttl: 64, ...overrides };
  return { project, action };
}

describe('ICMP echo through the configured topology', () => {
  it('resolves a hostname over simulated DNS and reports cold and cached round-trip times', () => {
    const { project, action } = routedPing('station.lab', { count: 2 });
    const lab = new Lab(project);
    const outcome = run(lab, action);
    expect(outcome.ping?.address).toBe('10.0.1.20');
    expect(outcome.ping?.probes).toMatchObject([
      { status: 'reply', sequence: 1, from: '10.0.1.20', rttMs: 12 },
      { status: 'reply', sequence: 2, from: '10.0.1.20', rttMs: 6 },
    ]);
    const frames = lab.trace.filter(event => event.kind === 'wire_tx' && event.protocol === 'ICMP');
    const requests = frames.filter(event => event.summary === 'Echo Request');
    expect(requests.slice(0, 3).map(event => event.details?.ttl)).toEqual([64, 64, 63]);
    expect(requests[0].details?.sourceMac).not.toEqual(requests[2].details?.sourceMac);
    expect(frames.find(event => event.summary === 'Echo Reply')?.details).toMatchObject({ type: 0, code: 0, identifier: 1, sequence: 1 });
    expect(lab.trace.findIndex(event => event.protocol === 'DNS')).toBeLessThan(lab.trace.findIndex(event => event.summary === 'Echo Request'));
  });

  it('returns a Time Exceeded packet on the reverse path and does not reach the server', () => {
    const { project, action } = routedPing('10.0.1.20', { ttl: 1 });
    const lab = new Lab(project);
    const outcome = run(lab, action);
    expect(outcome.ping?.probes[0]).toMatchObject({ status: 'ttl-expired', reason: 'Time Exceeded from 10.0.0.1' });
    const errors = lab.trace.filter(event => event.kind === 'wire_tx' && event.summary === 'Time Exceeded');
    expect(errors).toHaveLength(2);
    expect(errors[0].details).toMatchObject({ type: 11, code: 0, sourceIp: '10.0.0.1', destinationIp: '10.0.0.2', originalDestination: '10.0.1.20' });
    expect(lab.trace.some(event => event.summary === 'Echo Reply')).toBe(false);
  });

  it('distinguishes local and router no-route errors from a timeout', () => {
    const { project, action } = routedPing('10.0.8.20');
    const lab = new Lab(project);
    expect(run(lab, action).ping?.probes[0]).toMatchObject({ status: 'unreachable', reason: 'Destination Unreachable from 10.0.0.1' });
    expect(lab.trace.find(event => event.kind === 'wire_tx' && event.summary === 'Destination Unreachable')?.details).toMatchObject({ type: 3, code: 0 });
    const client = project.devices.find(device => device.type === 'client')!;
    client.config.routes = [];
    const local = new Lab(project);
    expect(run(local, action).ping?.probes[0]).toMatchObject({ status: 'unreachable', reason: 'No IPv4 route to 10.0.8.20' });
    expect(local.trace.some(event => event.kind === 'wire_tx')).toBe(false);
  });

  it('uses a single deadline for the request and its reply', () => {
    const { project, action } = routedPing('10.0.1.20', { timeoutMs: 10 });
    const lab = new Lab(project);
    expect(run(lab, action).ping?.probes[0]).toMatchObject({ status: 'timeout' });
    expect(lab.trace.at(-1)?.timeMs).toBe(10);
    expect(lab.trace.some(event => event.summary === 'Generate Echo Reply')).toBe(true);
    expect(lab.trace.some(event => event.summary === 'Reply from 10.0.1.20')).toBe(false);
  });

  it('reports timeout if the router generates an error with no route back to the client', () => {
    const { project, action } = routedPing('10.0.1.20', { ttl: 1 });
    const router = project.devices.find(device => device.type === 'router')!;
    router.interfaces[0].ipv4 = '10.0.0.1/32';
    const lab = new Lab(project);
    expect(run(lab, action).ping?.probes[0].status).toBe('timeout');
    expect(lab.trace.some(event => event.summary === 'Time Exceeded could not be sent')).toBe(true);
  });
});
