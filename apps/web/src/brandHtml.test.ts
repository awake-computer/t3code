// oxlint-disable effecttsgo/node-builtin-import -- reads the real index.html from disk.
import * as NodeFSP from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";

import { brandHtmlPlugin, brandIndexHtml, brandPage, resolveAppBrand } from "../vite/brandHtml";

describe("brandIndexHtml", () => {
  it("puts Awake's name, mark and grounds on the page before the app mounts", async () => {
    const html = await NodeFSP.readFile(new URL("../index.html", import.meta.url), "utf8");
    const branded = brandIndexHtml(html);
    expect(branded).toContain("<title>Awake Chat</title>");
    expect(branded).toContain('alt="Awake Chat"');
    expect(branded).toContain('src="data:image/svg+xml,');
    expect(branded).toContain('const LIGHT_BACKGROUND = "#f5f4f2";');
    expect(branded).toContain('const DARK_BACKGROUND = "#262626";');
    expect(branded).not.toContain("T3 Code");
    expect(branded).not.toContain("#ffffff");
  });

  it("leaves the page one inline script, which the release moves into a file", async () => {
    const html = await NodeFSP.readFile(new URL("../index.html", import.meta.url), "utf8");
    expect(html.split("<script>").length - 1).toBe(3);
    const branded = brandIndexHtml(html);
    expect(branded.split("<script>").length - 1).toBe(1);
    expect(branded).not.toContain("desktopBridge?.getAppBranding");
    expect(branded).not.toContain("getDatabaseMigrationProgress");
    expect(branded).not.toContain('id="boot-shell-progress');
    expect(branded).toContain('<img id="boot-shell-logo"');
  });

  it("refuses a page it cannot brand whole", async () => {
    expect(() => brandIndexHtml("<title>T3 Code</title>")).toThrow(/index.html should hold/);
    const html = await NodeFSP.readFile(new URL("../index.html", import.meta.url), "utf8");
    for (const part of [
      '<div id="boot-shell-progress" hidden>',
      "window.desktopBridge?.getDatabaseMigrationProgress",
      "window.desktopBridge?.getAppBranding",
      "<title>T3 Code</title>",
    ]) {
      expect(() => brandIndexHtml(html.replace(part, ""))).toThrow(/index.html should hold/);
    }
  });
});

describe("brandPage", () => {
  it("leaves the EPUB preview as it is, and refuses a page it does not know", async () => {
    const epub = await NodeFSP.readFile(new URL("../epub-preview.html", import.meta.url), "utf8");
    expect(brandPage(epub, "/epub-preview.html")).toBe(epub);
    expect(epub).not.toContain("T3 Code");
    expect(() => brandPage(epub, "/another.html")).toThrow(/index.html should hold/);
  });
});

describe("resolveAppBrand", () => {
  it("builds T3 Code unless the build names Awake, and refuses any other brand", () => {
    expect(resolveAppBrand(undefined)).toBeUndefined();
    expect(resolveAppBrand(" ")).toBeUndefined();
    expect(brandHtmlPlugin(resolveAppBrand(undefined))).toBeUndefined();
    expect(resolveAppBrand("awake")).toBe("awake");
    expect(() => resolveAppBrand("acme")).toThrow(/T3CODE_BRAND/);
  });
});
