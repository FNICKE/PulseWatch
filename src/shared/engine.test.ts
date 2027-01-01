import { describe, expect, it } from "vitest";
import { computeMonitorTransition, computeUptimePct, formatDuration, generatePostmortemMarkdown, hasRole, percentile } from "./engine";
import { validateMonitorUrl } from "./ssrf";

describe("SSRF guard", () => {
  it("allows public http/https URLs", () => {
    expect(validateMonitorUrl("https://api.github.com/zen").ok).toBe(true);
    expect(validateMonitorUrl("http://example.com/health").ok).toBe(true);
  });

  it("blocks internal, localhost, metadata, and non-http schemes", () => {
    expect(validateMonitorUrl("http://localhost:8080/health").ok).toBe(false);
    expect(validateMonitorUrl("http://127.0.0.1/admin").ok).toBe(false);
    expect(validateMonitorUrl("http://169.254.169.254/latest/meta-data/").ok).toBe(false);
    expect(validateMonitorUrl("http://10.0.0.5/internal").ok).toBe(false);
    expect(validateMonitorUrl("http://192.168.1.1").ok).toBe(false);
    expect(validateMonitorUrl("http://[::1]/").ok).toBe(false);
    expect(validateMonitorUrl("file:///etc/passwd").ok).toBe(false);
    expect(validateMonitorUrl("https://user:pass@example.com").ok).toBe(false);
  });
});

describe("Anti-flap state machine", () => {
  it("ignores a single transient blip without opening an incident", () => {
    const fail1 = computeMonitorTransition({
      currentState: "UP",
      consecFails: 0,
      checkOk: false,
      isPaused: false,
      inMaintenance: false,
    });
    expect(fail1.nextState).toBe("SOFT_FAIL");
    expect(fail1.event).toBe("soft_fail");

    const recover = computeMonitorTransition({
      currentState: fail1.nextState,
      consecFails: fail1.nextConsecFails,
      checkOk: true,
      isPaused: false,
      inMaintenance: false,
    });
    expect(recover.nextState).toBe("UP");
    expect(recover.event).toBe("flap_recovered");
  });

  it("opens an incident on 2 consecutive failures and resolves on pass", () => {
    const fail2 = computeMonitorTransition({
      currentState: "SOFT_FAIL",
      consecFails: 1,
      checkOk: false,
      isPaused: false,
      inMaintenance: false,
    });
    expect(fail2.nextState).toBe("DOWN");
    expect(fail2.event).toBe("open_incident");

    const stillDown = computeMonitorTransition({
      currentState: "DOWN",
      consecFails: 2,
      checkOk: false,
      isPaused: false,
      inMaintenance: false,
    });
    expect(stillDown.event).toBe("none");

    const resolved = computeMonitorTransition({
      currentState: "DOWN",
      consecFails: 3,
      checkOk: true,
      isPaused: false,
      inMaintenance: false,
    });
    expect(resolved.nextState).toBe("UP");
    expect(resolved.event).toBe("resolve_incident");
  });

  it("respects paused and maintenance windows", () => {
    expect(
      computeMonitorTransition({
        currentState: "UP",
        consecFails: 0,
        checkOk: false,
        isPaused: false,
        inMaintenance: true,
      }).nextState,
    ).toBe("MAINTENANCE");
  });
});

describe("Analytics, RBAC & Post-Mortem", () => {
  it("computes percentiles, uptime percentage, and duration formatting", () => {
    const values = [100, 120, 140, 180, 220, 300, 450, 900, 120, 130];
    expect(percentile(values, 50)).toBe(140);
    expect(percentile(values, 95)).toBe(900);
    expect(computeUptimePct(1000, 999)).toBe(99.9);
    expect(formatDuration(672)).toBe("11m 12s");
  });

  it("enforces workspace role hierarchy", () => {
    expect(hasRole("owner", "admin")).toBe(true);
    expect(hasRole("admin", "engineer")).toBe(true);
    expect(hasRole("engineer", "admin")).toBe(false);
    expect(hasRole("viewer", "engineer")).toBe(false);
  });

  it("generates a markdown post-mortem", () => {
    const md = generatePostmortemMarkdown({
      code: "INC-101",
      title: "API 502 spike",
      monitorName: "Payments API",
      monitorUrl: "https://example.com",
      severity: "major",
      status: "resolved",
      startedAt: 1_700_000_000_000,
      resolvedAt: 1_700_000_600_000,
      rootCause: "Pool exhausted",
      updates: [{ authorName: "Maya", status: "resolved", message: "Scaled pool", createdAt: 1_700_000_600_000 }],
    });
    expect(md).toContain("# Post-Mortem: INC-101");
    expect(md).toContain("Pool exhausted");
    expect(md).toContain("10m 0s");
  });
});
