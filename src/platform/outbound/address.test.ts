import { describe, expect, it } from "vitest";

import { isPublicAddress } from "./address";

describe("isPublicAddress", () => {
  it.each([
    ["IPv4", "8.8.8.8"],
    ["IPv4 just outside 172.16/12", "172.32.0.1"],
    ["IPv4 just outside CGNAT", "100.128.0.1"],
    ["IPv4 just outside 198.18/15", "198.20.0.1"],
    ["IPv4 below multicast", "223.255.255.255"],
    ["global unicast IPv6", "2606:4700:4700::1111"],
    ["bracketed IPv6", "[2a00:1450:4001::200e]"],
    ["mapped public IPv4", "::ffff:8.8.8.8"],
    ["mapped public IPv4 in hex", "::ffff:808:808"],
    ["NAT64 of a public IPv4", "64:ff9b::808:808"],
    ["6to4 of a public IPv4", "2002:808:808::1"],
    ["next to Azure WireServer", "168.63.129.17"],
    ["global unicast just past 3fff::/20", "3fff:1000::1"],
    ["global unicast just past ORCHIDv2", "2001:30::1"],
  ])("%s is public (%s)", (_, address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    ["this network", "0.0.0.0"],
    ["private 10/8", "10.0.0.1"],
    ["CGNAT", "100.64.0.1"],
    ["CGNAT upper edge", "100.127.255.255"],
    ["loopback", "127.0.0.1"],
    ["loopback range", "127.255.0.9"],
    ["link-local (cloud metadata)", "169.254.169.254"],
    ["private 172.16/12", "172.16.0.1"],
    ["private 172.16/12 upper edge", "172.31.255.255"],
    ["IETF protocol assignments", "192.0.0.8"],
    ["documentation 192.0.2/24", "192.0.2.1"],
    ["private 192.168/16", "192.168.1.1"],
    ["benchmarking", "198.19.255.255"],
    ["documentation 198.51.100/24", "198.51.100.7"],
    ["documentation 203.0.113/24", "203.0.113.9"],
    ["multicast", "239.255.255.250"],
    ["reserved 240/4", "240.0.0.1"],
    ["broadcast", "255.255.255.255"],
    ["IPv6 unspecified", "::"],
    ["IPv6 loopback", "::1"],
    ["IPv4-compatible", "::7f00:1"],
    ["unique local", "fd12:3456::1"],
    ["unique local fc00", "fc00::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 link-local with zone", "fe80::1%eth0"],
    ["IPv6 multicast", "ff02::1"],
    ["mapped private IPv4", "::ffff:10.0.0.1"],
    ["mapped loopback", "::ffff:127.0.0.1"],
    ["mapped loopback in hex", "::ffff:7f00:1"],
    ["NAT64 of a private IPv4", "64:ff9b::a00:1"],
    ["NAT64 local-use prefix", "64:ff9b:1::808:808"],
    ["6to4 of a private IPv4", "2002:a00:1::1"],
    ["6to4 of loopback", "2002:7f00:1::"],
    ["Teredo", "2001:0:4136:e378:8000:63bf:3fff:fdd2"],
    ["IPv6 documentation", "2001:db8::1"],
    ["IPv6 documentation (RFC 9637)", "3fff:fff::1"],
    ["IPv6 benchmarking", "2001:2:0:ffff::1"],
    ["ORCHID", "2001:1f::1"],
    ["ORCHIDv2", "2001:20::1"],
    ["ORCHIDv2 upper edge", "2001:2f:ffff::1"],
    ["Azure WireServer", "168.63.129.16"],
    ["a host name", "example.com"],
    ["an empty string", ""],
    ["an IPv4 shorthand", "127.1"],
  ])("%s is not public (%s)", (_, address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});