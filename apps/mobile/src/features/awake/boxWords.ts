import type {
  AwakeBoxPhase,
  AwakeBoxSummary,
  AwakeConsole,
} from "@t3tools/client-runtime/connection";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { RemoteClientConnectionState } from "../../lib/connection";

/** What a screen says of a box, in the words the console's Home has for it (FDD-0074 §5.1). */
export interface BoxWords {
  /** The state in a word or two, beside the box's name. */
  readonly state: string;
  readonly dot: RemoteClientConnectionState;
  /** The hour Awake's mark shows. */
  readonly sky: "night" | "dusk" | "day";
  readonly title: string;
  readonly detail: string;
}

const DUSK: ReadonlySet<AwakeBoxPhase> = new Set(["setting-up", "waking", "restarting"]);

export function boxWords(
  box: AwakeBoxSummary,
  m: MessageResolver,
  /** Whether this phone has threads of the box's to show meanwhile. */
  hasThreads = false,
): BoxWords {
  const name = box.displayName;
  const words = (
    dot: RemoteClientConnectionState,
    state: string,
    title: string,
    detail: string,
  ): BoxWords => ({
    state,
    dot,
    sky: box.phase === "awake" ? "day" : DUSK.has(box.phase) ? "dusk" : "night",
    title,
    detail,
  });
  switch (box.phase) {
    case "awake":
      return words(
        "connected",
        m(msg({ context: "state of a cloud computer" })`Awake`),
        m(msg`${{ box: name }} is awake`),
        "",
      );
    case "asleep":
      return words(
        "available",
        m(msg({ context: "state of a cloud computer" })`Asleep`),
        m(msg`${{ box: name }} is asleep`),
        hasThreads
          ? m(
              msg(
                "Your threads are as this phone last saw them. Wake your box to bring them up to date.",
              ),
            )
          : m(msg("Wake your box to open your threads. Its files stay on its disk.")),
      );
    case "archived":
      return words(
        "available",
        m(msg({ context: "state of a cloud computer" })`Archived`),
        m(msg`${{ box: name }} is archived`),
        m(msg("Wake your box to bring back its files and open your threads.")),
      );
    case "waking":
      return words(
        "connecting",
        m(msg({ context: "state of a cloud computer" })`Waking`),
        m(msg`Waking ${{ box: name }}…`),
        m(msg("Your threads open once it's awake, in about 2 minutes.")),
      );
    case "restarting":
      return words(
        "connecting",
        m(msg({ context: "state of a cloud computer" })`Restarting`),
        m(msg`Restarting ${{ box: name }}…`),
        m(msg("It's back in about 2 minutes.")),
      );
    case "falling-asleep":
      return words(
        "connecting",
        m(msg({ context: "state of a cloud computer" })`Going to sleep`),
        m(msg`Putting ${{ box: name }} to sleep…`),
        m(msg("Its files stay on its disk.")),
      );
    case "setting-up":
      return words(
        "connecting",
        m(msg({ context: "state of a cloud computer" })`Setting up`),
        m(msg`Setting up ${{ box: name }}…`),
        m(msg("A new box can take a few minutes.")),
      );
    case "held":
      return box.licenseEnded
        ? words(
            "error",
            m(msg({ context: "state of a cloud computer" })`On hold`),
            m(msg`Your org's ${{ product: "Awake" }} license has ended`),
            m(msg("Ask your admin.")),
          )
        : words(
            "error",
            m(msg({ context: "state of a cloud computer" })`On hold`),
            m(msg`${{ box: name }} is on hold`),
            m(msg`Ask your ${{ product: "Awake" }} admin to release it.`),
          );
    case "unreachable":
      return words(
        "error",
        m(msg({ context: "state of a cloud computer" })`Unreachable`),
        m(msg`${{ product: "Awake" }} can't reach ${{ box: name }} right now`),
        m(
          msg(
            "This is a connection problem on the way to your box, not a problem with your box. It clears by itself.",
          ),
        ),
      );
    case "wake-failed":
      return words(
        "error",
        m(msg({ context: "state of a cloud computer" })`Couldn't wake`),
        m(msg`${{ box: name }} couldn't wake`),
        box.canWake
          ? m(msg("Try again, or give your admin the support code."))
          : m(msg("Give your admin the support code.")),
      );
    case "setup-failed":
      return words(
        "error",
        m(msg({ context: "state of a cloud computer" })`Couldn't set up`),
        m(msg`${{ product: "Awake" }} couldn't set up ${{ box: name }}`),
        m(msg("Try again, or give your admin the support code.")),
      );
    case "unknown":
      return words(
        "available",
        m(msg({ context: "state of a cloud computer" })`Unavailable`),
        m(msg`${{ box: name }} isn't available`),
        m(msg("Open the console to see what it's doing.")),
      );
  }
}

