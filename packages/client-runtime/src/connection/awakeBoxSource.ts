import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import { AwakeBoxSessions } from "./awakeBox.ts";
import { AwakeBoxConnectionRegistration, AwakeBoxConnectionTarget } from "./awakeBoxTarget.ts";
import { AwakeConsole } from "./awakeConsole.ts";

/**
 * The member's boxes as platform environments, read at each refresh (FDD-0074 §6.4). A box needs
 * its T3 Code's environment ID, which only the box knows: one first seen asleep waits until it's up,
 * since asking would wake it. Signed out, the list is empty; an unread list leaves the last.
 */
export const awakeBoxRegistrations = (
  refreshes: Stream.Stream<void>,
): Stream.Stream<
  ReadonlyArray<AwakeBoxConnectionRegistration>,
  never,
  AwakeConsole | AwakeBoxSessions
> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const awake = yield* AwakeConsole;
      const sessions = yield* AwakeBoxSessions;
      const known = new Map<string, EnvironmentId>();

      const environmentOf = Effect.fnUntraced(function* (box: string, up: boolean) {
        const learned = known.get(box);
        if (learned !== undefined || !up) return Option.fromUndefinedOr(learned);
        const described = yield* sessions.describe(box).pipe(Effect.option);
        if (Option.isSome(described)) known.set(box, described.value.environmentId);
        return Option.map(described, (descriptor) => descriptor.environmentId);
      });

      const list = Effect.gen(function* () {
        const boxes = yield* awake.boxes;
        const registrations: Array<AwakeBoxConnectionRegistration> = [];
        for (const box of boxes) {
          const environmentId = yield* environmentOf(box.name, box.up);
          if (Option.isNone(environmentId)) continue;
          registrations.push(
            new AwakeBoxConnectionRegistration({
              target: new AwakeBoxConnectionTarget({
                environmentId: environmentId.value,
                label: box.displayName,
                box: box.name,
              }),
              up: box.up,
            }),
          );
        }
        return Option.some<ReadonlyArray<AwakeBoxConnectionRegistration>>(registrations);
      }).pipe(
        Effect.catchTags({
          ConnectionBlockedError: (error) =>
            Effect.succeed(
              error.reason === "authentication"
                ? Option.some<ReadonlyArray<AwakeBoxConnectionRegistration>>([])
                : Option.none(),
            ),
          ConnectionTransientError: () => Effect.succeedNone,
        }),
      );

      return refreshes.pipe(
        Stream.mapEffect(() => list),
        Stream.flatMap((listed) =>
          Option.isSome(listed) ? Stream.succeed(listed.value) : Stream.empty,
        ),
        Stream.changesWith(
          (
            a: ReadonlyArray<AwakeBoxConnectionRegistration>,
            b: ReadonlyArray<AwakeBoxConnectionRegistration>,
          ) => Equal.equals(a, b),
        ),
      );
    }),
  );
