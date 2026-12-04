import { describe, expect, it } from 'vitest';
import { Lab, type HttpAction } from '../src/engine/lab';
import { interactionLab } from './browser-fixture';

function run(lab: Lab, action: HttpAction) {
  lab.start(action);
  let steps = 0;
  while (lab.busy && lab.advance() && ++steps < 10_000) {
    // Drain simulated work until the action resolves.
  }
  expect(lab.busy).toBe(false);
  return lab.outcome!;
}

describe('browser forms and redirects', () => {
  it.each([301, 302, 303, 307, 308])('applies the modeled POST redirect semantics for %i', status => {
    const { project, clientId, url } = interactionLab();
    const lab = new Lab(project);
    const body = 'note=Wind+%26+rain';
    const outcome = run(lab, { mode: 'browser', clientId, url: new URL(`/submit/${status}`, url).href,
      method: 'POST', body, formEncoded: true });
    const method = status <= 303 ? 'GET' : 'POST';
    expect(outcome.page?.title).toBe(`Received via ${status}`);
    expect(outcome.resources.map(row => [row.method, row.status, row.kind])).toEqual([
      ['POST', String(status), 'Redirect'], [method, '200', 'Document'],
    ]);
    const frames = lab.trace.filter(event => event.kind === 'wire_tx' && event.deviceId === clientId && event.protocol === 'HTTP');
    expect(frames[0].details).toMatchObject({ method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(frames[1].details).toMatchObject({ method, body: method === 'POST' ? body : '' });
    expect(frames[1].details?.headers).toHaveProperty('Host');
    if (method === 'POST') expect(frames[1].details?.headers).toHaveProperty(['Content-Type'], 'application/x-www-form-urlencoded');
    else expect(frames[1].details?.headers).not.toHaveProperty(['Content-Type']);
    expect(frames.map(frame => frame.requestId)).toEqual(outcome.resources.map(row => row.requestId));
  });

  it('keeps demo credentials on the same origin and strips them when the port changes', () => {
    const { project, clientId, url } = interactionLab();
    const lab = new Lab(project);
    const action = { mode: 'browser', clientId, credential: 'demo-reader' } as const;
    expect(run(lab, { ...action, url: new URL('/same-hop', url).href }).page?.title).toBe('Private readings');
    const before = lab.trace.length;
    const cross = run(lab, { ...action, url: new URL('/cross-hop', url).href });
    expect(cross.status).toBe(401);
    expect(new URL(cross.url).port).toBe('8080');
    expect(lab.trace.slice(before).find(event => event.summary === 'Follow redirect')?.details?.credentialsStripped).toBe(true);
    expect(JSON.stringify(lab.trace)).not.toContain('demo-reader');
  });

  it('keeps both hops visible when a loop returns to the same URL with another fragment', () => {
    const { project, clientId, url } = interactionLab();
    const lab = new Lab(project);
    const outcome = run(lab, { mode: 'browser', clientId, url: new URL('/loop/a', url).href });
    expect(outcome.error).toMatch(/redirect loop/);
    expect(outcome.resources.map(row => row.status)).toEqual(['302', '307']);
    expect(outcome.resources[1].error).toMatch(/redirect loop/);
    expect(lab.trace.some(event => event.summary.includes('#first'))).toBe(false);
  });

  it('retains the waterfall for a rejected redirect target, an unreachable target, and an overlong chain', () => {
    const { project, clientId, url } = interactionLab();
    const lab = new Lab(project);
    const action = { mode: 'browser', clientId } as const;
    const unsafe = run(lab, { ...action, url: new URL('/unsafe', url).href });
    expect(unsafe.error).toMatch(/Use an HTTP/);
    expect(unsafe.resources.map(row => row.status)).toEqual(['302']);
    const unreachable = run(lab, { ...action, url: new URL('/wrong-target', url).href });
    expect(unreachable.error).toMatch(/timed out/);
    expect(unreachable.resources.map(row => row.status)).toEqual(['302', '—']);
    const bounded = run(lab, { ...action, url: new URL('/limit/0', url).href });
    expect(bounded.error).toMatch(/redirect limit/);
    expect(bounded.resources).toHaveLength(8);
  });
});
