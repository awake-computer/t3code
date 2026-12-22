import type { ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { awakeBuild } from "../config.ts";

/** Each of a box's agents, as Awake's Connectors names its card. */
const CONNECTORS: Readonly<Record<string, string>> = {
  antigravity: "Antigravity CLI",
  claudeAgent: "Claude Code",
  codex: "Codex",
};

/**
 * Awake's build offers only a sign-in the agent's own CLI runs and keeps: Claude Code's and Codex's,
 * not T3 Code's ChatGPT connection, nor Antigravity's, which `agy` doesn't read. And no installer:
 * the box's bundle installs its agents, so one that isn't there has no sign-in either, and says
 * where its member turns it on, in place of a path or a PATH to look at.
 */
export function withAwakeProviderSetup(
  instance: ProviderInstance,
  awake = awakeBuild,
): ProviderInstance {
  if (!awake) return instance;
  const { auth, snapshot, snapshotForCwd, ...rest } = instance;
  const signsInHere = auth?.credentialBinding?.owner === "provider";
  const awakeSetup = <S extends ServerProvider>(provider: S): S => {
    const connector = CONNECTORS[provider.driver];
    // Off, or still to be checked, the server says more than that it isn't there.
    const missing = !provider.installed && provider.status === "error" && connector !== undefined;
    return {
      ...provider,
      ...(missing
        ? { message: `${connector} isn't on in this box. Turn it on in Awake, under Connectors.` }
        : {}),
      setup: {
        ...provider.setup,
        canAuthenticate: signsInHere && !missing && provider.setup?.canAuthenticate === true,
        canInstall: false,
      },
    };
  };
  return {
    ...rest,
    ...(signsInHere ? { auth } : {}),
    snapshot: {
      ...snapshot,
      getSnapshot: Effect.suspend(() => snapshot.getSnapshot).pipe(Effect.map(awakeSetup)),
      refresh: Effect.suspend(() => snapshot.refresh).pipe(Effect.map(awakeSetup)),
      streamChanges: Stream.suspend(() => snapshot.streamChanges).pipe(Stream.map(awakeSetup)),
    },
    ...(snapshotForCwd
      ? { snapshotForCwd: (cwd: string) => snapshotForCwd(cwd).pipe(Effect.map(awakeSetup)) }
      : {}),
  };
}
