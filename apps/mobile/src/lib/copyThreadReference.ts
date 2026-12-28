import type { ThreadReferenceCopyTarget } from "@t3tools/client-runtime/thread-reference";
import type { ThreadContextRecord } from "@t3tools/contracts";
import * as Haptics from "expo-haptics";

import { threadWebLink } from "../features/awake/threadLink";
import { writeComposerContextClipboard } from "./composerContextClipboard";
import { tryCopyTextWithHaptic } from "./copyTextWithHaptic";

/** Resolves false, after logging why, when the clipboard write fails. */
export async function copyThreadReference(target: ThreadReferenceCopyTarget): Promise<boolean> {
  if (!target.fragment)
    return tryCopyTextWithHaptic(target.value, { target: target.clipboardTarget });
  const thread = target.fragment.records.find(
    (record): record is ThreadContextRecord => record.kind === "thread",
  );
  try {
    await writeComposerContextClipboard(
      thread ? threadWebLink(thread) : target.value,
      target.fragment,
    );
  } catch (error) {
    console.error(`Failed to copy ${target.clipboardTarget} to the clipboard.`, error);
    return false;
  }
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  return true;
}
