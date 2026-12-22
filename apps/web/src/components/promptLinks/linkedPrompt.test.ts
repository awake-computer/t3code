import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";

import {
  addPreparingComposerImages,
  countPreparingComposerImages,
} from "../chat/preparingComposerImages";
import { toastManager } from "../ui/toast";
import { placeLinkedPrompt } from "./linkedPrompt";

vi.mock("../ui/toast", () => ({ toastManager: { add: vi.fn(() => "toast"), close: vi.fn() } }));
vi.mock("~/lib/attachmentUploadQueue", () => ({ releaseDraftAttachments: vi.fn() }));

const environmentId = EnvironmentId.make("environment-local");
const threadId = ThreadId.make("thread-1");
const threadRef = scopeThreadRef(environmentId, threadId);
const draftId = DraftId.make("draft-1");
const linked = { text: "linked prompt", hiddenCharacters: 0 };

function preparingImage() {
  const file = new File(["image bytes"], "shot.png", { type: "image/png" });
  return { id: "shot", name: file.name, file, hidden: false };
}

beforeEach(() => {
  vi.clearAllMocks();
  useComposerDraftStore.setState({
    draftsByThreadKey: {},
    draftThreadsByThreadKey: {},
    logicalProjectDraftThreadKeyByLogicalProjectKey: {},
  });
});

describe("placeLinkedPrompt", () => {
  it("asks before replacing an image the thread's draft is still preparing", () => {
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(
        scopeProjectRef(environmentId, ProjectId.make("project-1")),
        draftId,
        {
          threadId,
        },
      );
    addPreparingComposerImages(draftId, [preparingImage()]);

    placeLinkedPrompt(threadRef, linked);

    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "").toBe("");
    const ask = vi.mocked(toastManager.add).mock.calls.at(-1)?.[0];
    expect(ask?.actionProps?.children).toBe("Replace draft");

    ask?.actionProps?.onClick?.({} as never);
    expect(countPreparingComposerImages(draftId)).toBe(0);
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(linked.text);
  });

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
    const draftText = () => useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt;
    const place = () =>
      source === "link"
        ? placeLinkedPrompt(threadRef, linked)
        : placeLinkedPrompt(threadRef, linked, undefined, undefined, source);

    place();
    expect(draftText()).toBe(linked.text);
    expect(toastManager.add).toHaveBeenCalledExactlyOnceWith({
      type: "info",
      title: added,
      description: "Read it before you send.",
    });

    // A draft with text of its own is replaced only when the member says so.
    useComposerDraftStore.getState().setPrompt(threadRef, "My own words.");
    place();
    expect(draftText()).toBe("My own words.");
    const ask = vi.mocked(toastManager.add).mock.calls.at(-1)?.[0];
    expect(ask).toMatchObject({ type: "info", title: ready, description: replace, timeout: 0 });
    expect(ask?.actionProps?.children).toBe("Replace draft");

    ask?.actionProps?.onClick?.({} as never);
    expect(toastManager.close).toHaveBeenCalledWith("toast");
    expect(draftText()).toBe(linked.text);
    expect(toastManager.add).toHaveBeenLastCalledWith(expect.objectContaining({ title: added }));
  });
});
