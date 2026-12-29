import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createLocalApi } from "./localApi";

const PULL_REQUEST = "https://github.com/acme/app/pull/1204";

// What a browser gives Chat's frame under the console's Cross-Origin-Opener-Policy: a tab at the
// address asked for, and null whether or not one opened.
function frameInTheConsole(clickIsFresh: boolean): ReadonlyArray<string> {
  const tabs: Array<string> = [];
  const open = (address: string) => {
    tabs.push(address === "" ? "about:blank" : address);
    return null;
  };
  vi.stubGlobal("window", { parent: {}, frameElement: null, open });
  vi.stubGlobal("navigator", { userActivation: { isActive: clickIsFresh } });
  return tabs;
}

describe("a link from Chat in the console's frame", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens one tab, at its address and never blank", async () => {
    const tabs = frameInTheConsole(true);
    await createLocalApi().shell.openExternal(PULL_REQUEST);
    expect(tabs).toEqual([PULL_REQUEST]);
  });

  it("says it can't open once the click is too old for the browser to allow a tab", async () => {
    const tabs = frameInTheConsole(false);
    await expect(createLocalApi().shell.openExternal(PULL_REQUEST)).rejects.toThrow(
      "Unable to open link.",
    );
    expect(tabs).toEqual([]);
  });
});
