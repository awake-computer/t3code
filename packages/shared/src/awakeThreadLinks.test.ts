import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { awakeThreadLink } from "./awakeThreadLinks.ts";
import { parseThreadLinkHref, replaceThreadLinks, threadLinkRefs } from "./threadLinks.ts";

const live = "https://app.awake.computer";
const dev = "https://app.dev.awake.computer";
const thread = {
  environmentId: EnvironmentId.make("6f9b3f6e-6f0c-4d7a-9d53-0f1d2c3b4a59"),
  threadId: ThreadId.make("thread:mcp:1.2"),
};
const other = { main: false, displayName: "data-eng" };
const link = `${live}/workspace#chat=%2F6f9b3f6e-6f0c-4d7a-9d53-0f1d2c3b4a59%2Fthread%3Amcp%3A1%2E2`;

describe("Awake's thread links", () => {
  it("opens the thread in the console's workspace, as link.ts there reads it", () => {
    expect(awakeThreadLink(thread, live)).toBe(link);
    const fragment = new URL(link).hash.slice("#chat=".length);
    expect(decodeURIComponent(fragment)).toBe(`/${thread.environmentId}/${thread.threadId}`);
  });

  it("names a box other than the main one", () => {
    expect(awakeThreadLink(thread, live, { main: true, displayName: "main-box" })).toBe(link);
    expect(awakeThreadLink(thread, dev, other)).toBe(
      link.replace(live, dev).replace("/workspace", "/workspace?box=data-eng"),
    );
  });

  it("is read back as the thread, in text as well", () => {
    for (const written of [link, awakeThreadLink(thread, dev, other)]) {
      expect(parseThreadLinkHref(written)).toEqual({ ...thread, hosted: true });
      expect(threadLinkRefs(`See ${written}.`, thread.environmentId)).toEqual([thread]);
      expect(replaceThreadLinks(`See ${written}.`, () => "it")).toBe("See it.");
    }
  });

  it("is nothing else at Awake's address", () => {
    for (const other of [
      `${live}/workspace`,
      `${live}/workspace#chat`,
      `${live}/workspace#chat=%2Fenv`,
      `${live}/workspace#chat=%2Fenv%2Fthread%2Fextra`,
      `${live}/settings#chat=%2Fenv%2Fthread`,
      `${live}/workspace?next=x#chat=%2Fenv%2Fthread`,
      link.replace(live, "https://app.awake.computer.evil.test"),
      link.replace(live, "http://app.awake.computer"),
    ]) {
      expect(parseThreadLinkHref(other), other).toBeNull();
    }
  });
});
