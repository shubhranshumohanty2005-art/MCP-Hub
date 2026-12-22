import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ApiError } from "../middleware/errorHandler.js";

export interface DnsAddress {
  address: string;
  family: number;
}

export type DnsResolver = (hostname: string) => Promise<DnsAddress[]>;

export const defaultDnsResolver: DnsResolver = async (hostname: string) => {
  return lookup(hostname, { all: true, verbatim: true });
};

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "ip6-localhost",
  "ip6-loopback",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = (num << 8) + octet;
  }
  return num >>> 0;
}

function inCidrV4(ipInt: number, base: string, prefixLen: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

export function isBlockedIpv4(ip: string): boolean {
  const ipInt = ipv4ToInt(ip);
  if (ipInt === null) return true;
  const blockedRanges: Array<[string, number]> = [
    ["0.0.0.0", 8], // Current network
    ["10.0.0.0", 8], // RFC1918 private
    ["100.64.0.0", 10], // Carrier-grade NAT
    ["127.0.0.0", 8], // Loopback
    ["169.254.0.0", 16], // Link-local & cloud metadata (169.254.169.254)
    ["172.16.0.0", 12], // RFC1918 private
    ["192.0.0.0", 24], // IETF protocol assignments
    ["192.0.2.0", 24], // TEST-NET-1
    ["192.168.0.0", 16], // RFC1918 private
    ["198.18.0.0", 15], // Benchmarking
    ["198.51.100.0", 24], // TEST-NET-2
    ["203.0.113.0", 24], // TEST-NET-3
    ["224.0.0.0", 4], // Multicast
    ["240.0.0.0", 4], // Reserved & broadcast
  ];
  return blockedRanges.some(([base, prefix]) => inCidrV4(ipInt, base, prefix));
}

function expandIpv6(ip: string): number[] | null {
  const cleaned = ip.split("%")[0] ?? "";
  // Handle embedded IPv4 tail (e.g., ::ffff:127.0.0.1)
  const lastColon = cleaned.lastIndexOf(":");
  let working = cleaned;
  if (lastColon !== -1 && cleaned.slice(lastColon + 1).includes(".")) {
    const v4Part = cleaned.slice(lastColon + 1);
    const v4Int = ipv4ToInt(v4Part);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    working = `${cleaned.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const sides = working.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (sides.length === 1 && missing !== 0) return null;
  if (sides.length === 2 && missing < 0) return null;

  const groups = [...left, ...Array<string>(Math.max(0, missing)).fill("0"), ...right];
  if (groups.length !== 8) return null;

  const nums: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

export function isBlockedIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // Unspecified ::
  if (groups.every((g) => g === 0)) return true;
  // Loopback ::1
  if (
    g0 === 0 &&
    g1 === 0 &&
    g2 === 0 &&
    g3 === 0 &&
    g4 === 0 &&
    g5 === 0 &&
    g6 === 0 &&
    g7 === 1
  ) {
    return true;
  }
  // IPv4-mapped ::ffff:a.b.c.d or IPv4-compatible ::a.b.c.d
  const isV4Mapped =
    g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0);
  if (isV4Mapped) {
    const mapped = `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
    return isBlockedIpv4(mapped);
  }
  // NAT64 64:ff9b::/96
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    const embedded = `${(g6 >>> 8) & 0xff}.${g6 & 0xff}.${(g7 >>> 8) & 0xff}.${g7 & 0xff}`;
    return isBlockedIpv4(embedded);
  }
  // Unique Local Addresses fc00::/7 (fc00..fdff)
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10 (fe80..febf)
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((g0 & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (g0 === 0x2001 && g1 === 0x0db8) return true;

  return false;
}

export function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isBlockedIpv4(ip);
  if (family === 6) return isBlockedIpv6(ip);
  return true;
}

export async function assertSafeExternalUrl(
  rawUrl: string,
  dnsResolver: DnsResolver = defaultDnsResolver,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ApiError(400, "SSRF_INVALID_URL", "Invalid URL syntax");
  }

  if (parsed.protocol !== "https:") {
    throw new ApiError(
      400,
      "SSRF_SCHEME_BLOCKED",
      `Only HTTPS URLs are permitted (received ${parsed.protocol})`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new ApiError(
      400,
      "SSRF_CREDENTIALS_BLOCKED",
      "URLs with embedded credentials are not allowed",
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    throw new ApiError(400, "SSRF_INVALID_HOST", "URL is missing a hostname");
  }

  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")) {
    throw new ApiError(400, "SSRF_HOST_BLOCKED", `Host "${hostname}" is not allowed`);
  }

  const ipFamily = isIP(hostname);
  if (ipFamily !== 0) {
    if (isBlockedIp(hostname)) {
      throw new ApiError(
        400,
        "SSRF_PRIVATE_IP_BLOCKED",
        `Connections to private, loopback, or link-local IP "${hostname}" are blocked`,
      );
    }
    return parsed;
  }

  let addresses: DnsAddress[];
  try {
    addresses = await dnsResolver(hostname);
  } catch {
    throw new ApiError(400, "SSRF_DNS_FAILED", `Failed to resolve hostname "${hostname}"`);
  }

  if (!addresses || addresses.length === 0) {
    throw new ApiError(
      400,
      "SSRF_DNS_FAILED",
      `Hostname "${hostname}" did not resolve to any address`,
    );
  }

  for (const entry of addresses) {
    if (isBlockedIp(entry.address)) {
      throw new ApiError(
        400,
        "SSRF_PRIVATE_IP_BLOCKED",
        `Hostname "${hostname}" resolved to blocked address ${entry.address}`,
      );
    }
  }

  return parsed;
}

export interface SafeFetchOptions {
  dnsResolver?: DnsResolver;
  fetchImpl?: typeof fetch;
  maxRedirects?: number;
  maxBytes?: number;
  timeoutMs?: number;
  method?: string;
}

export async function safeFetchExternalUrl(
  rawUrl: string,
  opts: SafeFetchOptions = {},
): Promise<{ finalUrl: string; status: number; body: Buffer }> {
  const dnsResolver = opts.dnsResolver ?? defaultDnsResolver;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const maxRedirects = opts.maxRedirects ?? 3;
  const maxBytes = opts.maxBytes ?? 1_048_576;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await assertSafeExternalUrl(currentUrl, dnsResolver);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetchImpl(validated.toString(), {
        method: opts.method ?? "GET",
        redirect: "manual",
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) {
          throw new ApiError(
            400,
            "SSRF_INVALID_REDIRECT",
            "Redirect response missing Location header",
          );
        }
        if (hop === maxRedirects) {
          throw new ApiError(400, "SSRF_TOO_MANY_REDIRECTS", "Exceeded maximum redirect hops");
        }
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      const contentLengthHeader = response.headers.get("content-length");
      if (contentLengthHeader) {
        const contentLength = Number(contentLengthHeader);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          throw new ApiError(413, "REMOTE_PAYLOAD_TOO_LARGE", "Remote response exceeds size limit");
        }
      }

      const reader = response.body?.getReader();
      const chunks: Buffer[] = [];
      let total = 0;
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBytes) {
              await reader.cancel();
              throw new ApiError(
                413,
                "REMOTE_PAYLOAD_TOO_LARGE",
                "Remote response exceeds size limit",
              );
            }
            chunks.push(Buffer.from(value));
          }
        }
      }

      return {
        finalUrl: validated.toString(),
        status: response.status,
        body: Buffer.concat(chunks),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new ApiError(400, "SSRF_TOO_MANY_REDIRECTS", "Exceeded maximum redirect hops");
}
