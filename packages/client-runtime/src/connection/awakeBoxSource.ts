import { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { AwakeBoxSessions } from "./awakeBox.ts";
import { awakeBoxChanging } from "./awakeBoxState.ts";
import { AwakeBoxConnectionRegistration, AwakeBoxConnectionTarget } from "./awakeBoxTarget.ts";
import { AwakeConsole } from "./awakeConsole.ts";
import type { ConnectionAttemptError } from "./model.ts";

/** A box this device has met, by the environment ID its T3 Code keeps its threads here under. */
export const AwakeBoxEnvironment = Schema.Struct({
  box: Schema.String,
  label: Schema.String,
  environmentId: EnvironmentId,
});
export type AwakeBoxEnvironment = typeof AwakeBoxEnvironment.Type;

/** Where the device keeps the boxes it has met between launches, for as long as its sign-in. */
export interface AwakeBoxMemory {
  readonly load: Effect.Effect<ReadonlyArray<AwakeBoxEnvironment>>;
  readonly save: (boxes: ReadonlyArray<AwakeBoxEnvironment>) => Effect.Effect<void>;
}

// A box on its way up or down says so within seconds.
const CHANGING_EVERY = "3 seconds";
// A new box's chat opens within a minute or two of the box; past that it waits for the next refresh.
const SOON_TRIES = 40;

/**
 * The member's boxes as platform environments (FDD-0074 §6.4). Only a box knows its environment
 * ID, and asking would wake it, so one this device never met is left out until it's up; `unmet`
 * hears why one that is up didn't answer, and null once it has.
 */
export const awakeBoxRegistrations = (
  refreshes: Stream.Stream<void>,
  memory: AwakeBoxMemory,
  unmet: (box: string, error: ConnectionAttemptError | null) => void,
): Stream.Stream<
  ReadonlyArray<AwakeBoxConnectionRegistration>,
  never,
  AwakeConsole | AwakeBoxSessions
> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const awake = yield* AwakeConsole;
      const sessions = yield* AwakeBoxSessions;
      let known = yield* memory.load;
      const meet = (box: string) => known.find((met) => met.box === box);
      // How often a box that is up and not met yet was asked in vain.
      const tries = new Map<string, number>();

      const registration = (met: AwakeBoxEnvironment, up: boolean) =>
        new AwakeBoxConnectionRegistration({
          target: new AwakeBoxConnectionTarget({
            environmentId: met.environmentId,
            label: met.label,
            box: met.box,
          }),
          up,
        });

      const environmentOf = Effect.fnUntraced(function* (box: string, up: boolean) {
        const met = meet(box);
        if (met !== undefined || !up) {
          tries.delete(box);
          return Option.fromUndefinedOr(met?.environmentId);
        }
        return yield* sessions.describe(box).pipe(
          Effect.map((descriptor) => Option.some(descriptor.environmentId)),
          Effect.tap(() => Effect.sync(() => unmet(box, null))),
          Effect.catch((error) =>
            Effect.sync(() => {
              // A refusal stands until something changes, so it isn't asked for again soon.
              const refused = error._tag === "ConnectionBlockedError";
              tries.set(box, refused ? SOON_TRIES : (tries.get(box) ?? 0) + 1);
              unmet(box, error);
              return Option.none<EnvironmentId>();
            }),
          ),
        );
      });

      const remember = Effect.fnUntraced(function* (met: ReadonlyArray<AwakeBoxEnvironment>) {
        const same =
          met.length === known.length &&
          met.every(
            ({ box, label, environmentId }, index) =>
              box === known[index]?.box &&
              label === known[index].label &&
              environmentId === known[index].environmentId,
          );
        known = met;
        if (!same) yield* memory.save(met);
      });

      /** The registrations for what Awake last answered; none while it has answered nothing. */
      const listed = Effect.gen(function* () {
        const { boxes, answer } = yield* SubscriptionRef.get(awake.observed);
        if (boxes === null && answer !== "signed-out") {
          return Option.none<ReadonlyArray<AwakeBoxConnectionRegistration>>();
        }
        const met: Array<AwakeBoxEnvironment> = [];
        const registrations: Array<AwakeBoxConnectionRegistration> = [];
        for (const box of boxes ?? []) {
          const environmentId = yield* environmentOf(box.name, box.up);
          if (Option.isNone(environmentId)) continue;
          const entry = {
            box: box.name,
            label: box.displayName,
            environmentId: environmentId.value,
          };
          met.push(entry);
          registrations.push(registration(entry, box.up));
        }
        yield* remember(met);
        return Option.some<ReadonlyArray<AwakeBoxConnectionRegistration>>(registrations);
      });

      const starting = (box: string) =>
        meet(box) === undefined && (tries.get(box) ?? 0) < SOON_TRIES;
      // A box that is up and not met yet is asked again soon too: its chat may still be starting.
      const whileChanging = SubscriptionRef.changes(awake.observed).pipe(
        Stream.map(
          ({ boxes }) =>
            boxes?.some((box) => awakeBoxChanging(box) || (box.up && starting(box.name))) ?? false,
        ),
        Stream.changes,
        Stream.switchMap((changing) =>
          changing ? Stream.drop(Stream.tick(CHANGING_EVERY), 1) : Stream.empty,
        ),
      );
      const read = Stream.merge(refreshes, whileChanging, { haltStrategy: "left" }).pipe(
        Stream.mapEffect(() => Effect.ignore(awake.boxes)),
      );
      // A connection asks for the list too, before it opens: what that says counts as much.
      const heard = SubscriptionRef.changes(awake.observed).pipe(
        Stream.map(({ boxes }) => (boxes ?? []).map((box) => `${box.name} ${box.up}`).join()),
        Stream.changes,
      );
      // Listed as up, so each tries to connect at once, and learns from Awake whether it may.
      const met = known.map((entry) => registration(entry, true));
      const answers = Stream.merge(read, heard, { haltStrategy: "left" }).pipe(
        Stream.mapEffect(() => listed),
        Stream.flatMap((answer) =>
          Option.isSome(answer) ? Stream.succeed(answer.value) : Stream.empty,
        ),
      );
      return (met.length === 0 ? answers : Stream.concat(Stream.succeed(met), answers)).pipe(
        Stream.changesWith(
          (
            a: ReadonlyArray<AwakeBoxConnectionRegistration>,
            b: ReadonlyArray<AwakeBoxConnectionRegistration>,
          ) => Equal.equals(a, b),
        ),
      );
    }),
  );
