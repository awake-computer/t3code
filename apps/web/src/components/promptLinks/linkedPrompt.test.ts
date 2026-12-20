import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { useComposerDraftStore } from "~/composerDraftStore";

import type { toastManager } from "../ui/toast";
import { placeLinkedPrompt } from "./linkedPrompt";

const { add, close } = vi.hoisted(() => ({
  add: vi.fn<typeof toastManager.add>(() => "toast-1"),
  close: vi.fn<typeof toastManager.close>(),
}));
vi.mock("../ui/toast", () => ({ toastManager: { add, close } }));

const target = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("t1"),
};
const prompt = { text: "Free some space.", hiddenCharacters: 0 };

function setup(draft: string) {
  add.mockClear();
  close.mockClear();
  useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  if (draft.length > 0) useComposerDraftStore.getState().setPrompt(target, draft);
}

const draftText = () => useComposerDraftStore.getState().getComposerDraft(target)?.prompt;
// The toast's handlers ignore their click event.
const action = (props: unknown) => props as { children: unknown; onClick: () => void };

describe("a prompt placed in a thread's composer", () => {
  it.each([
    {
      source: "link" as const,
      added: "Prompt added from a link",
      ready: "Linked prompt ready",
      replace: "This thread already has a draft. Replace it with the linked prompt?",
    },
    {
      source: "awake" as const,
      added: "Prompt added from Awake",
      ready: "Awake's prompt is ready",
      replace: "This thread already has a draft. Replace it with Awake's prompt?",
    },
  ])("says it came from $source", ({ source, added, ready, replace }) => {
    const place = () =>
      source === "link"
        ? placeLinkedPrompt(target, prompt)
        : placeLinkedPrompt(target, prompt, [], source);

    setup("");
    place();
    expect(draftText()).toBe(prompt.text);
    expect(add).toHaveBeenCalledExactlyOnceWith({
      type: "info",
      title: added,
      description: "Read it before you send.",
    });

    // A draft with text of its own is replaced only when the member says so.
    setup("My own words.");
    place();
    expect(draftText()).toBe("My own words.");
    const asked = add.mock.calls[0]?.[0];
    expect(asked).toMatchObject({ type: "info", title: ready, description: replace, timeout: 0 });
    const replaceDraft = action(asked?.actionProps);
    expect(replaceDraft.children).toBe("Replace draft");
    replaceDraft.onClick();
    expect(close).toHaveBeenCalledWith("toast-1");
    expect(draftText()).toBe(prompt.text);
    expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ title: added }));
  });
});
