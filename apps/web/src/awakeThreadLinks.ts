import { awakeConsoleOriginFrom, type ServerConfig } from "@t3tools/contracts";
import { awakeWorkspace } from "@t3tools/shared/awakeThreadLinks";

import { IS_AWAKE_BRAND } from "./branding";
import { configuredHostedAppUrl } from "./hostedPairing";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { primaryServerConfigAtom } from "./state/server";

type Served = Pick<ServerConfig, "awakeConsoleOrigin"> & {
  readonly environment: Pick<ServerConfig["environment"], "label">;
};

/**
 * Where a copied thread's link opens it: the box's workspace on the console its server names, by
 * the box's name, or T3 Code's hosted app. With no console named, this page's own origin, which
 * serves the thread too: never T3's site, which can't open a box.
 */
export function threadLinkHome(
  awake = IS_AWAKE_BRAND,
  served: Served | null = appAtomRegistry.get(primaryServerConfigAtom),
  page = window.location.origin,
): string {
  if (!awake) return configuredHostedAppUrl();
  const console = awakeConsoleOriginFrom(served?.awakeConsoleOrigin);
  return console === undefined ? page : awakeWorkspace(console, served?.environment.label);
}
