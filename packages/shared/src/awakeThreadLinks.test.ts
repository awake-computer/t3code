import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { awakeThreadLink, awakeWorkspace } from "./awakeThreadLinks.ts";
import {
  formatHostedThreadLink,
  hostedThreadLink,
  parseThreadLinkHref,
  replaceThreadLinks,
  threadLinkRefs,
} from "./threadLinks.ts";

const live = "https://app.awake.computer";
const dev = "https://app.dev.awake.computer";
const selfHosted = "https://awake.contoso.com";
const thread = {
  environmentId: EnvironmentId.make("6f9b3f6e-6f0c-4d7a-9d53-0f1d2c3b4a59"),
  threadId: ThreadId.make("thread:mcp:1.2"),
};
const fragment = "#chat=%2F6f9b3f6e-6f0c-4d7a-9d53-0f1d2c3b4a59%2Fthread%3Amcp%3A1%2E2";
const link = `${live}/workspace${fragment}`;

describe("Awake's thread links", () => {
  it("opens the thread in the console's workspace, as link.ts there reads it", () => {
    expect(awakeThreadLink(thread, awakeWorkspace(live))).toBe(link);
    const asked = new URL(link).hash.slice("#chat=".length);
    expect(decodeURIComponent(asked)).toBe(`/${thread.environmentId}/${thread.threadId}`);
  });

  it("names the thread's box, whose name may hold any letter", () => {
    expect(awakeWorkspace(dev, "maya-chen")).toBe(`${dev}/workspace?box=maya-chen`);
    const named = new URL(awakeThreadLink(thread, awakeWorkspace(live, "josé-núñez")));
    expect(named.searchParams.get("box")).toBe("josé-núñez");
    expect(named.hash).toBe(fragment);
  });

  it("is what T3 Code's own copy writes, given a workspace for its hosted app", () => {
    const workspace = awakeWorkspace(live, "maya-chen");
    expect(hostedThreadLink(thread, workspace)).toBe(`${workspace}${fragment}`);
    expect(formatHostedThreadLink(thread, "Fix it", workspace)).toBe(
      `[Fix it](${workspace}${fragment})`,
    );
  });

  it("is read back as the thread, in text as well", () => {
    for (const written of [link, awakeThreadLink(thread, awakeWorkspace(dev, "josé-núñez"))]) {
      expect(parseThreadLinkHref(written)).toEqual({ ...thread, hosted: true });
      expect(threadLinkRefs(`See ${written}.`, thread.environmentId)).toEqual([thread]);
      expect(replaceThreadLinks(`See ${written}.`, () => "it")).toBe("See it.");
    }
  });

  it("is a self-hosted console's only where the page names that console", () => {
    const workspace = awakeWorkspace(selfHosted, "maya-chen");
    const written = awakeThreadLink(thread, workspace);
    expect(parseThreadLinkHref(written)).toBeNull();
    expect(parseThreadLinkHref(written, [live, "", workspace])).toEqual({
      ...thread,
      hosted: true,
    });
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
      link.replace(live, "https://app.awake.computer@evil.test"),
      link.replace(live, "http://app.awake.computer"),
    ]) {
      expect(parseThreadLinkHref(other, [selfHosted]), other).toBeNull();
    }
  });
});
