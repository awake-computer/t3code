import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { withAwakeProviderSetup } from "./awakeProviderSetup.ts";
import { buildUnavailableProviderSnapshot } from "./unavailableProviderSnapshot.ts";

const documentationUrl = "https://docs.example.test/claude";

/** An agent that offers T3 Code's own sign-in and installer in every snapshot it gives. */
const signedInHere = Effect.gen(function* () {
  const snapshot = {
    ...(yield* buildUnavailableProviderSnapshot({
      driverKind: ProviderDriverKind.make("claudeAgent"),
      instanceId: ProviderInstanceId.make("claudeAgent"),
      displayName: "Claude",
      accentColor: undefined,
      reason: "Signed out",
    })),
    setup: { canAuthenticate: true, canInstall: true, documentationUrl },
  };
  return {
    displayName: "Claude",
    auth: { credentialBinding: { key: "claude" } },
    snapshot: {
      getSnapshot: Effect.succeed(snapshot),
      refresh: Effect.succeed(snapshot),
      streamChanges: Stream.make(snapshot),
    },
    snapshotForCwd: () => Effect.succeed(snapshot),
  } as unknown as ProviderInstance;
});

it.effect("an agent in Awake's build offers no sign-in or installer of T3 Code's own", () =>
  Effect.gen(function* () {
    const instance = withAwakeProviderSetup(yield* signedInHere, true);

    expect(instance.auth).toBeUndefined();
    expect(instance.displayName).toBe("Claude");
    const seen = [
      yield* instance.snapshot.getSnapshot,
      yield* instance.snapshot.refresh,
      ...(yield* Stream.runCollect(instance.snapshot.streamChanges)),
      yield* instance.snapshotForCwd!("/home/dev"),
    ];
    expect(seen.map(({ setup }) => setup)).toEqual(
      seen.map(() => ({ canAuthenticate: false, canInstall: false, documentationUrl })),
    );
  }),
);

it.effect("every other build keeps them", () =>
  Effect.gen(function* () {
    const instance = yield* signedInHere;
    expect(withAwakeProviderSetup(instance, false)).toBe(instance);
  }),
);
