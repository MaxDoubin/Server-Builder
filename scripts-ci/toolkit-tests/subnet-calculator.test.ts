import assert from "node:assert/strict";
import {
  calculate,
  classfulClass,
  classifyRange,
  formatCount,
  ipToString,
  maskToPrefix,
  parseInput,
  parseIpv4,
  prefixToMask,
  toBits,
} from "../../client/src/lib/toolkit/subnet-calculator.ts";

let checks = 0;
function eq<T>(actual: T, expected: T, message?: string): void {
  assert.deepEqual(actual, expected, message);
  checks += 1;
}

const ip = (s: string): number => {
  const v = parseIpv4(s);
  assert.notEqual(v, null, `${s} should parse`);
  return v as number;
};

/* ------------------------------------------------------- addresses and masks */

eq(parseIpv4("192.168.10.55"), 0xc0a80a37);
eq(parseIpv4("255.255.255.255"), 0xffffffff, "top bit set stays unsigned");
eq(parseIpv4("0.0.0.0"), 0);
eq(parseIpv4("256.0.0.1"), null);
eq(parseIpv4("1.2.3"), null);
eq(parseIpv4("1.2.3.4.5"), null);
eq(parseIpv4("010.0.0.1"), null, "a leading zero would be octal to inet_aton");
eq(parseIpv4("1.2.3.-4"), null);
eq(parseIpv4(""), null);
eq(ipToString(0xc0a80a37), "192.168.10.55");
eq(ipToString(0xffffffff), "255.255.255.255");
eq(toBits(0xc0a80a37), "11000000101010000000101000110111");
eq(toBits(0), "0".repeat(32));

eq(prefixToMask(0), 0, "/0 is the case where 32 - 0 would shift by 32");
eq(prefixToMask(1), 0x80000000);
eq(prefixToMask(24), 0xffffff00);
eq(prefixToMask(26), 0xffffffc0);
eq(prefixToMask(32), 0xffffffff);
for (let p = 0; p <= 32; p += 1) eq(maskToPrefix(prefixToMask(p)), p, `mask round trip /${p}`);
eq(maskToPrefix(ip("255.0.255.0")), null, "a mask is a run of ones then a run of zeros");
eq(maskToPrefix(ip("0.0.0.255")), null, "a wildcard is not a mask");

/* -------------------------------------------------------------- input forms */

eq(parseInput(""), { kind: "empty" });
eq(parseInput("192.168.10.55/26"), { kind: "ok", ip: ip("192.168.10.55"), prefix: 26 });
eq(parseInput("172.16.5.9 255.255.240.0"), { kind: "ok", ip: ip("172.16.5.9"), prefix: 20 });
eq(parseInput("172.16.5.9/255.255.240.0"), { kind: "ok", ip: ip("172.16.5.9"), prefix: 20 });
eq(parseInput("10.0.0.0/0"), { kind: "ok", ip: ip("10.0.0.0"), prefix: 0 });
eq(parseInput("10.0.0.0/33").kind, "error");
eq(parseInput("10.0.0.0/-1").kind, "error");
eq(parseInput("10.0.0.0/255.0.255.0").kind, "error");
eq(parseInput("10.0.0").kind, "hint");
eq(parseInput("10.0.0.1").kind, "hint");
eq(parseInput("10.0.0.1 /24 extra").kind, "error");

/* ------------------------------------------------------------ the arithmetic */

const c26 = calculate(ip("192.168.10.55"), 26);
eq(ipToString(c26.network), "192.168.10.0");
eq(ipToString(c26.broadcast as number), "192.168.10.63");
eq(ipToString(c26.first), "192.168.10.1");
eq(ipToString(c26.last), "192.168.10.62");
eq(ipToString(c26.mask), "255.255.255.192");
eq(ipToString(c26.wildcard), "0.0.0.63");
eq([c26.total, c26.usable], [64, 62]);
eq(c26.note, "");

const c24 = calculate(ip("10.1.2.3"), 24);
eq([c24.total, c24.usable], [256, 254]);
eq(ipToString(c24.broadcast as number), "10.1.2.255");

