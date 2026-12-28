import type { AwakeBoxPhase, AwakeBoxSummary } from "@t3tools/client-runtime/connection";
import { mSource } from "gt-react-native/testing";
import { describe, expect, it } from "vite-plus/test";

import { boxWords, noBoxWords, sinceWords, sizeWords, timeWords } from "./boxWords";

const box = (phase: AwakeBoxPhase, more: Partial<AwakeBoxSummary> = {}): AwakeBoxSummary => ({
  name: "orgs/acme/boxes/ada",
  displayName: "ada",
  main: true,
  purpose: "",
  phase,
  up: phase === "awake",
  canWake: phase === "asleep",
  licenseEnded: false,
  sinceEpochMs: null,
  keepAwakeUntilEpochMs: null,
  supportCode: null,
  size: null,
  ...more,
});

describe("what a screen says of a box", () => {
  it.each([
    ["awake", "Awake", "connected", "day"],
    ["waking", "Waking", "connecting", "dusk"],
    ["restarting", "Restarting", "connecting", "dusk"],
    ["setting-up", "Setting up", "connecting", "dusk"],
    ["falling-asleep", "Going to sleep", "connecting", "night"],
    ["asleep", "Asleep", "available", "night"],
    ["archived", "Archived", "available", "night"],
    ["held", "On hold", "error", "night"],
    ["unreachable", "Unreachable", "error", "night"],
    ["wake-failed", "Couldn't wake", "error", "night"],
    ["setup-failed", "Couldn't set up", "error", "night"],
    ["unknown", "Unavailable", "available", "night"],
  ] as const)("a box that is %s", (phase, state, dot, sky) => {
    const words = boxWords(box(phase), mSource);
    expect(words).toMatchObject({ state, dot, sky });
    expect(words.title).toMatch(/ada/);
  });

  it("speaks of the threads this phone kept only where it shows them", () => {
    expect(boxWords(box("asleep"), mSource, true).detail).toMatch(
      /^Your threads are as this phone/,
    );
    expect(boxWords(box("asleep"), mSource).detail).toMatch(/^Wake your box to open your threads/);
  });

  it("says the license ended, which an admin's release wouldn't lift", () => {
    expect(boxWords(box("held"), mSource).title).toBe("ada is on hold");
    expect(boxWords(box("held", { licenseEnded: true }), mSource).title).toBe(
      "Your org's Awake license has ended",
    );
  });

  it("offers another try only where Awake takes one", () => {
    expect(boxWords(box("wake-failed", { canWake: true }), mSource).detail).toMatch(/^Try again/);
    expect(boxWords(box("wake-failed"), mSource).detail).toBe("Give your admin the support code.");
  });

  it("waits while Awake hasn't answered, and says so when it can't be reached", () => {
    expect(noBoxWords("not-asked", mSource).loading).toBe(true);
    expect(noBoxWords("unanswered", mSource)).toMatchObject({
      title: "Awake can't be reached",
      loading: false,
    });
    expect(noBoxWords("answered", mSource).title).toBe("Your org hasn't set up a box for you");
  });
});

it("gives the time a settled state began, and none for one on its way", () => {
  const now = new Date(2026, 11, 28, 20, 0).getTime();
  const since = (phase: AwakeBoxPhase, at: number) => {
    const shown = box(phase, { sinceEpochMs: at });
    return sinceWords(shown, boxWords(shown, mSource), mSource, now);
  };
  const today = new Date(2026, 11, 28, 18, 10).getTime();
  const before = new Date(2026, 11, 26, 9, 5).getTime();
  expect(since("asleep", today)).toBe(`Asleep since ${timeWords(today, now)}`);
  // An earlier day needs its date; the clock alone would read as today's.
  expect(timeWords(before, now)).toMatch(/26/);
  expect(timeWords(today, now)).not.toMatch(/28/);
  expect(since("waking", today)).toBe("Waking");
});

it("writes a size as the console does, without what Awake doesn't say", () => {
  expect(sizeWords({ name: "M", cpuMillis: 4000, memoryBytes: 16 * 1024 ** 3 })).toBe(
    "M · 4 vCPU · 16 GB",
  );
  expect(sizeWords({ name: "M", cpuMillis: 0, memoryBytes: 0 })).toBe("M");
});
