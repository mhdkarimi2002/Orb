import { describe, expect, it } from 'vitest';
import { Lab, type Action } from '../src/engine/lab';
import { preset } from '../src/models/presets';
import { projectSchema } from '../src/models/project';

function run(lab: Lab, action: Action) {
  lab.start(action);
  let steps = 0;
  while (lab.busy && lab.advance() && ++steps < 10_000) {
    // Drain simulated work until the action resolves.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

function dnsLab() {
  const { project, clientId, url } = preset('routed');
  const resolver = project.devices.find(device => device.type === 'dns')!;
  return { project, clientId, url, records: resolver.config.records };
}

describe('DNS aliases and modeled cache expiry', () => {
  it('returns the chain over UDP and expires the cached answer at its shortest TTL', () => {
    const { project, clientId, records } = dnsLab();
    records[0].ttl = 1;
    records.push(
      { type: 'CNAME', name: 'www.station.lab', target: 'alias.station.lab', ttl: 30 },
      { type: 'CNAME', name: 'alias.station.lab', target: 'station.lab', ttl: 2 },
    );
    const lab = new Lab(project);
    const action = { mode: 'dns', clientId, name: 'WWW.Station.Lab.', type: 'A' } as const;

    const first = run(lab, action).dns!;
    expect(first.source).toBe('resolver');
    expect(first.answer.records).toEqual([
      { type: 'CNAME', name: 'www.station.lab', value: 'alias.station.lab', ttl: 30 },
      { type: 'CNAME', name: 'alias.station.lab', value: 'station.lab', ttl: 2 },
      { type: 'A', name: 'station.lab', value: '10.0.1.20', ttl: 1 },
    ]);
    const wire = lab.trace.find(event => event.kind === 'wire_tx' && event.protocol === 'DNS' && event.summary.includes(' = '));
    expect(wire?.details).toMatchObject({ transport: 'UDP', queryType: 'A', answers: first.answer.records });

    const beforeHit = lab.trace.length;
    expect(run(lab, action).dns).toMatchObject({ source: 'cache', expiresMs: first.expiresMs });
    expect(lab.trace.slice(beforeHit).some(event => event.kind === 'wire_tx')).toBe(false);
    run(lab, { mode: 'wait', clientId, durationMs: 1000 });
    expect(lab.trace.at(-1)?.timeMs).toBe(first.expiresMs);
    const beforeMiss = lab.trace.length;
    const fresh = run(lab, action).dns!;
    expect(fresh.source).toBe('resolver');
    expect(fresh.expiresMs).toBeGreaterThan(first.expiresMs!);
    expect(lab.trace.slice(beforeMiss).some(event => event.summary === 'Cache expired for www.station.lab')).toBe(true);
    expect(lab.trace.slice(beforeMiss).some(event => event.kind === 'wire_tx' && event.summary === 'A? www.station.lab')).toBe(true);
  });

  it('stops direct CNAME queries at the first alias and diagnoses cycles and dangling targets', () => {
    const { project, clientId, records } = dnsLab();
    records.push(
      { type: 'CNAME', name: 'loop.lab', target: 'other.lab', ttl: 20 },
      { type: 'CNAME', name: 'other.lab', target: 'loop.lab', ttl: 20 },
      { type: 'CNAME', name: 'dangling.lab', target: 'missing.lab', ttl: 3 },
    );
    const lab = new Lab(project);
    const query = { mode: 'dns', clientId, name: 'loop.lab', type: 'CNAME' } as const;
    expect(run(lab, query).dns?.answer).toMatchObject({
      code: 'NOERROR', records: [{ type: 'CNAME', value: 'other.lab' }],
    });
    expect(run(lab, { ...query, type: 'A' }).dns?.answer).toMatchObject({
      code: 'SERVFAIL', records: [], diagnostic: 'CNAME loop at loop.lab',
    });
    expect(run(lab, { ...query, type: 'A' }).dns?.source).toBe('resolver');
    const dangling = { ...query, name: 'dangling.lab', type: 'A' } as const;
    expect(run(lab, dangling).dns?.answer).toMatchObject({
      code: 'NXDOMAIN', diagnostic: 'CNAME target missing.lab does not exist', records: [{ type: 'CNAME', value: 'missing.lab' }],
    });
    expect(run(lab, dangling).dns?.source).toBe('cache');
    run(lab, { mode: 'wait', clientId, durationMs: 3000 });
    expect(run(lab, dangling).dns?.source).toBe('resolver');
    expect(run(lab, { ...query, name: 'station.lab' }).dns?.answer).toEqual({ code: 'NOERROR', records: [] });
  });

  it('uses the alias IPv4 answer without changing the browser hostname', () => {
    const { project, clientId, records, url } = dnsLab();
    records[0].name = 'origin.station.lab';
    records.push({ type: 'CNAME', name: 'station.lab', target: 'origin.station.lab', ttl: 60 });
    const restored = projectSchema.parse(JSON.parse(JSON.stringify(project)));
    const legacy = restored.devices.find(device => device.type === 'dns')!.config.records[0];
    expect(legacy.type).toBeUndefined();
    const lab = new Lab(restored);
    expect(run(lab, { mode: 'browser', clientId, url }).page?.title).toBe('Field Station');
    expect(lab.trace.some(event => event.protocol === 'TLS' && event.details?.sni === 'station.lab')).toBe(true);
    expect(lab.trace.some(event => event.protocol === 'TCP' && event.details?.destinationIp === '10.0.1.20')).toBe(true);
  });

  it('does not cache TTL zero answers', () => {
    const { project, clientId, records } = dnsLab();
    records.push({ type: 'CNAME', name: 'fresh.lab', target: 'station.lab', ttl: 0 });
    const lab = new Lab(project);
    const query = { mode: 'dns', clientId, name: 'fresh.lab', type: 'A' } as const;
    expect(run(lab, query).dns).toMatchObject({ source: 'resolver' });
    expect(run(lab, query).dns?.expiresMs).toBeUndefined();
    expect(lab.trace.filter(event => event.kind === 'wire_tx' && event.deviceId === clientId && event.summary === 'A? fresh.lab')).toHaveLength(2);
  });
});
