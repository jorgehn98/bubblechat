import { BlockList, isIP } from "node:net";

function blockList(family: "ipv4" | "ipv6", subnets: [string, number][]): BlockList {
  const list = new BlockList();
  for (const [network, prefix] of subnets) list.addSubnet(network, prefix, family);
  return list;
}

// Special-purpose and non-unicast IPv4 ranges (RFC 6890 and successors).
const nonPublicIpv4 = blockList("ipv4", [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
  ["168.63.129.16", 32], // Azure WireServer, reachable from every Azure VM
]);

// IPv6 is an allowlist: only global unicast counts as public, so new or obscure
// special ranges fail closed.
const globalUnicast = blockList("ipv6", [["2000::", 3]]);
const reservedInGlobal = blockList("ipv6", [
  ["2001:db8::", 32], // documentation
  ["2001::", 32], // Teredo: the real endpoint is hidden in the address
  ["2001:2::", 48], // benchmarking
  ["2001:10::", 28], // ORCHID
  ["2001:20::", 28], // ORCHIDv2
  ["3fff::", 20], // documentation (RFC 9637)
]);

// Forms that carry an IPv4 address; they are as public as the address they carry.
// `group` is the index of the first of the two 16-bit groups holding it.
const embeddedIpv4: { range: BlockList; group: number }[] = [
  { range: blockList("ipv6", [["::ffff:0:0", 96]]), group: 6 }, // IPv4-mapped
  { range: blockList("ipv6", [["64:ff9b::", 96]]), group: 6 }, // NAT64 well-known prefix
  { range: blockList("ipv6", [["2002::", 16]]), group: 1 }, // 6to4
];

const hexGroups = (part: string) => (part ? part.split(":").map((group) => Number.parseInt(group, 16)) : []);

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(address: string): number[] {
  // The WHATWG serialiser yields lowercase hex groups only, never a dotted IPv4 tail.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head = "", tail] = canonical.split("::");
  const left = hexGroups(head);
  const right = tail === undefined ? [] : hexGroups(tail);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

function isPublicIpv6(address: string): boolean {
  for (const { range, group } of embeddedIpv4) {
    if (!range.check(address, "ipv6")) continue;
    const groups = ipv6Groups(address);
    const high = groups[group] ?? 0;
    const low = groups[group + 1] ?? 0;
    return isPublicAddress(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  return globalUnicast.check(address, "ipv6") && !reservedInGlobal.check(address, "ipv6");
}

/**
 * Whether an IP address is reachable on the public internet. Accepts brackets
 * and a zone id (both stripped); anything that is not an IP address is not public.
 */
export function isPublicAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  switch (isIP(ip)) {
    case 4:
      return !nonPublicIpv4.check(ip, "ipv4");
    case 6:
      return isPublicIpv6(ip);
    default:
      return false;
  }
}
