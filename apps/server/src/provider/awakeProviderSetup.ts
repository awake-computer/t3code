import type { ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import { awakeBuild } from "../config.ts";

const withoutSetup = <S extends ServerProvider>(snapshot: S): S => ({
  ...snapshot,
  setup: { ...snapshot.setup, canAuthenticate: false, canInstall: false },
});

/**
 * In Awake's build, an agent signs in with its own CLI and the box's bundle installs it, so none
 * offers T3 Code's own sign-in or installer. Every page reads `setup` from the snapshot, and the
 * sign-in service refuses an instance that has no `auth`.
 */
export function withAwakeProviderSetup(
  instance: ProviderInstance,
  awake = awakeBuild,
): ProviderInstance {
  if (!awake) return instance;
  const { auth: _auth, snapshot, snapshotForCwd, ...rest } = instance;
  return {
    ...rest,
    snapshot: {
      ...snapshot,
      getSnapshot: Effect.suspend(() => snapshot.getSnapshot).pipe(Effect.map(withoutSetup)),
      refresh: Effect.suspend(() => snapshot.refresh).pipe(Effect.map(withoutSetup)),
      streamChanges: Stream.suspend(() => snapshot.streamChanges).pipe(Stream.map(withoutSetup)),
    },
    ...(snapshotForCwd
      ? { snapshotForCwd: (cwd: string) => snapshotForCwd(cwd).pipe(Effect.map(withoutSetup)) }
      : {}),
  };
}
