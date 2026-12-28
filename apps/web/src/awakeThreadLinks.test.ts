import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { describe, expect, it } from "vite-plus/test";

import { threadLinkHome } from "./awakeThreadLinks";
import { promptLinkFor } from "./components/promptLinks/copyPromptLink";

const page = "https://chat-abc.dev-usc1-p01.awake-usercontent.com";
const environment = { label: "maya-chen" };
const thread = {
  environmentId: EnvironmentId.make("6f9b3f6e-6f0c-4d7a-9d53-0f1d2c3b4a59"),
  threadId: ThreadId.make("thread-1"),
};
const copied = (home: string) => threadChipCopyTarget(thread, "Fix the build", home).value;

describe("threadLinkHome", () => {
  it("opens a copied thread in its box's workspace, on the console the server names", () => {
    const served = { awakeConsoleOrigin: "https://awake.contoso.com", environment };
    expect(copied(threadLinkHome(true, served, page))).toBe(
      `https://awake.contoso.com/workspace?box=maya-chen#chat=%2F${thread.environmentId}%2Fthread-1`,
    );
  });

  it("stays on the page's own origin where no console is named, never T3's site", () => {
    const unnamed = [null, { environment }, { awakeConsoleOrigin: "javascript:x", environment }];
    for (const served of unnamed) {
      expect(copied(threadLinkHome(true, served, page))).toBe(
        `${page}/threads/${thread.environmentId}/thread-1`,
      );
    }
  });

  it("leaves T3 Code's own build its hosted app", () => {
    const served = { awakeConsoleOrigin: "https://app.awake.computer", environment };
    expect(threadLinkHome(false, served, page)).toBe("https://app.t3.codes");
  });
});

describe("promptLinkFor", () => {
  it("offers no prompt link in Awake's build, since it would name T3's site", () => {
    expect(promptLinkFor("Fix the build", undefined, true)).toBeNull();
    expect(promptLinkFor("Fix the build", undefined, false)).toContain("/new?prompt=");
  });
});
