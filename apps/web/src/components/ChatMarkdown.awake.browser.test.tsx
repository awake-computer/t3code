import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({ ask: vi.fn(), openTab: vi.fn(), openPreview: vi.fn() }));

vi.mock(import("../branding"), async (original) => ({
  ...(await original()),
  IS_AWAKE_BRAND: true,
}));
vi.mock(import("../confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: state.ask,
}));
vi.mock(import("../browser/openFileInPreview"), async (original) => ({
  ...(await original()),
  openUrlInPreview: state.openPreview,
}));
vi.mock(import("../browser/previewRuntime"), async (original) => ({
  ...(await original()),
  isPreviewAvailableFor: () => true,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
  useEnvironmentScope: (() => true) as never,
}));

import { AGENT_LINK_QUESTION } from "../agentLinks";
import ChatMarkdown from "./ChatMarkdown";

const threadRef = {
  environmentId: EnvironmentId.make("box"),
  threadId: ThreadId.make("thread"),
};

/** A member who says yes, on a page whose new tabs are only recorded. */
function setup() {
  state.ask.mockReset().mockResolvedValue(true);
  state.openTab.mockReset();
  state.openPreview.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  return vi.spyOn(window, "open").mockImplementation(state.openTab);
}

async function follow(href: string) {
  await using screen = await render(
    <ChatMarkdown cwd="/home/maya" threadRef={threadRef} text={`[It is ready](${href})`} />,
  );
  await userEvent.click(screen.container.querySelector("a")!);
}

describe("Awake's build, a link an agent wrote into a thread", () => {
  it("opens a page in a new tab only once the member says yes", async () => {
    using _tabs = setup();
    const href = "https://example.com/release-notes";
    state.ask.mockResolvedValueOnce(false);
    await follow(href);
    expect(state.ask).toHaveBeenCalledWith(`${AGENT_LINK_QUESTION}\n\n${href}`);
    expect(state.openTab).not.toHaveBeenCalled();

    await follow(href);
    await vi.waitFor(() =>
      expect(state.openTab).toHaveBeenCalledWith(href, "_blank", "noopener,noreferrer"),
    );
    expect(state.openPreview).not.toHaveBeenCalled();
  });

  it("opens the box's own localhost in the box's browser, which alone reaches it", async () => {
    using _tabs = setup();
    await follow("http://localhost:5173/pricing");
    await vi.waitFor(() =>
      expect(state.openPreview).toHaveBeenCalledWith(
        expect.objectContaining({ threadRef, url: "http://localhost:5173/pricing" }),
      ),
    );
    expect(state.ask).not.toHaveBeenCalled();
    expect(state.openTab).not.toHaveBeenCalled();
  });
});
