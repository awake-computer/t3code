import {
  AwakeBox,
  AwakeBoxFiles,
  AwakeConsole,
  awakeBoxRegistrations,
  type ConnectionAttemptError,
} from "@t3tools/client-runtime/connection";
import { PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { awakeBoxesAtom, unmetBoxesAtom } from "./boxes";
import { makeBoxFiles } from "./boxFiles";
import { boxMemory } from "./boxMemory";
import type { AwakeAppConfig } from "./config";
import { awakeSessionAtom, awakeSessionToken, forgetAwakeSession } from "./session";

// Awake's box list is read again this often while the app runs, so a box that wakes or sleeps on its
// own shows it without a pull.
const BOX_LIST_EVERY = "60 seconds";

/** Each change of the member's Awake session: a sign-in, a sign-out, a session Awake ended. */
const sessionChanges = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      appAtomRegistry.subscribe(awakeSessionAtom, () => {
        Queue.offerUnsafe(queue, undefined);
      }),
    ),
    (unsubscribe) => Effect.sync(unsubscribe),
  ).pipe(Effect.asVoid),
);

/**
 * Once the keychain has answered whether anyone is signed in: until then no session is no answer,
 * and the boxes this phone remembers would be forgotten at every launch.
 */
const sessionRead = Effect.callback<void>((resume) => {
  let unsubscribe: (() => void) | undefined;
  const check = () => {
    if (appAtomRegistry.get(awakeSessionAtom) === undefined) return;
    unsubscribe?.();
    resume(Effect.void);
  };
  unsubscribe = appAtomRegistry.subscribe(awakeSessionAtom, check);
  check();
  return Effect.sync(() => unsubscribe());
});

/** Keeps why a box that is up didn't open, for the screens to say, until it does. */
function noteUnmet(box: string, error: ConnectionAttemptError | null) {
  appAtomRegistry.update(unmetBoxesAtom, (unmet) => {
    const rest = [...unmet].filter(([name]) => name !== box);
    return new Map(error === null ? rest : [...rest, [box, error]]);
  });
}

/** Each time the app comes to the front. */
const appActive = Stream.callback<void>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      AppState.addEventListener("change", (state) => {
        if (state === "active") Queue.offerUnsafe(queue, undefined);
      }),
    ),
    (subscription) => Effect.sync(() => subscription.remove()),
  ).pipe(Effect.asVoid),
);

/**
 * Awake's part of the connection platform (FDD-0074 §6.4): the member's session with Awake's
 * console, the boxes' sessions at Awake's gateway, the files of theirs it shows, and the boxes as
 * the platform's environments.
 */
export const layer = (config: AwakeAppConfig) =>
  Layer.unwrap(Effect.sync(() => layerWith(config, makeBoxFiles())));

const layerWith = (config: AwakeAppConfig, boxFiles: ReturnType<typeof makeBoxFiles>) => {
  const session = Layer.succeed(
    AwakeConsole.AwakeConsoleSession,
    AwakeConsole.AwakeConsoleSession.of({
      origin: config.consoleOrigin,
      token: Effect.sync(() => Option.fromNullishOr(awakeSessionToken())),
      ended: Effect.fn("AwakeConsole.AwakeConsoleSession.ended")(function* (token: string) {
        yield* Effect.promise(() => forgetAwakeSession(token));
      }),
    }),
  );
  const sessions = AwakeBox.layer.pipe(
    Layer.provideMerge(AwakeConsole.layer),
    Layer.provideMerge(session),
  );
  const source = Layer.effect(
    PlatformConnectionSource.PlatformConnectionSource,
    Effect.gen(function* () {
      const context = yield* Effect.context<
        AwakeConsole.AwakeConsole | AwakeBox.AwakeBoxSessions
      >();
      const boxes = yield* AwakeBox.AwakeBoxSessions;
      const awake = yield* AwakeConsole.AwakeConsole;
      // The app's screens show what Awake last said of the boxes.
      yield* SubscriptionRef.changes(awake.observed).pipe(
        Stream.runForEach((observed) =>
          Effect.sync(() => appAtomRegistry.set(awakeBoxesAtom, observed)),
        ),
        Effect.forkScoped,
      );
      // Signing out drops every box's session at the gateway with it, and the files it loaded.
      yield* sessionChanges.pipe(
        Stream.runForEach(() =>
          appAtomRegistry.get(awakeSessionAtom) === null
            ? Effect.andThen(boxes.forget, Effect.sync(boxFiles.clear))
            : Effect.void,
        ),
        Effect.forkScoped,
      );
      const refreshes = Stream.mergeAll([Stream.tick(BOX_LIST_EVERY), sessionChanges, appActive], {
        concurrency: "unbounded",
      });
      return PlatformConnectionSource.PlatformConnectionSource.of({
        registrations: Stream.fromEffect(sessionRead).pipe(
          Stream.flatMap(() => awakeBoxRegistrations(refreshes, boxMemory, noteUnmet)),
          Stream.provideContext(context),
        ),
      });
    }),
  );
  return source.pipe(
    Layer.provideMerge(sessions),
    Layer.merge(Layer.succeed(AwakeBoxFiles.AwakeBoxFiles, boxFiles.service)),
  );
};
