export interface SsrfValidationResult {
  ok: boolean;
  reason?: string;
  normalizedUrl?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "0.0.0.0",
]);

function isPrivateIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateIpv6(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (!clean.includes(":")) return false;
  if (clean === "::1" || clean === "::") return true;
  if (clean.startsWith("fc") || clean.startsWith("fd")) return true; // unique local
  if (clean.startsWith("fe80:")) return true; // link-local
  if (clean.startsWith("::ffff:")) {
    const mapped = clean.slice("::ffff:".length);
    return isPrivateIpv4(mapped);
  }
  return false;
}

/**
 * Validates that a user-supplied URL is safe to fetch from a Cloudflare Worker
 * (blocks non-HTTP(S), localhost, private IPv4/IPv6, link-local metadata endpoints).
 */
export function validateMonitorUrl(rawUrl: string): SsrfValidationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "Invalid URL format." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "Only http:// and https:// URLs are allowed." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Embedded URL credentials are not allowed." };
  }

  const host = parsed.hostname.toLowerCase();
  if (!host) {
    return { ok: false, reason: "URL hostname is required." };
  }
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { ok: false, reason: `Blocked internal hostname (${host}) for SSRF protection.` };
  }
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) {
    return { ok: false, reason: `Blocked private/reserved IP address (${host}) for SSRF protection.` };
  }

  return { ok: true, normalizedUrl: parsed.toString() };
}
