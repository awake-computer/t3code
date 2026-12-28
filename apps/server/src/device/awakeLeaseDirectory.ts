import type * as Path from "effect/Path";

import { awakeBuild } from "../config.ts";

/**
 * The directory whose `device` folder holds each lease's agent-device state: the server's own, but
 * in Awake's build the user's private runtime directory. A box's /home is its volume's root, which
 * the group can write, and agent-device refuses a state directory under one.
 */
export const leaseStateRoot = (
  stateDir: string,
  environment: NodeJS.ProcessEnv,
  path: Path.Path,
): string => {
  const runtimeDir = environment.XDG_RUNTIME_DIR?.trim();
  return awakeBuild && runtimeDir && path.isAbsolute(runtimeDir)
    ? path.join(runtimeDir, "awake-chat")
    : stateDir;
};
