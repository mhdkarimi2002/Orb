import { describe, expect, it } from 'vitest';
import { linuxDnsCommand, linuxPingCommand } from '../src/models/linux-commands';

describe('Linux command previews', () => {
  it('uses the ping probe settings and converts milliseconds to seconds', () => {
    const settings = { count: 3, timeoutMs: 1500, ttl: 7 };
    expect(linuxPingCommand(' digikala.com ', settings)).toBe('ping -4 -c 3 -W 1.5 -t 7 digikala.com');
    expect(linuxPingCommand('192.168.10.1', { ...settings, timeoutMs: 1 })).toBe('ping -4 -c 3 -W 0.001 -t 7 192.168.10.1');
    expect(linuxPingCommand('digikala.com', { ...settings, timeoutMs: 0 })).toBeUndefined();
    expect(linuxPingCommand('digikala.com; other', settings)).toBeUndefined();
  });

  it('uses the configured resolver and an absolute DNS name', () => {
    expect(linuxDnsCommand('172.20.30.53', ' WWW.Digikala.COM. ', 'CNAME')).toBe('dig @172.20.30.53 www.digikala.com. CNAME');
    expect(linuxDnsCommand('172.20.30.53', 'digikala.com', 'A')).toBe('dig @172.20.30.53 digikala.com. A');
    expect(linuxDnsCommand('', 'digikala.com', 'A')).toBeUndefined();
    expect(linuxDnsCommand('172.20.30.53', '+trace', 'A')).toBeUndefined();
  });
});
