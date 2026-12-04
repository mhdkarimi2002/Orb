import { isDnsName, normalizeDnsName, type DnsType } from './dns';
import { ipv4 } from './ipv4';
import { validPingSettings, validPingTarget, type PingSettings } from './ping';

export function linuxPingCommand(target: string, settings: PingSettings) {
  if (!validPingTarget(target) || !validPingSettings(settings)) return undefined;
  const { count, timeoutMs, ttl } = settings;
  return `ping -4 -c ${count} -W ${timeoutMs / 1000} -t ${ttl} ${target.trim()}`;
}

export function linuxDnsCommand(resolver: string, hostname: string, type: DnsType) {
  const name = normalizeDnsName(hostname);
  if (ipv4(resolver) === undefined || !isDnsName(name)) return undefined;
  return `dig @${resolver} ${name}. ${type}`;
}
