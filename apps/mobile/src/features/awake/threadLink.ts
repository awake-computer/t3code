import type { ScopedThreadRef } from "@t3tools/contracts";
import { awakeThreadLink, awakeWorkspace } from "@t3tools/shared/awakeThreadLinks";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../state/atom-registry";
import { awakeConfig } from "./appConfig";
import { awakeBoxesAtom } from "./boxes";
import { boxNameOf } from "./useAwakeBox";

/** The link a member copies for a thread: Awake's console opens it, and T3 Code's own app its own. */
export function threadWebLink(ref: ScopedThreadRef): string {
  if (awakeConfig === null) return hostedThreadLink(ref);
  const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
  const name = boxNameOf(catalog, ref.environmentId);
  const box = appAtomRegistry.get(awakeBoxesAtom).boxes?.find((listed) => listed.name === name);
  return awakeThreadLink(ref, awakeWorkspace(awakeConfig.consoleOrigin, box?.displayName));
}
