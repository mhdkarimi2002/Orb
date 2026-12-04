import { isDnsName, normalizeDnsName } from './dns';
import { ipv4 } from './ipv4';

export const pingLimits = { count: 10, timeoutMs: 10_000, ttl: 255 };

export type PingSettings = { count: number; timeoutMs: number; ttl: number };

export function validPingSettings(settings: PingSettings) {
  return Number.isInteger(settings.count) && settings.count >= 1 && settings.count <= pingLimits.count &&
    Number.isInteger(settings.timeoutMs) && settings.timeoutMs >= 1 && settings.timeoutMs <= pingLimits.timeoutMs &&
    Number.isInteger(settings.ttl) && settings.ttl >= 1 && settings.ttl <= pingLimits.ttl;
}

export function validPingTarget(target: string) {
  const name = normalizeDnsName(target);
  return target.trim().length <= 253 && isDnsName(name) && (!/^[0-9.]+$/.test(name) || ipv4(name) !== undefined);
}
