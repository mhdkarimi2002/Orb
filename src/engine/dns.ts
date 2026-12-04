import { recordValue, type DnsAnswerRecord, type DnsRecord, type DnsType } from '../models/dns';

export type DnsAnswer = {
  code: 'NOERROR' | 'NXDOMAIN' | 'SERVFAIL';
  records: DnsAnswerRecord[];
  diagnostic?: string;
};
type ZoneAnswer = DnsAnswer & { aliases: DnsAnswerRecord[] };

const maxAliases = 16;
const negativeTtl = 5;

export function answerFromZone(zone: DnsRecord[], name: string, type: DnsType): ZoneAnswer {
  const aliases: DnsAnswerRecord[] = [];
  const fail = (diagnostic: string): ZoneAnswer => ({ code: 'SERVFAIL', records: [], aliases, diagnostic });
  const visited = new Set<string>();
  let current = name;
  for (;;) {
    if (visited.has(current)) return fail(`CNAME loop at ${current}`);
    visited.add(current);
    const matches = zone.filter(record => record.name === current);
    if (!matches.length) {
      return { code: 'NXDOMAIN', records: aliases, aliases, diagnostic: aliases.length ? `CNAME target ${current} does not exist` : undefined };
    }
    const cname = matches.find(record => record.type === 'CNAME');
    if (!cname) {
      if (type === 'CNAME') return { code: 'NOERROR', records: [], aliases };
      const addresses = matches.map(record => ({ name: record.name, type: 'A' as const, value: recordValue(record), ttl: record.ttl }));
      return { code: 'NOERROR', records: [...aliases, ...addresses], aliases };
    }
    if (matches.length > 1) return fail(`Conflicting records at CNAME owner ${current}`);
    const alias: DnsAnswerRecord = { name: cname.name, type: 'CNAME', value: cname.target, ttl: cname.ttl };
    if (type === 'CNAME') return { code: 'NOERROR', records: [alias], aliases };
    if (aliases.length === maxAliases) return fail(`CNAME chain exceeds ${maxAliases} aliases`);
    aliases.push(alias);
    current = cname.target;
  }
}

export function cacheTtl(answer: DnsAnswer) {
  if (answer.code === 'NXDOMAIN') return Math.min(negativeTtl, ...answer.records.map(record => record.ttl));
  if (answer.code === 'NOERROR' && answer.records.length) return Math.min(...answer.records.map(record => record.ttl));
  return 0;
}
