import type {
  AwakeBoxSummary,
  AwakeConsole,
  ConnectionAttemptError,
} from "@t3tools/client-runtime/connection";
import { Atom } from "effect/reactivity";

/** The member's boxes as Awake last answered them; layer.ts keeps it. */
export const awakeBoxesAtom = Atom.make<AwakeConsole.AwakeBoxesObserved>({
  boxes: null,
  answer: "not-asked",
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:awake-boxes"));

/** Why a box that is up hasn't opened here the first time, by its name; layer.ts keeps it. */
export const unmetBoxesAtom = Atom.make<ReadonlyMap<string, ConnectionAttemptError>>(
  new Map(),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:awake-unmet-boxes"));

/** The box the member chose in the box sheet, by name, until the app starts again. */
export const chosenBoxAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:awake-chosen-box"),
);

/**
 * The box the app's head names: the one chosen, or the main box, which Awake lists first. It's null
 * until Awake answers, and always in T3 Code's own build.
 */
export const awakeBoxAtom = Atom.make((get): AwakeBoxSummary | null => {
  const boxes = get(awakeBoxesAtom).boxes ?? [];
  const chosen = get(chosenBoxAtom);
  return boxes.find((box) => box.name === chosen) ?? boxes[0] ?? null;
}).pipe(Atom.withLabel("mobile:awake-box"));
