// @effect-diagnostics-next-line nodeBuiltinImport:off -- Vite config runs before any Effect runtime.
import * as NodeFS from "node:fs";

import type { Plugin } from "vite-plus";

/** Another name and mark for the app, set at build time by T3CODE_BRAND. Awake's build sets one. */
export type AppBrand = "awake";

export function resolveAppBrand(value: string | undefined): AppBrand | undefined {
  const brand = value?.trim().toLowerCase() ?? "";
  if (brand === "") return undefined;
  if (brand === "awake") return brand;
  throw new Error(`T3CODE_BRAND must be "awake" or unset, got "${value}".`);
}

// Awake's Paper and Soft dark grounds, from its design tokens.
const AWAKE_LIGHT = "#f5f4f2";
const AWAKE_DARK = "#262626";

// The script that titles the desktop app's window from its preload. Awake's build has no desktop
// app, and leaves the script out, so the page keeps one inline script: the one the release's
// branding step moves into a file (scripts/lib/awake-boot-script.ts), since the gateway that
// serves Awake Chat takes scripts from the page's own host.
const DESKTOP_TITLE_SCRIPT = [
  "    <script>",
  "      // Desktop's preload injects branding before page scripts. Titling before the <title> below",
  "      // parses keeps Electron from reporting the web build's channel to the window first.",
  "      const desktopDisplayName = window.desktopBridge?.getAppBranding?.()?.displayName;",
  "      if (desktopDisplayName) document.title = desktopDisplayName;",
  "    </script>",
  "",
].join("\n");

function awakeReplacements(): ReadonlyArray<readonly [string, string]> {
  const mark = NodeFS.readFileSync(
    new URL("../../../assets/awake/awake-mark.svg", import.meta.url),
    "utf8",
  ).trim();
  const markUrl = `data:image/svg+xml,${encodeURIComponent(mark)}`;
  return [
    ["<title>T3 Code</title>", "<title>Awake Chat</title>"],
    [DESKTOP_TITLE_SCRIPT, ""],
    ['aria-label="T3 Code splash screen"', 'aria-label="Awake Chat splash screen"'],
    ['src="/apple-touch-icon.png" alt="T3 Code"', `src="${markUrl}" alt="Awake Chat"`],
    [
      '<meta name="theme-color" content="#000000" />',
      `<meta name="theme-color" content="${AWAKE_LIGHT}" />`,
    ],
    ['const LIGHT_BACKGROUND = "#ffffff";', `const LIGHT_BACKGROUND = "${AWAKE_LIGHT}";`],
    ['const DARK_BACKGROUND = "#000000";', `const DARK_BACKGROUND = "${AWAKE_DARK}";`],
    ['background: "#ffffff",', `background: "${AWAKE_LIGHT}",`],
    ['background: "#000000",', `background: "${AWAKE_DARK}",`],
    ["background: #ffffff;", `background: ${AWAKE_LIGHT};`],
    ["background: #000000;", `background: ${AWAKE_DARK};`],
    ["--boot-error-bg: #ffffff;", `--boot-error-bg: ${AWAKE_LIGHT};`],
    ["--boot-error-bg: #000000;", `--boot-error-bg: ${AWAKE_DARK};`],
  ];
}

// The boot screen's database migration progress, which only the desktop app's preload reports.
// Awake's build leaves it out with the title script.
function withoutDesktopMigrationScript(html: string): string {
  const scripts = html.match(/ {4}<script>\n[\s\S]*?\n {4}<\/script>\n/g) ?? [];
  const [migration, ...others] = scripts.filter((script) =>
    script.includes("window.desktopBridge?.getDatabaseMigrationProgress"),
  );
  if (migration === undefined || others.length > 0) {
    throw new Error("brand-html: index.html should hold one migration progress script.");
  }
  return html.replace(migration, () => "");
}

/** Awake's name, mark and grounds on the page shown before the app mounts. */
export function brandIndexHtml(html: string): string {
  let branded = withoutDesktopMigrationScript(html);
  for (const [from, to] of awakeReplacements()) {
    // Exactly once each, so a changed index.html fails the build rather than ship half branded.
    if (branded.split(from).length !== 2) {
      throw new Error(`brand-html: index.html should hold ${JSON.stringify(from)} once.`);
    }
    branded = branded.replace(from, () => to);
  }
  // One inline script, and no other: the branding step has one file to move it into.
  const inlineScripts = branded.split("<script>").length - 1;
  if (inlineScripts !== 1) {
    throw new Error(`brand-html: index.html should hold one inline script, not ${inlineScripts}.`);
  }
  return branded;
}

export function brandHtmlPlugin(brand: AppBrand | undefined): Plugin | undefined {
  if (brand === undefined) return undefined;
  return {
    name: "t3code:brand-html",
    transformIndexHtml: { order: "pre", handler: brandIndexHtml },
  };
}