const c20 = calculate(ip("172.16.5.9"), 20);
eq(ipToString(c20.network), "172.16.0.0");
eq(ipToString(c20.broadcast as number), "172.16.15.255");
eq([c20.total, c20.usable], [4096, 4094]);

const c30 = calculate(ip("203.0.113.5"), 30);
eq([c30.total, c30.usable], [4, 2]);
eq([ipToString(c30.first), ipToString(c30.last)], ["203.0.113.5", "203.0.113.6"]);

// RFC 3021: both addresses of a /31 are hosts and there is no broadcast.
const c31 = calculate(ip("10.1.1.1"), 31);
eq(ipToString(c31.network), "10.1.1.0");
eq(c31.broadcast, null);
eq([ipToString(c31.first), ipToString(c31.last)], ["10.1.1.0", "10.1.1.1"]);
eq([c31.total, c31.usable], [2, 2]);
assert.match(c31.note, /RFC 3021/);
checks += 1;

// A /32 is one address, a host route.
const c32 = calculate(ip("8.8.8.8"), 32);
eq(c32.broadcast, null);
eq([c32.total, c32.usable], [1, 1]);
eq([ipToString(c32.first), ipToString(c32.last)], ["8.8.8.8", "8.8.8.8"]);

// /0 and /1 overflow an int32 in any shift-based implementation.
const c0 = calculate(ip("1.2.3.4"), 0);
eq(c0.total, 4294967296);
eq(c0.usable, 4294967294);
eq(ipToString(c0.mask), "0.0.0.0");
eq(ipToString(c0.wildcard), "255.255.255.255");
eq(ipToString(c0.broadcast as number), "255.255.255.255");
const c1 = calculate(ip("200.1.1.1"), 1);
eq(ipToString(c1.network), "128.0.0.0");
eq(ipToString(c1.broadcast as number), "255.255.255.255");
eq(c1.total, 2147483648);

// Every prefix: total is 2^(32 - p) and the block ends where the wildcard says.
for (let p = 0; p <= 30; p += 1) {
  const c = calculate(ip("201.202.203.204"), p);
  eq(c.total, 2 ** (32 - p), `total /${p}`);
  eq(c.usable, c.total - 2, `usable /${p}`);
  eq(((c.network | c.wildcard) >>> 0), c.broadcast, `broadcast /${p}`);
  eq(c.broadcast! - c.network + 1, c.total, `span /${p}`);
}

eq(formatCount(4294967296), "4,294,967,296");
eq(formatCount(62), "62");

/* ------------------------------------------------------ classes and registry */

eq(classfulClass(ip("10.0.0.1")).letter, "A");
eq(classfulClass(ip("127.255.255.255")).letter, "A");
eq(classfulClass(ip("128.0.0.0")).letter, "B");
eq(classfulClass(ip("191.255.0.0")).letter, "B");
eq(classfulClass(ip("192.0.0.0")).letter, "C");
eq(classfulClass(ip("224.0.0.1")).letter, "D");
eq(classfulClass(ip("240.0.0.1")).letter, "E");

eq(classifyRange(ip("10.20.30.40"))?.cidr, "10.0.0.0/8");
eq(classifyRange(ip("172.31.255.255"))?.cidr, "172.16.0.0/12");
eq(classifyRange(ip("172.32.0.0")), null);
eq(classifyRange(ip("192.0.2.77"))?.cidr, "192.0.2.0/24", "TEST-NET-1 wins over 192.0.0.0/24 only inside it");
eq(classifyRange(ip("192.0.0.9"))?.cidr, "192.0.0.0/24");
eq(classifyRange(ip("100.64.0.1"))?.cidr, "100.64.0.0/10");
eq(classifyRange(ip("169.254.1.1"))?.cidr, "169.254.0.0/16");
eq(classifyRange(ip("255.255.255.255"))?.cidr, "255.255.255.255/32", "the /32 beats the /4 around it");
eq(classifyRange(ip("255.255.255.254"))?.cidr, "240.0.0.0/4");
eq(classifyRange(ip("8.8.8.8")), null);

console.log(`${checks} assertions passed`);
