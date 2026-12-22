import { describe, expect, it } from "vitest";
import {
  assertSafeExternalUrl,
  isBlockedIp,
  safeFetchExternalUrl,
  type DnsResolver,
} from "../src/services/ssrf.js";

const publicDns: DnsResolver = async () => [{ address: "93.184.216.34", family: 4 }];

describe("SSRF protection", () => {
  it("blocks non-https schemes", async () => {
    for (const url of [
      "http://github.com/org/repo",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "git://github.com/org/repo",
      "ssh://git@github.com/org/repo",
    ]) {
      await expect(assertSafeExternalUrl(url, publicDns)).rejects.toMatchObject({
        status: 400,
        code: "SSRF_SCHEME_BLOCKED",
      });
    }
  });

  it("blocks embedded credentials", async () => {
    await expect(
      assertSafeExternalUrl("https://user:pass@github.com/org/repo", publicDns),
    ).rejects.toMatchObject({
      status: 400,
      code: "SSRF_CREDENTIALS_BLOCKED",
    });
  });

  it("blocks localhost and metadata hostnames", async () => {
    for (const url of [
      "https://localhost/api",
      "https://sub.localhost/api",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://metadata.goog/",
    ]) {
      await expect(assertSafeExternalUrl(url, publicDns)).rejects.toMatchObject({
        status: 400,
        code: "SSRF_HOST_BLOCKED",
      });
    }
  });

  it("blocks loopback, RFC1918, link-local, metadata, and IPv6 internal literals", async () => {
    for (const url of [
      "https://127.0.0.1/",
      "https://127.10.20.30/secret",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/internal",
      "https://172.16.0.1/internal",
      "https://192.168.1.1/admin",
      "https://0.0.0.0/",
      "https://[::1]/",
      "https://[fc00::1]/",
      "https://[fd12:3456::1]/",
      "https://[fe80::1]/",
      "https://[::ffff:127.0.0.1]/",
      "https://[::ffff:169.254.169.254]/",
    ]) {
      await expect(assertSafeExternalUrl(url, publicDns)).rejects.toMatchObject({
        status: 400,
        code: "SSRF_PRIVATE_IP_BLOCKED",
      });
    }
  });

  it("blocks hostnames whose DNS resolves to a private/metadata IP", async () => {
    const evilDns: DnsResolver = async () => [{ address: "169.254.169.254", family: 4 }];
    await expect(assertSafeExternalUrl("https://evil.example.com/", evilDns)).rejects.toMatchObject(
      {
        status: 400,
        code: "SSRF_PRIVATE_IP_BLOCKED",
      },
    );

    const mixedDns: DnsResolver = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "10.0.0.5", family: 4 },
    ];
    await expect(
      assertSafeExternalUrl("https://rebind.example.com/", mixedDns),
    ).rejects.toMatchObject({
      status: 400,
      code: "SSRF_PRIVATE_IP_BLOCKED",
    });
  });

  it("allows public HTTPS URLs", async () => {
    const parsed = await assertSafeExternalUrl(
      "https://github.com/modelcontextprotocol/servers",
      publicDns,
    );
    expect(parsed.hostname).toBe("github.com");
    expect(isBlockedIp("93.184.216.34")).toBe(false);
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("10.2.3.4")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
  });

  it("blocks redirects targeting internal hosts", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
      });

    await expect(
      safeFetchExternalUrl("https://example.com/start", {
        dnsResolver: publicDns,
        fetchImpl: mockFetch,
      }),
    ).rejects.toMatchObject({
      status: 400,
      code: "SSRF_SCHEME_BLOCKED",
    });
  });

  it("enforces max response size", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response("x".repeat(2048), {
        status: 200,
        headers: { "content-length": "2048" },
      });

    await expect(
      safeFetchExternalUrl("https://example.com/big", {
        dnsResolver: publicDns,
        fetchImpl: mockFetch,
        maxBytes: 1024,
      }),
    ).rejects.toMatchObject({
      status: 413,
      code: "REMOTE_PAYLOAD_TOO_LARGE",
    });
  });
});
