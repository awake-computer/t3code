import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { expect, it } from "vite-plus/test";

import { awakeWords } from "./names";

// Awake's build renames T3 Code in every message (metro.awake.cjs), and leaves T3's own services
// their names. This finds what that misses: a name outside a message, a service's name on a screen,
// and T3's web addresses. A file is listed below with why its names never show in Awake's build.

const NO_T3_CONNECT = "Awake's build has no T3 Connect (app.config.awake.ts), so it never shows";
const BOX_SHEET = "Awake's build opens the box sheet instead (Stack.tsx)";
const ABOUT = "Awake's build opens About instead (Stack.tsx)";
const NO_WIDGETS = "Awake's build has no widgets or Live Activities (app.config.awake.ts)";
const NAMES = "It says what the names are";

const NAMED: Readonly<Record<string, string>> = {
  "Stack.tsx": NO_T3_CONNECT,
  "components/BrandMark.tsx": "Awake's build shows its own mark there",
  "components/T3Wordmark.tsx": "Awake's build shows its own mark there",
  "connection/platform.ts": NO_T3_CONNECT,
  "features/agent-awareness/remoteRegistration.ts": NO_WIDGETS,
  "features/awake/gtNamed.ts": NAMES,
  "features/awake/names.ts": NAMES,
  "features/awake/sampleRows.ts": NAMES,
  "features/cloud/AccountView.tsx": NO_T3_CONNECT,
  "features/cloud/ConnectOnboardingRouteScreen.tsx": NO_T3_CONNECT,
  "features/cloud/T3ConnectProfilePage.tsx": NO_T3_CONNECT,
  "features/connection/CloudEnvironmentRows.tsx": NO_T3_CONNECT,
  "features/connection/ConnectDeviceApprovalCoordinator.tsx": NO_T3_CONNECT,
  "features/connection/ConnectionEnvironmentRow.tsx": BOX_SHEET,
  "features/connection/ConnectionsNewRouteScreen.tsx": BOX_SHEET,
  "features/connection/PullRequestRoutingSettings.tsx": BOX_SHEET,
  "features/connection/WelcomeRouteScreen.tsx": "Awake's build signs in to Awake instead (App.tsx)",
  "features/connection/connectDeviceApproval.ts": NO_T3_CONNECT,
  "features/diagnostics/SettingsDiagnosticsRouteScreen.tsx": ABOUT,
  "features/diagnostics/crash-log-model.ts": ABOUT,
  "features/settings/EnvironmentRoutesSection.tsx": BOX_SHEET,
  "features/settings/OutdatedServerUpdateSection.tsx": BOX_SHEET,
  "features/settings/SettingsEnvironmentDetailRouteScreen.tsx": BOX_SHEET,
  "features/settings/SettingsNotificationsRouteScreen.tsx": NO_T3_CONNECT,
  "features/settings/SettingsRouteScreen.tsx": NO_T3_CONNECT,
  "features/settings/ThreadSettingsSections.tsx": "A box's server takes no feedback for T3's team",
  "features/threads/FeedbackRequestCard.tsx": "A box's server takes no feedback for T3's team",
  "features/threads/LinkRequestCard.tsx": NO_T3_CONNECT,
  "features/threads/ThreadComposer.tsx": NO_WIDGETS,
  "features/threads/ThreadQueueControl.tsx": NO_WIDGETS,
  "features/threads/ThreadRouteScreen.tsx": NO_WIDGETS,
  "features/threads/useStartSideChat.ts": NO_WIDGETS,
  "lib/appName.ts": NAMES,
  "state/use-remote-environment-registry.ts": NO_T3_CONNECT,
  "widgets/AgentActivityWidget.tsx": NO_WIDGETS,
  "widgets/SubscriptionUsage.android.tsx": NO_WIDGETS,
  "widgets/SubscriptionUsage.tsx": NO_WIDGETS,
  "widgets/agentActivityWidgetTimeline.ts": NO_WIDGETS,
};

const ADDRESSED: Readonly<Record<string, string>> = {
  "apps/mobile/src/features/settings/lib/legal-document-url.ts": ABOUT,
  "packages/client-runtime/src/githubStarPrompt.ts": "The app doesn't ask for a star",
  "packages/client-runtime/src/threadRowPreviewThreads.ts":
    "Sample rows (sampleRows.ts), whose links open nothing",
  "packages/contracts/src/environmentHttp.ts": NO_T3_CONNECT,
  "packages/contracts/src/t3ProjectFile.ts": "The schema a project's t3.json names",
  "packages/shared/src/cliRelease.ts": BOX_SHEET,
  "packages/shared/src/connectAuth.ts":
    "Awake's threads have Awake's links (threadLink.ts), and its prompts none (ThreadFeed.tsx)",
  "packages/shared/src/providerAuthReturnUrl.ts": "An address the web app may return to",
};

