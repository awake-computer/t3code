import { useAtomValue } from "@effect/atom-react";
import type { AwakeBoxSummary, AwakeConsole } from "@t3tools/client-runtime/connection";
import type { EnvironmentCatalogState } from "@t3tools/client-runtime/state/connections";
import { errorDisplayMessage, resolveMarkedText } from "@t3tools/client-runtime/errors";
import type { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import { awakeConfig } from "./appConfig";
import { askAwake, readAwakeBoxes } from "./boxRequest";
import { boxWords } from "./boxWords";
import { awakeBoxAtom, awakeBoxesAtom, chosenBoxAtom, unmetBoxesAtom } from "./boxes";

/** The name of the Awake box behind an environment; null for any other environment. */
export function boxNameOf(
  catalog: EnvironmentCatalogState,
  environmentId: EnvironmentId,
): string | null {
  const target = catalog.entries.get(environmentId)?.target;
  return target?._tag === "AwakeBoxConnectionTarget" ? target.box : null;
}

/** Opens the sheet on the box the app's head names, or on `box`, which the head then names. */
export function openBoxSheet(box?: string) {
  if (box !== undefined) appAtomRegistry.set(chosenBoxAtom, box);
  if (rootNavigationRef.isReady()) rootNavigationRef.navigate("Connections");
}

/**
 * Opens the sheet of an environment's box if the box is at rest, and says whether it did: there is
 * nothing to retry then, as only the member's Wake brings it up.
 */
export function openSheetAtRest(catalog: EnvironmentCatalogState, id: EnvironmentId): boolean {
  const name = boxNameOf(catalog, id);
  const box = appAtomRegistry.get(awakeBoxesAtom).boxes?.find((listed) => listed.name === name);
  if (box === undefined || box.phase === "awake") return false;
  openBoxSheet(box.name);
  return true;
}

/**
 * What a box is doing, in a line, while it isn't awake: an environment's box, or without one the
 * box at the app's head. It's null while the box is awake, and in T3 Code's own build. T3 Code's
 * connection knows only that it can't connect, so this stands in for its words.
 */
export function useBoxAtRest(environmentId?: EnvironmentId | null): string | null {
  const m = useMessages();
  const head = useAtomValue(awakeBoxAtom);
  const { boxes } = useAtomValue(awakeBoxesAtom);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const name = environmentId ? boxNameOf(catalog, environmentId) : null;
  const box = environmentId ? boxes?.find((listed) => listed.name === name) : head;
  return box === undefined || box === null || box.phase === "awake" ? null : boxWords(box, m).title;
}

/** Whether Awake's own state stands in for T3 Code's empty screens: none of the boxes is open. */
export function useNoBoxOpen(): boolean {
  const { state } = useWorkspaceState();
  return awakeConfig !== null && !state.hasReadyEnvironment;
}

/** How the app's own connection to a box that is awake goes. */
export type BoxOpening =
  | { readonly step: "open" | "opening" }
  | { readonly step: "failed"; readonly error: string | null; readonly retry: () => void };

export function useBoxOpening(box: AwakeBoxSummary | null): BoxOpening {
  const m = useMessages();
  const { environments } = useWorkspaceState();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const unmet = useAtomValue(unmetBoxesAtom);
  const retryNow = useAtomCommand(environmentCatalog.retryNow, "box retry");
  const environment = environments.find(
    ({ environmentId }) => box !== null && boxNameOf(catalog, environmentId) === box.name,
  );
  if (environment === undefined) {
    // A box this phone never met: its chat may still be starting, unless it was refused.
    const error = box === null ? undefined : unmet.get(box.name);
    return error?._tag === "ConnectionBlockedError"
      ? {
          step: "failed",
          error: errorDisplayMessage(error, m),
          retry: () => void readAwakeBoxes().catch(() => {}),
        }
      : { step: "opening" };
  }
  switch (environment.connectionState) {
    case "connected":
      return { step: "open" };
    case "error":
    case "offline":
    case "unsupported":
      return {
        step: "failed",
        error: environment.i18nConnectionError
          ? resolveMarkedText(environment.i18nConnectionError, m)
          : environment.connectionError,
        retry: () => void retryNow(environment.environmentId),
      };
    case "available":
    case "connecting":
    case "reconnecting":
      return { step: "opening" };
  }
}

type Awake = AwakeConsole.AwakeConsole["Service"];

/**
 * Asks Awake for something of `box`, one thing at a time. `asking` names what waits for an answer,
 * and `refusal` is why Awake didn't do the last, until the box moves on or something else is asked.
 */
export function useAskAwake(box: AwakeBoxSummary | null) {
  const about = `${box?.name} ${box?.phase}`;
  const [asked, setAsked] = useState<{
    readonly what: string;
    readonly about: string;
    readonly answer: AwakeConsole.AwakeBoxRefusal | "waiting" | null;
  } | null>(null);
  const ask = (what: string, request: Parameters<typeof askAwake>[0]) => {
    setAsked({ what, about, answer: "waiting" });
    void askAwake(request)
      .catch((): AwakeConsole.AwakeBoxRefusal => "other")
      .then((answer) => setAsked({ what, about, answer }));
  };
  return {
    asking: asked?.answer === "waiting" ? asked.what : null,
    refusal: asked?.about === about && asked.answer !== "waiting" ? asked.answer : null,
    ask,
    wake: () => {
      if (box !== null) ask("wake", (awake: Awake) => awake.wake(box.name));
    },
  };
}
