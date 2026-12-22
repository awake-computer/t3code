import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import { withAwakeProviderSetup } from "./awakeProviderSetup.ts";
import { buildUnavailableProviderSnapshot } from "./unavailableProviderSnapshot.ts";

const documentationUrl = "https://docs.example.test/agent";

/** An agent that offers a sign-in of T3 Code's and its installer in every snapshot it gives. */
const agentWith = Effect.fnUntraced(function* (
  driver: string,
  credentialBinding: ProviderAuthController["credentialBinding"],
) {
  const snapshot = {
    ...(yield* buildUnavailableProviderSnapshot({
      driverKind: ProviderDriverKind.make(driver),
      instanceId: ProviderInstanceId.make(driver),
      displayName: driver,
      accentColor: undefined,
      reason: "Signed out",
    })),
    setup: { canAuthenticate: true, canInstall: true, documentationUrl },
  };
  return {
    displayName: driver,
    auth: credentialBinding ? { credentialBinding } : {},
    snapshot: {
      getSnapshot: Effect.succeed(snapshot),
      refresh: Effect.succeed(snapshot),
      streamChanges: Stream.make(snapshot),
    },
    snapshotForCwd: () => Effect.succeed(snapshot),
  } as unknown as ProviderInstance;
});

/** What every snapshot the instance gives says it can set up. */
const setupsOf = Effect.fnUntraced(function* (instance: ProviderInstance) {
  const seen = [
    yield* instance.snapshot.getSnapshot,
    yield* instance.snapshot.refresh,
    ...(yield* Stream.runCollect(instance.snapshot.streamChanges)),
    yield* instance.snapshotForCwd!("/home/dev"),
  ];
  expect(seen).toHaveLength(4);
  return seen.map(({ setup }) => setup);
});

it.effect.each(["claudeAgent", "codex"])(
  "%s signs in through T3 Code in Awake's build, since its own CLI keeps the credential",
  (driver) =>
    Effect.gen(function* () {
      const agent = yield* agentWith(driver, { owner: "provider", key: driver });
      const instance = withAwakeProviderSetup(agent, true);

      expect(instance.auth).toBe(agent.auth);
      expect(instance.displayName).toBe(driver);
      const setups = yield* setupsOf(instance);
      // The box's bundle installs its agents, so none offers an installer.
      const setup = { canAuthenticate: true, canInstall: false, documentationUrl };
      expect(setups).toEqual(setups.map(() => setup));
    }),
);

it.effect.each([
  // T3 Code keeps the tokens of its own connection to a ChatGPT account.
  ["codex", { owner: "t3", key: "chatgpt" } as const],
  // Antigravity's sign-in is one its CLI doesn't read.
  ["antigravity", undefined],
] as const)("%s offers no sign-in its own CLI doesn't keep", ([driver, binding]) =>
  Effect.gen(function* () {
    const instance = withAwakeProviderSetup(yield* agentWith(driver, binding), true);

    expect(instance.auth).toBeUndefined();
    const setups = yield* setupsOf(instance);
    const setup = { canAuthenticate: false, canInstall: false, documentationUrl };
    expect(setups).toEqual(setups.map(() => setup));
  }),
);

it.effect("a sign-in an agent doesn't offer stays off", () =>
  Effect.gen(function* () {
    const agent = yield* agentWith("claudeAgent", { owner: "provider", key: "claude" });
    const signedOff = {
      ...agent,
      snapshot: {
        ...agent.snapshot,
        getSnapshot: agent.snapshot.getSnapshot.pipe(
          Effect.map(({ setup: _setup, ...snapshot }) => snapshot),
        ),
      },
    } as ProviderInstance;
    const snapshot = yield* withAwakeProviderSetup(signedOff, true).snapshot.getSnapshot;
    expect(snapshot.setup).toEqual({ canAuthenticate: false, canInstall: false });
  }),
);

it.effect("every other build keeps its sign-ins and installers", () =>
  Effect.gen(function* () {
    const instance = yield* agentWith("codex", { owner: "t3", key: "chatgpt" });
    expect(withAwakeProviderSetup(instance, false)).toBe(instance);
  }),
);
