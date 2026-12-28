import {
  AwakeBox,
  AwakeBoxFiles,
  AwakeConsole,
  awakeBoxRegistrations,
} from "@t3tools/client-runtime/connection";
import { PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { AppState } from "react-native";

import { appAtomRegistry } from "../../state/atom-registry";
import { makeBoxFiles } from "./boxFiles";
import type { AwakeAppConfig } from "./config";
import { awakeSessionAtom, awakeSessionToken, forgetAwakeSession } from "./session";

// Awake's box list is read again this often while the app runs, so a box that wakes or sleeps is
// switched on or off without a pull.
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
        registrations: awakeBoxRegistrations(refreshes).pipe(Stream.provideContext(context)),
      });
    }),
  );
  return source.pipe(
    Layer.provideMerge(sessions),
    Layer.merge(Layer.succeed(AwakeBoxFiles.AwakeBoxFiles, boxFiles.service)),
  );
};