type Node = { readonly type: string; readonly [key: string]: unknown };
const babel: { parseSync: (code: string, options: object) => Node } = NodeModule.createRequire(
  import.meta.url,
)("@babel/core");

const APP = NodePath.resolve(import.meta.dirname, "../..");
const REPO = NodePath.resolve(APP, "../../..");
// What builds a message; a screen's own `resolve` and `messages` only show one.
const MESSAGE_TAGS = new Set(["gt", "msg", "m"]);

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value;

function nameOf(node: Node | undefined): string {
  return node?.type === "CallExpression" ? nameOf(node.callee as Node) : String(node?.name);
}

function wordsOf(node: Node): string {
  if (node.type === "StringLiteral" || node.type === "JSXText") return node.value as string;
  if (node.type !== "TemplateElement") return "";
  return (node.value as { cooked?: string }).cooked ?? "";
}

/** The strings under `node` that name T3 once Awake's build has renamed its messages. */
function t3Names(node: Node, inMessage = false): string[] {
  // A module's path or a type is never shown.
  if (/^(?:Import|Export(?:All|Named))Declaration$/.test(node.type) && node.source) return [];
  if (node.type.startsWith("TS") && !/Expression$/.test(node.type)) return [];
  const message =
    inMessage ||
    (node.type === "TaggedTemplateExpression" && MESSAGE_TAGS.has(nameOf(node.tag as Node))) ||
    (node.type === "CallExpression" && MESSAGE_TAGS.has(nameOf(node)));
  const words = wordsOf(node);
  const shown = message ? awakeWords(words) : words;
  return [
    ...(/\bT3\b/.test(shown) ? [shown.trim().replace(/\s+/g, " ")] : []),
    ...Object.values(node)
      .flat()
      .filter(isNode)
      .flatMap((child) => t3Names(child, message)),
  ];
}

const parse = (code: string, filename: string) =>
  babel.parseSync(code, {
    babelrc: false,
    configFile: false,
    filename,
    parserOpts: { plugins: ["typescript", "jsx"] },
  });

const sources = (directory: string) =>
  NodeFS.readdirSync(directory, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll(NodePath.sep, "/"))
    .filter(
      (name) => /\.tsx?$/.test(name) && !name.includes(".test.") && !name.includes("showcase/"),
    );

it("names T3 only where Awake's build never shows it", () => {
  const found = new Map<string, string[]>();
  for (const name of sources(APP)) {
    const code = NodeFS.readFileSync(NodePath.join(APP, name), "utf8");
    if (!/\bT3\b/.test(code)) continue;
    const names = t3Names(parse(code, name));
    if (names.length > 0) found.set(name, names);
  }
  const unlisted = [...found].filter(([name]) => !(name in NAMED));
  expect(Object.fromEntries(unlisted)).toEqual({});
  // One that no longer names T3 leaves the list.
  expect(Object.keys(NAMED).filter((name) => !found.has(name))).toEqual([]);
});

it("links to T3's sites only where Awake's build never opens them", () => {
  const found = new Set<string>();
  for (const directory of [
    "apps/mobile/src",
    "packages/client-runtime/src",
    "packages/shared/src",
  ].concat("packages/contracts/src")) {
    for (const name of sources(NodePath.join(REPO, directory))) {
      const code = NodeFS.readFileSync(NodePath.join(REPO, directory, name), "utf8");
      // A comment opens nothing.
      const lines = code.split("\n").filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line));
      if (/\bt3\.(?:codes|chat|gg|sh)\b|pingdotgg/.test(lines.join("\n"))) {
        found.add(`${directory}/${name}`);
      }
    }
  }
  expect([...found].filter((name) => !(name in ADDRESSED))).toEqual([]);
  expect(Object.keys(ADDRESSED).filter((name) => !found.has(name))).toEqual([]);
});

it("sees a name in plain text and in <T>, but not one Awake's build renames", () => {
  const names = (code: string) => t3Names(parse(code, "example.tsx"));
  expect(names('const label = "T3 Code";')).toEqual(["T3 Code"]);
  expect(names("const text = <T>Open T3 Code</T>;")).toEqual(["Open T3 Code"]);
  expect(names("gt`Open T3 Code`; m(msg('Open T3 Code'));")).toEqual([]);
  expect(names("gt`Open ${{ product: 'T3 Code' }}`")).toEqual([]);
  expect(names("gt({ context: 'x' })`Set up ${{ product: 'T3 Connect' }}`")).toEqual([
    "T3 Connect",
  ]);
  expect(names("import x from 'T3'; type Y = 'T3';")).toEqual([]);
});