/** What a screen says while Awake names no box for the member; `loading` while it's being asked. */
export function noBoxWords(
  answer: AwakeConsole.AwakeBoxesObserved["answer"],
  m: MessageResolver,
): { readonly title: string; readonly detail: string; readonly loading: boolean } {
  switch (answer) {
    case "answered":
      return {
        title: m(msg("Your org hasn't set up a box for you")),
        detail: m(msg`Ask your ${{ product: "Awake" }} admin.`),
        loading: false,
      };
    case "unanswered":
      return {
        title: m(msg`${{ product: "Awake" }} can't be reached`),
        detail: m(msg("Check your connection. This keeps trying.")),
        loading: false,
      };
    case "not-asked":
    case "signed-out":
      return {
        title: m(msg("Finding your box…")),
        detail: m(msg`Asking ${{ product: "Awake" }} what it's doing.`),
        loading: true,
      };
  }
}

/** Why Awake didn't do what the member asked, as the console says it (FDD-0034 §5). */
export function refusalWords(refusal: AwakeConsole.AwakeBoxRefusal, m: MessageResolver): string {
  switch (refusal) {
    case "held":
      return m(msg("An admin put your box on hold."));
    case "license-ended":
      return m(msg`Your org's ${{ product: "Awake" }} license has ended. Ask your admin.`);
    case "not-running":
      return m(msg("Your box went to sleep first."));
    case "policy":
      return m(msg("Your org's policy doesn't allow it."));
    case "unsupported":
      return m(msg`${{ product: "Awake" }} can't do this for your box yet.`);
    case "busy":
      return m(msg("That was asked too often. Wait a moment, then try again."));
    case "signed-out":
      return m(msg`You've been signed out of ${{ product: "Awake" }} on this phone.`);
    case "unreachable":
      return m(msg`${{ product: "Awake" }} can't be reached. Try again.`);
    case "other":
      return m(msg`${{ product: "Awake" }} didn't do this. Try again.`);
  }
}

/** A size as the console writes it: "M · 4 vCPU · 16 GB". */
export function sizeWords(size: NonNullable<AwakeBoxSummary["size"]>): string {
  const cpu = size.cpuMillis > 0 ? `${size.cpuMillis / 1000} vCPU` : "";
  const memory = size.memoryBytes > 0 ? `${Math.round(size.memoryBytes / 1024 ** 3)} GB` : "";
  return [size.name, cpu, memory].filter(Boolean).join(" · ");
}

/** A time today by its clock, and an earlier or later day with its date. */
export function timeWords(at: number, now: number): string {
  const when = new Date(at);
  const clock = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return when.toDateString() === new Date(now).toDateString()
    ? clock
    : `${when.toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
}

/** The state with the time it began, where Awake says it: "Asleep since 18:10". */
export function sinceWords(
  box: AwakeBoxSummary,
  words: BoxWords,
  m: MessageResolver,
  now: number,
): string {
  const settled = box.phase === "awake" || box.phase === "asleep" || box.phase === "archived";
  return settled && box.sinceEpochMs !== null
    ? m(msg`${{ state: words.state }} since ${{ time: timeWords(box.sinceEpochMs, now) }}`)
    : words.state;
}
