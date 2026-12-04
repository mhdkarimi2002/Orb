import { z } from 'zod';
import { ipv4 } from './ipv4';

export function normalizeDnsName(value: string) {
  return value.trim().toLowerCase().replace(/\.$/, '');
}

export function isDnsName(value: string) {
  return value.length <= 253 && value.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

const dnsName = z.string().max(254).transform(normalizeDnsName).refine(isDnsName, 'Use a DNS hostname');
const aName = z.string().min(1).max(253).regex(/^[a-z0-9.-]+$/i).transform(normalizeDnsName);
const ttl = z.int().min(0).max(86_400);

// Version 1 projects omit the type on A records.
export const dnsRecordSchema = z.discriminatedUnion('type', [
  z.object({ name: aName, type: z.literal('A').optional(), address: z.string().refine(value => ipv4(value) !== undefined, 'Use an IPv4 address'), ttl }),
  z.object({ name: dnsName, type: z.literal('CNAME'), target: dnsName, ttl }),
]);

export type DnsRecord = z.infer<typeof dnsRecordSchema>;
export type DnsType = 'A' | 'CNAME';
export type DnsAnswerRecord = { name: string; type: DnsType; value: string; ttl: number };

export function recordValue(record: DnsRecord) {
  return record.type === 'CNAME' ? record.target : record.address;
}
