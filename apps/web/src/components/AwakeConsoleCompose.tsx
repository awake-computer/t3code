import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { LinkedPrompt } from "@t3tools/shared/promptLinks";
import { useMessages } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { awakeConsoleCompose, awakeHomeProject } from "~/awakeConsole";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { dispatchSnapShotComposerFocus } from "~/lib/desktopSnapShot";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readProjects } from "~/state/entities";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { primaryServerConfigAtom } from "~/state/server";

import { placeLinkedPrompt } from "./promptLinks/linkedPrompt";

/**
 * Awake: opens a new thread's draft in Home with the prompt Awake's console hands Chat, placed as a
 * prompt link's is, for the member to read and send (Awake's FDD-0062 §6.15). It renders nothing.
 */
export function AwakeConsoleCompose() {
  const m = useMessages();
  const handleNewThread = useNewThreadHandler();
  const { scratchEnvironmentId, openScratchProject } = useScratchProject();

  const place = useEffectEvent(async (prompt: LinkedPrompt): Promise<boolean> => {
    const environmentId = appAtomRegistry.get(primaryEnvironmentIdAtom);
    const cwd = appAtomRegistry.get(primaryServerConfigAtom)?.cwd;
    // Without Home, a draft without a project, as a prompt link with no repository opens.
    let project = awakeHomeProject(readProjects(), environmentId, cwd) ?? null;
    if (project === null) {
      const scratchId = scratchEnvironmentId(environmentId);
      project = scratchId === null ? null : await openScratchProject(scratchId);
    }
    if (project === null) return false;
    const projectRef = scopeProjectRef(project.environmentId, project.id);
    const opened = await handleNewThread(projectRef).catch(() => null);
    if (opened === null) return false;
    placeLinkedPrompt(opened.draftId, prompt, [], m, "awake");
    // A new thread's composer takes the focus as it opens, but a draft open already doesn't.
    requestAnimationFrame(() => requestAnimationFrame(dispatchSnapShotComposerFocus));
    return true;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives Awake's console's bridge the way to open a thread for its prompts while mounted
  useEffect(() => awakeConsoleCompose()?.onCompose(place), []);

  return null;
}
