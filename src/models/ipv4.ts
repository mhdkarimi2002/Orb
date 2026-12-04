export function ipv4(value: string): number | undefined {
  const octets = value.split('.');
  if (octets.length !== 4 || octets.some(octet => !/^(0|[1-9]\d{0,2})$/.test(octet) || Number(octet) > 255)) {
    return undefined;
  }
  return octets.reduce((total, octet) => total * 256 + Number(octet), 0);
}

export function cidr(value: string) {
  const [address, bits, ...extra] = value.split('/');
  const ip = ipv4(address);
  if (ip === undefined || !/^(0|[1-9]\d?)$/.test(bits ?? '') || Number(bits) > 32 || extra.length) {
    return undefined;
  }
  const prefix = Number(bits);
  const size = 2 ** (32 - prefix);
  return { address, prefix, first: Math.floor(ip / size) * size, size };
}

export function contains(network: NonNullable<ReturnType<typeof cidr>>, address: string) {
  const ip = ipv4(address);
  return ip !== undefined && ip >= network.first && ip < network.first + network.size;
}
