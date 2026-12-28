import * as Schema from "effect/Schema";

/**
 * What a box is doing, as Awake last observed it: the phases the app's screens speak of, by the
 * rules the console's Home reads a box with (FDD-0010 §5, FDD-0024 §5, FDD-0034 §5).
 */
export type AwakeBoxPhase =
  | "awake"
  | "setting-up"
  | "waking"
  | "restarting"
  /** Its owner put it to sleep, and its cell hasn't answered yet. */
  | "falling-asleep"
  | "asleep"
  | "archived"
  | "held"
  /** Awake hears nothing from the box's cell. */
  | "unreachable"
  | "setup-failed"
  | "wake-failed"
  /** Being deleted, or in a state this app doesn't know: nothing is promised of it. */
  | "unknown";

/** A box of the member's, as Awake last observed it. */
export interface AwakeBoxSummary {
  /** The box's resource name, `orgs/{org}/boxes/{box}`. */
  readonly name: string;
  readonly displayName: string;
  /** Whether it's the member's main box; a further box says what it's for in `purpose`. */
  readonly main: boolean;
  readonly purpose: string;
  readonly phase: AwakeBoxPhase;
  /** Whether a connection to it finds it running, so opening one wakes nothing. */
  readonly up: boolean;
  /** Whether its owner's tap may wake it: it rests, or its last wake failed, which another repairs. */
  readonly canWake: boolean;
  /** For a held box: its org's Awake license ended, which only a renewal lifts. */
  readonly licenseEnded: boolean;
  /** When it entered its phase, by its cell's clock; null when Awake doesn't say. */
  readonly sinceEpochMs: number | null;
  /** Until when its cell keeps it awake, as its owner asked. */
  readonly keepAwakeUntilEpochMs: number | null;
  /** What support asks for after a failure: the wake's operation. */
  readonly supportCode: string | null;
  readonly size: AwakeBoxSize | null;
}

export interface AwakeBoxSize {
  readonly name: string;
  readonly cpuMillis: number;
  readonly memoryBytes: number;
}

const Int64 = Schema.Union([Schema.String, Schema.Number]);
const Text = Schema.optionalKey(Schema.String);
const Flag = Schema.optionalKey(Schema.Boolean);

/** awake.box.v1.Box in protobuf's JSON, as console-backend answers it: the fields the app reads. */
export const AwakeBoxReply = Schema.Struct({
  name: Schema.String,
  display_name: Text,
  main: Flag,
  purpose: Text,
  desired_power: Text,
  holds: Schema.optionalKey(Schema.Array(Schema.Struct({ kind: Text }))),
  wake_requested: Flag,
  restart_requested: Flag,
  wake_operation: Text,
  resources: Schema.optionalKey(
    Schema.Struct({
      size: Text,
      cpu_millis: Schema.optionalKey(Int64),
      memory_bytes: Schema.optionalKey(Int64),
    }),
  ),
  status: Schema.optionalKey(
    Schema.Struct({
      state: Text,
      state_time: Text,
      reason: Text,
      ready_time: Text,
      run_time: Text,
      observe_time: Text,
      cell_link: Text,
      keep_awake_time: Text,
      rests_on_snapshot: Flag,
    }),
  ),
});
type Reply = typeof AwakeBoxReply.Type;

/** Protobuf writes up to nine digits of a second, and a Date reads three. */
const epochMs = (time: string | undefined): number | null => {
  const ms = Date.parse((time ?? "").replace(/(\.\d{3})\d+/, "$1"));
  return Number.isFinite(ms) ? ms : null;
};

const RESTING = new Set([
  "STATE_SUSPENDING",
  "STATE_SUSPENDED",
  "STATE_HIBERNATING",
  "STATE_HIBERNATED",
  "STATE_UPGRADING",
  "STATE_ARCHIVING",
  "STATE_ARCHIVED",
  "STATE_FAILED",
]);

function phaseOf(box: Reply): AwakeBoxPhase {
  const status = box.status;
  const state = status?.state ?? "";
  // A box that never ran is still being set up, whatever woke it.
  const ran = status?.ready_time !== undefined;
  const waking = ran ? "waking" : "setting-up";
  if ((box.holds ?? []).length > 0) return "held";
  if (status?.cell_link === "CELL_LINK_DISCONNECTED") return "unreachable";
  if (box.wake_requested === true && RESTING.has(state)) return waking;
  switch (state) {
    case "STATE_REQUESTED":
    case "STATE_PROVISIONING":
      return "setting-up";
    case "STATE_RUNNING":
    case "STATE_IDLE":
      if (box.restart_requested === true) return "restarting";
      return box.desired_power === "POWER_HIBERNATED" && box.wake_requested !== true
        ? "falling-asleep"
        : "awake";
    case "STATE_WAKING":
    case "STATE_RESUMING":
    case "STATE_RESTORING":
      return waking;
    case "STATE_SUSPENDING":
    case "STATE_SUSPENDED":
      return "asleep";
    case "STATE_HIBERNATING":
    case "STATE_HIBERNATED":
    case "STATE_UPGRADING":
      // A restart takes a box down on its way up again.
      if (box.restart_requested === true) return "restarting";
      return status?.rests_on_snapshot === true ? "archived" : "asleep";
    case "STATE_ARCHIVING":
    case "STATE_ARCHIVED":
      return "archived";
    case "STATE_FAILED":
      return ran ? "wake-failed" : "setup-failed";
    default:
      return "unknown";
  }
}

// Nothing brings back a box whose only snapshot is gone, so no wake is offered (FDD-0039 §15).
const SNAPSHOT_LOST = "SNAPSHOT_NOT_FOUND";
const WAKES: ReadonlySet<AwakeBoxPhase> = new Set([
  "asleep",
  "archived",
  "wake-failed",
  "setup-failed",
]);

/** The box as the app shows it; `main` for a route that answers the main box alone. */
export function awakeBoxSummary(box: Reply, main = box.main === true): AwakeBoxSummary {
  const phase = phaseOf(box);
  const status = box.status;
  const since =
    phase === "awake"
      ? status?.run_time
      : phase === "unreachable"
        ? status?.observe_time
        : status?.state_time;
  const size = box.resources;
  return {
    name: box.name,
    displayName: box.display_name ?? box.name.slice(box.name.lastIndexOf("/") + 1),
    main,
    purpose: box.purpose ?? "",
    phase,
    up: phase === "awake",
    canWake: WAKES.has(phase) && status?.reason !== SNAPSHOT_LOST,
    licenseEnded: (box.holds ?? []).some((hold) => hold.kind === "KIND_BILLING"),
    sinceEpochMs: epochMs(since),
    keepAwakeUntilEpochMs: epochMs(status?.keep_awake_time),
    supportCode: box.wake_operation?.split("/").at(-1) || null,
    size:
      size?.size === undefined || size.size === ""
        ? null
        : {
            name: size.size,
            cpuMillis: Number(size.cpu_millis ?? 0),
            memoryBytes: Number(size.memory_bytes ?? 0),
          },
  };
}

/** Whether the box is on its way somewhere, so its state is worth asking for again soon. */
export const awakeBoxChanging = (box: AwakeBoxSummary): boolean =>
  box.phase === "setting-up" ||
  box.phase === "waking" ||
  box.phase === "restarting" ||
  box.phase === "falling-asleep";
