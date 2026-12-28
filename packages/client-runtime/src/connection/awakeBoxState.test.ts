import { describe, expect, it } from "vite-plus/test";

import { type AwakeBoxReply, awakeBoxChanging, awakeBoxSummary } from "./awakeBoxState.ts";

type Reply = typeof AwakeBoxReply.Type;
const NAME = "orgs/acme/boxes/ada";
const READY = "2026-12-01T09:00:00Z";

/** A box that has run before, in `state`. */
const box = (state: string, fields: Partial<Reply> = {}, status: Partial<Reply["status"]> = {}) =>
  awakeBoxSummary({ name: NAME, ...fields, status: { state, ready_time: READY, ...status } });

describe("awakeBoxSummary", () => {
  it.each([
    ["STATE_RUNNING", "awake"],
    ["STATE_IDLE", "awake"],
    ["STATE_SUSPENDING", "asleep"],
    ["STATE_SUSPENDED", "asleep"],
    ["STATE_HIBERNATING", "asleep"],
    ["STATE_HIBERNATED", "asleep"],
    ["STATE_UPGRADING", "asleep"],
    ["STATE_WAKING", "waking"],
    ["STATE_RESUMING", "waking"],
    ["STATE_RESTORING", "waking"],
    ["STATE_ARCHIVING", "archived"],
    ["STATE_ARCHIVED", "archived"],
    ["STATE_FAILED", "wake-failed"],
    ["STATE_REQUESTED", "setting-up"],
    ["STATE_PROVISIONING", "setting-up"],
    ["STATE_DELETING", "unknown"],
    ["STATE_ADDED_LATER", "unknown"],
  ])("reads %s as %s", (state, phase) => {
    expect(box(state).phase).toBe(phase);
  });

  it("is up only when a connection finds the box running and wakes nothing", () => {
    expect(box("STATE_RUNNING").up).toBe(true);
    expect(box("STATE_IDLE").up).toBe(true);
    const resting = [
      box("STATE_HIBERNATED"),
      box("STATE_WAKING"),
      // Put to sleep, restarted, or held, though its cell hasn't answered yet.
      box("STATE_RUNNING", { desired_power: "POWER_HIBERNATED" }),
      box("STATE_RUNNING", { restart_requested: true }),
      box("STATE_RUNNING", { holds: [{ kind: "KIND_LEGAL_HOLD" }] }),
      box("STATE_RUNNING", {}, { cell_link: "CELL_LINK_DISCONNECTED" }),
    ];
    expect(resting.map((resting) => [resting.phase, resting.up])).toEqual([
      ["asleep", false],
      ["waking", false],
      ["falling-asleep", false],
      ["restarting", false],
      ["held", false],
      ["unreachable", false],
    ]);
  });

  it("says a wake was asked for before the box's cell answers it", () => {
    expect(box("STATE_HIBERNATED", { wake_requested: true })).toMatchObject({
      phase: "waking",
      canWake: false,
    });
    expect(box("STATE_FAILED", { wake_requested: true }).phase).toBe("waking");
    expect(box("STATE_HIBERNATED", { restart_requested: true }).phase).toBe("restarting");
  });

  it("knows a box that never ran is still being set up, or failed to be", () => {
    const never = { ready_time: undefined } as unknown as Partial<Reply["status"]>;
    expect(box("STATE_WAKING", {}, never).phase).toBe("setting-up");
    expect(box("STATE_FAILED", {}, never).phase).toBe("setup-failed");
  });

  it("offers a wake for a box at rest, never one that is held or lost", () => {
    expect(box("STATE_HIBERNATED").canWake).toBe(true);
    expect(box("STATE_ARCHIVED").canWake).toBe(true);
    expect(box("STATE_FAILED").canWake).toBe(true);
    expect(box("STATE_FAILED", {}, { reason: "SNAPSHOT_NOT_FOUND" }).canWake).toBe(false);
    expect(box("STATE_HIBERNATED", { holds: [{}] }).canWake).toBe(false);
    expect(box("STATE_RUNNING").canWake).toBe(false);
  });

  it("reads the box's names, times and size as protobuf writes them", () => {
    expect(
      box(
        "STATE_RUNNING",
        {
          display_name: "ada",
          purpose: "Load tests",
          wake_operation: "orgs/acme/operations/op_123",
          resources: { size: "M", cpu_millis: "4000", memory_bytes: "17179869184" },
        },
        {
          state_time: "2026-12-28T18:00:00Z",
          run_time: "2026-12-28T18:10:00.123456789Z",
          keep_awake_time: "2026-12-28T20:00:00Z",
        },
      ),
    ).toMatchObject({
      name: NAME,
      displayName: "ada",
      main: false,
      purpose: "Load tests",
      supportCode: "op_123",
      sinceEpochMs: Date.UTC(2026, 11, 28, 18, 10, 0, 123),
      keepAwakeUntilEpochMs: Date.UTC(2026, 11, 28, 20),
      size: { name: "M", cpuMillis: 4000, memoryBytes: 16 * 1024 ** 3 },
      licenseEnded: false,
    });
    const bare = awakeBoxSummary({ name: NAME, holds: [{ kind: "KIND_BILLING" }] }, true);
    expect(bare).toMatchObject({
      displayName: "ada",
      main: true,
      phase: "held",
      licenseEnded: true,
      sinceEpochMs: null,
      supportCode: null,
      size: null,
    });
  });

  it("asks again soon only about a box on its way somewhere", () => {
    expect(awakeBoxChanging(box("STATE_WAKING"))).toBe(true);
    expect(awakeBoxChanging(box("STATE_PROVISIONING"))).toBe(true);
    expect(awakeBoxChanging(box("STATE_RUNNING", { restart_requested: true }))).toBe(true);
    expect(awakeBoxChanging(box("STATE_HIBERNATED"))).toBe(false);
    expect(awakeBoxChanging(box("STATE_RUNNING"))).toBe(false);
  });
});
