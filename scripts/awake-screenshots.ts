// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/global-timers -- a CI script around a built server and a browser, outside any Effect.
// Seeds T3 Code with its own provider fixtures, sets Awake's theme and gives the browser a session
// as a box does, and captures Awake Chat's main views in Paper and Soft dark at three widths. Every
// capture is attempted, and the run fails if any of them never showed what it waits for. The
// workflow runs it under a box's managed policy, assets/awake/awake-policy.json.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import {
  chromium,
  type Frame,
  type Page,
  type WebSocket,
  type WebSocketRoute,
} from "playwright-core";

const repoRoot = NodeURL.fileURLToPath(new URL("..", import.meta.url));
const { values: options } = NodeUtil.parseArgs({
  options: {
    out: { type: "string", default: NodePath.join(repoRoot, "awake-screenshots") },
    theme: { type: "string", default: NodePath.join(repoRoot, "assets/awake/awake-theme.json") },
    "pull-request": { type: "string", default: "pingdotgg/t3code#30498" },
    port: { type: "string", default: "47731" },
    // Only these views, by name, comma-separated, for a look at a change.
    views: { type: "string" },
  },
});

const T3 = NodePath.join(repoRoot, "apps/server/dist/bin.mjs");
const FIXTURES = NodePath.join(repoRoot, "apps/server/src/provider");
const out = NodePath.resolve(options.out);
const origin = `http://127.0.0.1:${options.port}`;
// The box by a name of its own, as its member's browser has it. There T3 Code signs an agent in
// with a code to paste or enter, where on the server's own machine it waits for a callback.
const boxOrigin = `http://maya-chen.localhost:${options.port}`;
const onlyViews = options.views?.split(",");
const [pullRequestRepository = "", pullRequestNumber = ""] = options["pull-request"].split("#");
const PULL_REQUEST_URL = `https://github.com/${pullRequestRepository}/pull/${pullRequestNumber}`;

const USER_MESSAGE =
  "Make the greeting in src/greeting.ts friendlier, then tell me what you changed.";
const REPLY =
  "I made the greeting friendlier: it now welcomes the person by name, in a template string. " +
  "The change is on this branch, so you can review it in the diff before you open a pull request.";
const REPLY_MARK = "review it in the diff";
// A line only the diff shows: the reply never quotes the code.
const DIFF_MARK = "Good to see you";
// The box names each agent by its driver.
const SET_UP_CLAUDE = "Set up Claude";
const SET_UP_CODEX = "Set up Codex";
// Where the Claude Code a box runs, 2.1.289, sends a member. The page names this host on its buttons.
const CLAUDE_HOST = "claude.com";
const CLAUDE_SIGN_IN_URL =
  `https://${CLAUDE_HOST}/cai/oauth/authorize?code=true&redirect_uri=` +
  encodeURIComponent("https://platform.claude.com/oauth/code/callback");
// The Permissions-Policy of Awake's gateway. It gives no page from a box the microphone, so Awake
// Chat draws none of voice's controls: no microphone button, and no way to Voice's settings.
const GATEWAY_PERMISSIONS =
  "clipboard-read=(), clipboard-write=(self), camera=(), microphone=(), geolocation=(), " +
  "usb=(), serial=(), hid=(), payment=()";
const VOICE_CONTROLS = '[aria-label="Start voice input"], a[href$="/settings/voice"]';
// The id an agent's own theme is published under, for the check that it takes Match Awake's place.
const AGENT_THEME = "agent-made";
// A dev server an agent started on the box, which Awake's console opens in Chat's Browser panel
// (Awake's FDD-0060 §5.4).
const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${String(DEV_SERVER_PORT)}/`;
const DEV_PAGE_TITLE = "Pricing · Acme";
const DEV_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${DEV_PAGE_TITLE}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;color:#1d1d1f;background:#fafaf7}
header{padding:20px 40px;border-bottom:1px solid #e5e5e0;font-weight:600}
main{padding:40px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:20px}
section{border:1px solid #e5e5e0;border-radius:12px;padding:24px;background:#fff}
h2{margin:0 0 8px;font-size:18px}.price{font-size:32px;font-weight:700;margin:8px 0}
button{margin-top:12px;padding:8px 16px;border-radius:8px;border:0;background:#1d1d1f;color:#fff}</style></head>
<body><header>Acme</header><main>
<section><h2>Starter</h2><div class="price">$0</div><p>For trying it out.</p><button>Start</button></section>
<section><h2>Team</h2><div class="price">$24</div><p>Per member, each month.</p><button>Choose Team</button></section>
<section><h2>Enterprise</h2><div class="price">Talk to us</div><p>SSO, SCIM and audit.</p><button>Contact sales</button></section>
</main></body></html>`;

// The box's browser shown alone, which Awake's console frames in its Browser view (FDD-0060 §16).
const AWAKE_BROWSER_PATH = "/awake/browser";
const PREVIEW_STREAM = "/api/preview-stream";

// A stand-in for Awake's console: a page at the console's origin that frames Awake Chat at its own
// path, as the workspace's Chat tab does. At its root it hands Chat a terminal's link once Chat
// says it can open one (protocol v1's {awake: "chat", browser}), as Open in box browser does. At
// the browser alone's path it shows the frame and, if the browser shows nothing, hands it the page.
const CONSOLE_PORT = 5199;
const CONSOLE_ORIGIN = `http://127.0.0.1:${String(CONSOLE_PORT)}`;
const consolePage = (chat: string) => `<!doctype html><html><head><meta charset="utf-8">
<style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style></head>
<body><iframe id="chat"></iframe><script>
const chat = document.getElementById("chat");
chat.src = ${JSON.stringify(chat)} + location.pathname + location.search;
const post = (message) => chat.contentWindow.postMessage(message, ${JSON.stringify(chat)});
const alone = location.pathname === ${JSON.stringify(AWAKE_BROWSER_PATH)};
window.awakePages = [];
window.awakeShown = (shown) => post({ awake: "chat", shown });
addEventListener("message", (event) => {
  if (event.source !== chat.contentWindow || event.origin !== ${JSON.stringify(chat)}) return;
  const data = event.data;
  if (!data || data.awake !== "chat") return;
  if (alone && typeof data.page === "string") window.awakePages.push(data.page);
  if (data.browser !== "ready") return;
  if (alone) post({ awake: "chat", shown: true });
  if (alone ? window.awakePages.at(-1) === "" : location.pathname === "/") {
    post({ awake: "chat", browser: ${JSON.stringify(DEV_SERVER_URL)} });
  }
});
</script></body></html>`;

// The browser Playwright installed for this run, which the server's browser runs in place of its
// own download, as a box's image names its own (Awake's T3CODE_SERVER_BROWSER_EXECUTABLE).
function installedHeadlessShell(): string | undefined {
  const cache = NodePath.join(process.env.HOME ?? "", ".cache", "ms-playwright");
  const builds = NodeFS.existsSync(cache) ? NodeFS.readdirSync(cache) : [];
  for (const build of builds.filter((name) => name.startsWith("chromium_headless_shell-"))) {
    for (const platform of ["chrome-headless-shell-linux64", "chrome-headless-shell-linux-arm64"]) {
      const shell = NodePath.join(cache, build, platform, "chrome-headless-shell");
      if (NodeFS.existsSync(shell)) return shell;
    }
  }
  return undefined;
}

// Whether the page shows `text`, inside shadow roots too, where the diff draws its lines.
const deepTextCheck = (text: string) => `(() => {
  const has = (root) =>
    (root.textContent ?? "").includes(${JSON.stringify(text)}) ||
    [...root.querySelectorAll("*")].some((node) => node.shadowRoot !== null && has(node.shadowRoot));
  return has(document.body);
})()`;
// What a failed capture held in shadow roots, frames and canvases, which page text leaves out.
const DEEP_DUMP = `(() => {
  const parts = [];
  const walk = (root) => {
    for (const node of root.querySelectorAll("*")) {
      if (node.shadowRoot === null) continue;
      const text = (node.shadowRoot.textContent ?? "").replace(/\\s+/g, " ").slice(0, 200);
      parts.push(node.tagName.toLowerCase() + ": " + text);
      walk(node.shadowRoot);
    }
  };
  walk(document);
  const counts = ["iframe", "canvas"].map((tag) => tag + " " + document.querySelectorAll(tag).length);
  return [counts.join(", "), ...parts].join("\\n").slice(0, 2500);
})()`;
// Whether Chat's header is drawn on the page's own ground, or null where it drew no header.
const HEADER_ON_GROUND = `(() => {
  const header = document.querySelector("[data-chat-header]");
  if (header === null) return null;
  const ground = document.createElement("div");
  ground.style.backgroundColor = "var(--background)";
  document.body.append(ground);
  const color = getComputedStyle(ground).backgroundColor;
  ground.remove();
  return getComputedStyle(header).backgroundColor === color;
})()`;

// Awake's build draws Match Awake's header on the page's ground only where Awake's console frames
// Chat, so the console's tab runs straight into it (Awake's FDD-0053 §16).
async function expectHeaderGround(frame: Frame, framed: boolean) {
  const onGround = await frame.evaluate(HEADER_ON_GROUND);
  if (onGround === framed) return;
  const where = framed ? "in the console's frame" : "in a tab of its own";
  const what = onGround === null ? "is missing" : "has the wrong ground";
  throw new Error(`Chat's header ${what} ${where}.`);
}

// Whether the browser alone's tab strip and address row are drawn on the page's own ground, which
// is the console's sheet, or null where it drew neither.
const PANEL_ON_GROUND = `(() => {
  const ground = document.createElement("div");
  ground.style.backgroundColor = "var(--background)";
  document.body.append(ground);
  const color = getComputedStyle(ground).backgroundColor;
  ground.remove();
  const drawn = (element) => {
    for (let node = element; node !== null; node = node.parentElement) {
      const background = getComputedStyle(node).backgroundColor;
      if (background !== "rgba(0, 0, 0, 0)") return background;
    }
    return null;
  };
  const rows = ["[data-right-panel-tabbar]", "[data-surface-subheader]"].map((row) =>
    document.querySelector(row),
  );
  if (rows.some((row) => row === null)) return null;
  return rows.every((row) => drawn(row) === color);
})()`;

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 375, height: 812 },
] as const;
const THEMES = [
  { name: "paper", colorScheme: "light" },
  { name: "soft-dark", colorScheme: "dark" },
] as const;

const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "awake-screenshots-"));
const home = NodePath.join(scratch, "home");
const t3Home = NodePath.join(scratch, "t3");
const bin = NodePath.join(scratch, "bin");
const homeRepo = NodePath.join(home, "src", "home");
const pullRequestRepo = NodePath.join(home, "src", "t3code");
for (const dir of [home, t3Home, bin, homeRepo, pullRequestRepo, out]) {
  NodeFS.mkdirSync(dir, { recursive: true });
}

const codexScript = NodePath.join(scratch, "codex-script.json");
// A Mac's server takes PATH from the login shell, and its terminals too, where a name can be the
// person's own agent, whose login must never run here.
// oxlint-disable-next-line t3code/no-global-process-runtime -- a script outside any Effect.
const onMac = NodeOS.platform() === "darwin";
// Claude Code is signed in once the first file is there, and Codex signed out while the second is.
const claudeSignedIn = NodePath.join(scratch, "claude-signed-in");
const codexSignedOut = NodePath.join(scratch, "codex-signed-out");

// The agents' stand-ins are on the PATH, so a sign-in's terminal shows the command a box runs.
const baseEnv: Record<string, string> = {
  PATH: [bin, process.env.PATH ?? ""].join(NodePath.delimiter),
  HOME: home,
  T3CODE_HOME: t3Home,
  TMPDIR: scratch,
  LANG: "C.UTF-8",
  T3CODE_TELEMETRY_ENABLED: "false",
};
// The box names the environment, and the server reads pull requests with the job's own token.
const headlessShell = installedHeadlessShell();
const serverEnv: Record<string, string> = {
  ...baseEnv,
  AWAKE_BOX_NAME: "maya-chen",
  T3CODE_SERVER_BROWSER_SANDBOX: "0",
  AWAKE_CONSOLE_ORIGIN: CONSOLE_ORIGIN,
  // For the agents' stand-ins: a box's policy takes an agent's own variables out of its settings.
  T3_CODEX_COLLAB_SCRIPT: codexScript,
  T3_CLAUDE_LOGIN_MARKER: claudeSignedIn,
  ...(headlessShell ? { T3CODE_SERVER_BROWSER_EXECUTABLE: headlessShell } : {}),
  ...(process.env.GH_TOKEN ? { GH_TOKEN: process.env.GH_TOKEN } : {}),
};

// Pairing tokens never reach a log: the server prints one on start, as text, in links and as a
// QR code, whose rows are block characters.
const redact = (text: string) =>
  text
    .replace(/^[\s▀-▟]*[▀-▟][\s▀-▟]*$/gmu, "")
    .replace(/(token=|token%3D|Token: |"credential": ?"|"token": ?")[^\s&#"%]+/giu, "$1<redacted>");

function run(command: string, args: ReadonlyArray<string>, cwd: string, env = baseEnv): string {
  const result = NodeChildProcess.spawnSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    timeout: 180_000,
  });
  if (result.status !== 0) {
    const what = [NodePath.basename(command), ...args.slice(0, 2)].join(" ");
    const output = redact(`${result.stdout}${result.stderr}`);
    throw new Error(`${what} exited ${String(result.status)}:\n${output}`);
  }
  return result.stdout;
}

const t3 = (args: ReadonlyArray<string>, env = baseEnv) =>
  run(process.execPath, [T3, ...args], home, env);
const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  run("git", ["-c", "user.name=Maya Chen", "-c", "user.email=maya@example.com", ...args], cwd);
const write = (root: string, file: string, text: string) => {
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(root, file), text);
};
// The CLI can print log lines before its JSON.
const jsonFrom = <A>(text: string, opening: "{" | "["): A =>
  JSON.parse(text.slice(text.indexOf(opening))) as A;

async function waitFor(check: () => Promise<boolean>, label: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

function seedRepositories() {
  write(homeRepo, "README.md", "# Home\n\nA small project for Awake Chat's screenshots.\n");
  write(
    homeRepo,
    "src/greeting.ts",
    'export function greeting(name: string): string {\n  return "Hello " + name;\n}\n',
  );
  git(homeRepo, "init", "--quiet", "--initial-branch=main");
  git(homeRepo, "add", ".");
  git(homeRepo, "commit", "--quiet", "-m", "Add a greeting");
  git(homeRepo, "switch", "--quiet", "--create", "friendlier-greeting");
  write(
    homeRepo,
    "src/greeting.ts",
    [
      "export function greeting(name: string): string {",
      "  return `Hello, ${name}! Good to see you.`;",
      "}",
      "",
    ].join("\n"),
  );
  git(homeRepo, "commit", "--quiet", "-am", "Make the greeting friendlier");
  write(
    homeRepo,
    "README.md",
    '# Home\n\nA small project for Awake Chat\'s screenshots.\n\nCall `greeting("Maya")` to say hello.\n',
  );

  write(pullRequestRepo, "README.md", "# T3 Code\n");
  git(pullRequestRepo, "init", "--quiet", "--initial-branch=main");
  git(pullRequestRepo, "add", ".");
  git(pullRequestRepo, "commit", "--quiet", "-m", "Start");
  const remote = `https://github.com/${pullRequestRepository}.git`;
  git(pullRequestRepo, "remote", "add", "origin", remote);
}

// The session boxd issues a member's browser (Awake's FDD-0053 §6.3): T3 Code's standard scopes but
// relay's, access's and environment:maintain. A box's policy makes no pairing link.
const SESSION_SCOPES = [
  "orchestration:read",
  "orchestration:operate",
  "settings:write",
  "providers:manage",
  "preview:operate",
  "diagnostics:read",
  "terminal:read",
  "terminal:operate",
  "source-control:write",
  "filesystem:read",
  "filesystem:write",
];

// Claude Code's own `auth` commands, as its CLI runs them over pipes: a link, a prompt, then the
// code on stdin. Anything else is T3 Code's fixture, beside it, at the version Awake pins.
const CLAUDE = `#!${process.execPath}
import * as NodeFS from "node:fs";
const signedIn = process.env.T3_CLAUDE_LOGIN_MARKER;
const [group, command] = process.argv.slice(2);
if (group === "--version") console.log("2.1.289 (Claude Code)");
else if (group !== "auth") await import("./claudeFixture.mjs");
else if (command === "status") {
  const loggedIn = NodeFS.existsSync(signedIn);
  console.log(JSON.stringify({ loggedIn }));
  process.exitCode = loggedIn ? 0 : 1;
} else if (command === "login") {
  console.log("Opening browser to sign in…");
  console.log("If the browser didn't open, visit: ${CLAUDE_SIGN_IN_URL}");
  process.stdout.write("Paste code here if prompted > ");
  process.stdin.once("data", () => {
    NodeFS.writeFileSync(signedIn, "");
    console.log("Login successful.");
    process.exit(0);
  });
}
`;

// Some of the models Codex 0.174.0 lists, the thread's among them.
const CODEX_MODELS = [
  ["gpt-6.2-sol", "GPT-6.2-Sol"],
  ["gpt-6.1-terra", "GPT-6.1 Terra"],
  ["gpt-6-luna", "GPT-6-Luna"],
  ["gpt-6.2-astra", "GPT-6.2-Astra"],
  ["gpt-6-astra", "GPT-6-Astra"],
].map(([model, displayName], index) => ({
  id: model,
  model,
  displayName,
  description: "",
  hidden: false,
  isDefault: index === 0,
  supportedReasoningEfforts: ["low", "medium", "high", "xhigh"].map((reasoningEffort) => ({
    reasoningEffort,
    description: "",
  })),
  defaultReasoningEffort: "medium",
}));

// T3 Code's own test fixtures stand in for the agents: Codex answers one turn, and Claude Code
// reports no sign-in.
function writeProviderSettings() {
  const fixture = (relative: string, name: string, mode = 0o644) => {
    const target = NodePath.join(bin, name);
    NodeFS.copyFileSync(NodePath.join(FIXTURES, relative), target);
    NodeFS.chmodSync(target, mode);
    return target;
  };
  const codex = fixture("testFixtures/codexCollabMockPeer.sh", "codex", 0o755);
  const peerPath = fixture("testFixtures/codexCollabMockPeer.mjs", "codexCollabMockPeer.mjs");
  let peer = NodeFS.readFileSync(peerPath, "utf8");
  const inPeer = (what: string, now: string, then: string) => {
    if (!peer.includes(now)) throw new Error(`The Codex peer's ${what} moved.`);
    peer = peer.replace(now, then);
  };
  // The peer calls itself Codex 0.0.0, which T3 Code refuses to run. 0.174.0 runs, and is older
  // than GPT-6.3 Astra needs, so the model picker says when that one comes.
  inPeer("version", "t3-collab-mock/0.0.0", "t3-collab-mock/0.174.0");
  // It lists no models, which leaves the thread's own unavailable.
  inPeer(
    "models",
    '  if (method === "skills/list" || method === "model/list") {',
    `  if (method === "model/list") {
    write({ id, result: { data: ${JSON.stringify(CODEX_MODELS)} } });
    return;
  }
  if (method === "skills/list") {`,
  );
  // It's always signed in, and answers no sign-in.
  inPeer(
    "account",
    'result: { account: script.account ?? { type: "apiKey" }, requiresOpenaiAuth: false },',
    `result: NodeFS.existsSync(${JSON.stringify(codexSignedOut)})
        ? { account: null, requiresOpenaiAuth: true }
        : { account: { type: "apiKey" }, requiresOpenaiAuth: false },`,
  );
  const deviceCode = {
    type: "chatgptDeviceCode",
    loginId: "awake-screenshots",
    verificationUrl: "https://auth.openai.com/codex/device",
    userCode: "K7QF-2MXD",
  };
  inPeer(
    "sign-in",
    '  if (method === "account/read") {',
    `  if (method === "account/login/start") {
    write({ id, result: ${JSON.stringify(deviceCode)} });
    return;
  }
  if (method === "account/read") {`,
  );
  NodeFS.writeFileSync(peerPath, peer);
  const wirePath = fixture("testFixtures/codexMultiAgentWire.json", "codexMultiAgentWire.json");
  fixture("testing/ProviderInstanceRegistryLive.fixture.mjs", "claudeFixture.mjs");
  const claude = NodePath.join(bin, "claude");
  NodeFS.writeFileSync(claude, CLAUDE, { mode: 0o755 });

  const wire = jsonFrom<{
    readonly responses: {
      readonly threadStart: { readonly thread: { readonly id: string } };
      readonly turnStart: { readonly turn: { readonly id: string } };
    };
  }>(NodeFS.readFileSync(wirePath, "utf8"), "{");
  const threadId = wire.responses.threadStart.thread.id;
  NodeFS.writeFileSync(
    codexScript,
    JSON.stringify({
      rootThreadId: threadId,
      notifications: [
        {
          method: "item/completed",
          params: {
            item: {
              type: "agentMessage",
              id: "awake-screenshot-reply",
              text: REPLY,
              phase: "final_answer",
              memoryCitation: null,
            },
            threadId,
            turnId: wire.responses.turnStart.turn.id,
            completedAtMs: Date.now(),
          },
        },
      ],
    }),
  );

  // A box finds its agents by name on the PATH.
  const config = (binaryPath: string) => ({ enabled: true, ...(onMac ? { binaryPath } : {}) });
  const settingsPath = NodePath.join(t3Home, "userdata", "settings.json");
  NodeFS.mkdirSync(NodePath.dirname(settingsPath), { recursive: true });
  const settings = {
    enableProviderUpdateChecks: false,
    backgroundActivity: { profile: "battery-saver" },
    defaultModelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-5" },
    providerInstances: {
      codex: { driver: "codex", enabled: true, config: config(codex) },
      claudeAgent: { driver: "claudeAgent", enabled: true, config: config(claude) },
    },
  };
  NodeFS.writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
}

async function pullRequestTitle(): Promise<string> {
  const token = process.env.GH_TOKEN;
  const response = await fetch(
    `https://api.github.com/repos/${pullRequestRepository}/pulls/${pullRequestNumber}`,
    {
      headers: {
        accept: "application/vnd.github+json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  if (!response.ok) throw new Error(`GitHub answered ${String(response.status)} for the PR.`);
  return ((await response.json()) as { readonly title: string }).title;
}

interface View {
  readonly name: string;
  readonly open: (page: Page) => Promise<void>;
  /** The widths it's captured at, where not every one. */
  readonly widths?: ReadonlyArray<number>;
  /**
   * Captured after the views with none: 1 starts a thread of its own, 2 signs the box's agents out,
   * 3 signs one in, which the server remembers, and 4 takes one out of the box.
   */
  readonly pass?: 1 | 2 | 3 | 4;
}

function views(input: {
  readonly environmentId: string;
  readonly threadId: string;
  readonly pullRequestTitle: string;
}): ReadonlyArray<View> {
  const openThread = async (page: Page) => {
    await page.goto(`${origin}/${input.environmentId}/${input.threadId}`);
    await page.getByText(REPLY_MARK).first().waitFor({ timeout: 30_000 });
  };
  // T3 Code's steps for an agent, on a box whose agents are both signed out. Claude's open as a
  // member gets to them, from Set up in a chat. The page reads each agent's status as it opens.
  const signInTo = async (page: Page, setUp: typeof SET_UP_CLAUDE | typeof SET_UP_CODEX) => {
    NodeFS.rmSync(claudeSignedIn, { force: true });
    NodeFS.writeFileSync(codexSignedOut, "");
    await page.goto(`${boxOrigin}/welcome`);
    for (const name of [SET_UP_CLAUDE, SET_UP_CODEX]) {
      await page.getByRole("button", { name }).waitFor({ timeout: 60_000 });
    }
    if (setUp === SET_UP_CLAUDE) {
      await page.goto(`${boxOrigin}/`);
      await page.waitForURL(/\/draft\//, { timeout: 30_000 });
    }
    await page.getByRole("button", { name: setUp }).first().click({ timeout: 30_000 });
    await page.waitForURL(/\/welcome/, { timeout: 30_000 });
    await page.mouse.move(1, 1);
  };
  const openClaude = async (page: Page) => {
    await signInTo(page, SET_UP_CLAUDE);
    await page.getByRole("button", { name: `Open ${CLAUDE_HOST}` }).click({ timeout: 30_000 });
    const code = page.getByRole("textbox", { name: `Code from ${CLAUDE_HOST}` });
    await code.waitFor({ timeout: 30_000 });
    await page.mouse.move(1, 1);
    return code;
  };
  const signClaudeIn = async (page: Page) => {
    if (NodeFS.existsSync(claudeSignedIn)) await page.goto(`${boxOrigin}/welcome`);
    else {
      const code = await openClaude(page);
      await code.fill("a-one-time-code");
      await page.getByRole("button", { name: "Finish" }).click();
    }
    await page.getByText("1 agent ready.").waitFor({ timeout: 60_000 });
    await page.mouse.move(1, 1);
  };
  const claudeSettings = new URLSearchParams({
    environmentId: input.environmentId,
    instanceId: "claudeAgent",
  });
  const pullRequest = new URLSearchParams({
    repository: pullRequestRepository,
    number: pullRequestNumber,
    host: "github.com",
    state: "all",
  });
  return [
    {
      name: "thread",
      open: async (page) => {
        await openThread(page);
        await expectHeaderGround(page.mainFrame(), false);
      },
    },
    {
      // The thread in the console's Chat tab, as Awake's console frames it.
      name: "thread-framed",
      open: async (page) => {
        await page.goto(`${CONSOLE_ORIGIN}/${input.environmentId}/${input.threadId}`);
        const chat = page.frameLocator("#chat");
        await chat.getByText(REPLY_MARK).first().waitFor({ timeout: 30_000 });
        const frame = page.frames().find((each) => each.url().startsWith(origin));
        if (frame === undefined) throw new Error("The console shows no Chat.");
        await expectHeaderGround(frame, true);
      },
    },
    {
      // A model the box's Codex is too old to run, which comes with Awake's next Codex.
      name: "model-picker",
      open: async (page) => {
        await openThread(page);
        await page.locator("[data-chat-provider-model-picker]").first().click();
        await page.getByText("once Awake updates Codex in your box").waitFor({ timeout: 30_000 });
        await page.mouse.move(1, 1);
      },
    },
    {
      // Chat's Browser panel on a dev server's page, as Awake's console opens a terminal's link to
      // the box's own address (FDD-0060 §5.4), beside the thread.
      name: "browser",
      pass: 1,
      open: async (page) => {
        const chat = page.frameLocator("#chat");
        const chatFrame = () => page.frames().find((frame) => frame.url().startsWith(origin));
        const pageShown = () =>
          chatFrame()
            ?.evaluate(deepTextCheck(DEV_PAGE_TITLE))
            .then((value) => value === true)
            .catch(() => false) ?? Promise.resolve(false);
        // First as a cold Chat takes the link, at its first load; what it shows is logged when
        // the page doesn't come, and the capture goes on as a Chat that has loaded before.
        await page.goto(CONSOLE_ORIGIN);
        const seen: Array<string> = [];
        const cold = async () => {
          if (await pageShown()) return true;
          const frame = chatFrame();
          const text = await frame
            ?.evaluate("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 300)")
            .catch(() => "");
          const said = `${frame?.url() ?? "no frame"}: ${String(text)}`;
          if (!seen.includes(said) && seen.length < 12) seen.push(said);
          return false;
        };
        const warm = await waitFor(cold, "a cold Chat to open the link", 40_000).then(
          () => false,
          () => true,
        );
        if (warm) {
          console.error(
            `[awake-screenshots] a cold Chat, given the link, showed:\n${redact(seen.join("\n"))}`,
          );
          await openThread(page);
          await page.goto(CONSOLE_ORIGIN);
          await waitFor(pageShown, "the dev server's page in Chat's Browser panel", 120_000);
        }
        await chat.locator("body").waitFor({ timeout: 10_000 });
        // The panel draws the page from the server's stream, frame by frame; nothing keeps focus,
        // so no tooltip shows.
        await page.waitForTimeout(3_000);
        await chat
          .locator("body")
          // The scripts compile without the DOM's types, so the page's document is named by shape.
          .evaluate(() =>
            (
              globalThis as unknown as { document: { activeElement: { blur?: () => void } | null } }
            ).document.activeElement?.blur?.(),
          );
        await page.mouse.move(1, 1);
      },
    },
    {
      // The box's browser alone, as the console's Browser view frames it: its first visit hands
      // it the dev server's page, and hidden it holds its stream (Awake's FDD-0060 §16).
      name: "browser-alone",
      open: async (page) => {
        const streams: Array<WebSocket> = [];
        page.on("websocket", (socket) => {
          if (socket.url().includes(PREVIEW_STREAM)) streams.push(socket);
        });
        const streaming = async () => streams.some((socket) => !socket.isClosed());
        const alone = () => page.frames().find((frame) => frame.url().startsWith(origin));
        const pageShown = () =>
          alone()
            ?.evaluate(deepTextCheck(DEV_PAGE_TITLE))
            .then((value) => value === true)
            .catch(() => false) ?? Promise.resolve(false);
        await page.goto(`${CONSOLE_ORIGIN}${AWAKE_BROWSER_PATH}`);
        await waitFor(pageShown, "the dev server's page in the browser alone", 120_000);
        const devOrigin = new URL(DEV_SERVER_URL).origin;
        const told = `window.awakePages.includes(${JSON.stringify(devOrigin)})`;
        if ((await page.evaluate(told)) !== true) {
          throw new Error("The browser alone didn't tell the console the page it shows.");
        }
        const frame = alone();
        if (frame === undefined) throw new Error("The console shows no browser.");
        if ((await frame.locator('[data-slot="sidebar"], [data-chat-header]').count()) > 0) {
          throw new Error("The browser alone draws Chat's sidebar or header.");
        }
        if ((await frame.evaluate(PANEL_ON_GROUND)) !== true) {
          throw new Error("The browser alone's toolbar isn't on the page's ground.");
        }
        await waitFor(streaming, "the browser alone's stream", 30_000);
        await page.evaluate("window.awakeShown(false)");
        await waitFor(async () => !(await streaming()), "the hidden browser to end its stream");
        await page.evaluate("window.awakeShown(true)");
        await waitFor(streaming, "the browser alone's stream once shown again", 30_000);
        // As the panel in Chat, the page draws from the stream frame by frame.
        await page.waitForTimeout(3_000);
        await page.mouse.move(1, 1);
      },
    },
    {
      name: "pull-request",
      open: async (page) => {
        await page.goto(`${origin}/pull-requests?${pullRequest.toString()}`);
        await page.getByText(input.pullRequestTitle).first().waitFor({ timeout: 60_000 });
      },
    },
    {
      // The same in the console's Chat tab, where its number must open it on GitHub, not leave a
      // blank tab.
      name: "pull-request-framed",
      open: async (page) => {
        await page.goto(`${CONSOLE_ORIGIN}/pull-requests?${pullRequest.toString()}`);
        const chat = page.frameLocator("#chat");
        await chat.getByText(input.pullRequestTitle).first().waitFor({ timeout: 60_000 });
        const opened = page.context().waitForEvent("page", { timeout: 30_000 });
        await chat
          .getByRole("button", { name: `Open pull request #${pullRequestNumber} on host` })
          .first()
          .click({ timeout: 30_000 });
        const address = (await opened).url();
        if (address !== PULL_REQUEST_URL) {
          throw new Error(`The pull request's link opened ${address} from the console's frame.`);
        }
        await page.mouse.move(1, 1);
      },
    },
    {
      name: "diff",
      open: async (page) => {
        await openThread(page);
        await page.keyboard.press("Control+d");
        // T3 Code folds each file of a diff by default, so the files are unfolded, as a person
        // reviewing it would, and the pointer leaves the button so no tooltip shows.
        const expand = page.getByRole("button", { name: "Expand all files" }).first();
        await expand.waitFor({ timeout: 30_000 });
        await expand.click();
        await page.mouse.move(1, 1);
        const linesShown = () =>
          page
            .evaluate(deepTextCheck(DIFF_MARK))
            .then((value) => value === true)
            .catch(() => false);
        await waitFor(linesShown, "the diff's lines", 30_000);
      },
    },
    {
      name: "settings",
      open: async (page) => {
        await page.goto(`${origin}/settings/general`);
        await page.getByRole("dialog").first().waitFor({ timeout: 30_000 });
      },
    },
    {
      // The index starts a draft in the latest project, on the default agent: Claude Code.
      name: "signed-out-composer",
      open: async (page) => {
        await page.goto(`${origin}/`);
        await page.waitForURL(/\/draft\//, { timeout: 30_000 });
        const setUp = page.getByRole("button", { name: SET_UP_CLAUDE });
        await setUp.first().waitFor({ timeout: 30_000 });
      },
    },
    {
      // Claude Code's account, with its ways to sign in.
      name: "providers",
      open: async (page) => {
        await page.goto(`${origin}/settings/providers?${claudeSettings.toString()}`);
        const signIn = page.getByRole("button", { name: "Sign in", exact: true });
        await signIn.first().waitFor({ timeout: 30_000 });
      },
    },
    {
      name: "sign-in",
      pass: 2,
      open: async (page) => {
        await signInTo(page, SET_UP_CLAUDE);
        const open = page.getByRole("button", { name: `Open ${CLAUDE_HOST}` });
        await open.waitFor({ timeout: 30_000 });
      },
    },
    {
      name: "sign-in-code",
      pass: 2,
      open: async (page) => void (await openClaude(page)),
    },
    {
      // Claude Code's own login in a terminal, for a member who'd rather.
      name: "sign-in-terminal",
      pass: 2,
      open: async (page) => {
        if (onMac) throw new Error("Capture this view on Linux.");
        await signInTo(page, SET_UP_CLAUDE);
        await page.getByRole("button", { name: "Other ways to sign in" }).click();
        await page.getByRole("button", { name: "Use a terminal" }).click();
        await page
          .getByRole("button", { name: `Open ${CLAUDE_HOST}` })
          .waitFor({ state: "detached" });
        // The terminal draws on a canvas, so the login's words are given time.
        await page.waitForTimeout(3_000);
        await page.mouse.move(1, 1);
      },
    },
    {
      name: "sign-in-codex",
      pass: 2,
      open: async (page) => {
        await signInTo(page, SET_UP_CODEX);
        await page.getByRole("button", { name: "Copy code" }).waitFor({ timeout: 30_000 });
      },
    },
    { name: "signed-in", pass: 3, open: signClaudeIn },
    {
      // Claude Code signed in, on a version a newer model waits for, which Awake moves on.
      name: "provider-signed-in",
      pass: 3,
      open: async (page) => {
        await signClaudeIn(page);
        await page.goto(`${boxOrigin}/settings/providers?${claudeSettings.toString()}`);
        await page
          .getByText("once Awake updates Claude Code in your box")
          .first()
          .waitFor({ timeout: 30_000 });
      },
    },
    {
      // An agent its member hasn't turned on in Awake, so the box has no such command.
      name: "agent-not-on",
      pass: 4,
      open: async (page) => {
        NodeFS.rmSync(NodePath.join(bin, "codex"), { force: true });
        await page.goto(`${boxOrigin}/welcome`);
        const turnOn = page.getByText("Codex isn't on in this box. Turn it on in Awake");
        await turnOn.first().waitFor({ timeout: 60_000 });
        await page.mouse.move(1, 1);
      },
    },
    // The thread's banner once its box's connection drops: T3 Code's own words where Awake's
    // gateway answers nothing; Awake's where it says Chat asked it to wake the box, and where it
    // says the box is waking (Awake's FDD-0024).
    { name: "box-reconnecting", pass: 1, open: droppedBox(openThread, null, /did not answer/) },
    {
      name: "box-asked",
      pass: 1,
      open: droppedBox(openThread, ASKED_BOX, /^Asked Awake to wake it/),
    },
    {
      name: "box-waking",
      pass: 1,
      open: droppedBox(openThread, WAKING_BOX, /^Waking for \d+ s/),
    },
  ];
}

// What Awake's gateway answers of a box asleep that Chat asked it to wake 4 s ago, and of one
// waking, as /__awake/box says them.
const ASKED_BOX = () =>
  JSON.stringify({
    state: "asleep",
    asked: new Date(Date.now() - 4_000).toISOString(),
    wakes: true,
    open: `${CONSOLE_ORIGIN}/chat?box=box_screenshots`,
  });
const WAKING_BOX = () =>
  JSON.stringify({
    state: "waking",
    wakes: false,
    open: `${CONSOLE_ORIGIN}/chat?box=box_screenshots`,
  });

/**
 * Opens the thread, then drops its connection and every one after, as a box that slept does, with
 * Awake's gateway answering /__awake/box with box, or answering nothing, and waits for mark.
 */
function droppedBox(
  openThread: (page: Page) => Promise<void>,
  box: (() => string) | null,
  mark: RegExp,
): (page: Page) => Promise<void> {
  return async (page) => {
    const sockets: Array<WebSocketRoute> = [];
    let dropped = false;
    await page.routeWebSocket(/./, (ws) => {
      if (dropped) {
        void ws.close();
        return;
      }
      sockets.push(ws);
      ws.connectToServer();
    });
    await page.route(`${origin}/__awake/box`, (route) =>
      box === null
        ? route.fulfill({ status: 404 })
        : route.fulfill({ status: 200, contentType: "application/json", body: box() }),
    );
    await openThread(page);
    // A box sleeps long after its thread opened, so what loads behind the reply, as the count of
    // changed lines, is there by then. The page keeps it once the connection drops.
    await page.waitForTimeout(3_000);
    dropped = true;
    await Promise.all(sockets.map((ws) => ws.close()));
    await page.getByText(mark).first().waitFor({ timeout: 60_000 });
    await page.mouse.move(1, 1);
  };
}

const failures: Array<{ readonly step: string; readonly error: string }> = [];
const pageErrors: Array<string> = [];
const captured: Array<string> = [];
const fail = (step: string, error: unknown) => {
  const message = redact(error instanceof Error ? error.message : String(error));
  failures.push({ step, error: message });
  console.error(`[awake-screenshots] ${step} failed: ${message}`);
};

seedRepositories();
writeProviderSettings();
t3(["project", "add", homeRepo, "--title", "Home"]);
t3(["project", "add", pullRequestRepo, "--title", "T3 Code"]);
// As boxd does on a box's first chat: Awake's palettes, published as the theme "awake".
t3(["theme", "set", NodePath.resolve(options.theme), "--id", "awake"]);

const devServer = NodeHttp.createServer((_request, response) => {
  response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  response.end(DEV_PAGE);
});
await new Promise<void>((resolve) => devServer.listen(DEV_SERVER_PORT, "127.0.0.1", resolve));
// With the console's own opener policy, under which Chat's frame gets no handle on a tab it opens.
const consoleServer = NodeHttp.createServer((_request, response) => {
  response.writeHead(200, {
    "content-type": "text/html; charset=utf-8",
    "cross-origin-opener-policy": "same-origin",
  });
  response.end(consolePage(origin));
});
await new Promise<void>((resolve) => consoleServer.listen(CONSOLE_PORT, "127.0.0.1", resolve));

// Kept whole and redacted once, so no token can straddle two chunks.
const serverOutput: Array<string> = [];
const server = NodeChildProcess.spawn(
  process.execPath,
  [T3, "serve", "--host", "127.0.0.1", "--port", options.port, "--no-browser"],
  { cwd: home, env: serverEnv, stdio: ["ignore", "pipe", "pipe"] },
);
for (const stream of [server.stdout, server.stderr]) {
  stream.on("data", (chunk: Buffer) => serverOutput.push(chunk.toString()));
}

try {
  await waitFor(async () => {
    try {
      return (await fetch(`${origin}/`)).ok;
    } catch {
      return false;
    }
  }, "the server to answer");

  let threadId: string;
  try {
    const start = ["thread", "start", homeRepo, USER_MESSAGE, "--title", "Friendlier greeting"];
    const agent = ["--provider", "codex", "--model", "gpt-6-astra", "--wait", "--json"];
    const started = t3([...start, ...agent], serverEnv);
    threadId = jsonFrom<{ readonly threadId: string }>(started, "{").threadId;
  } catch (error) {
    // The thread is still captured, as the run left it.
    fail("the thread's reply", error);
    const listed = t3(["thread", "list", "--project", homeRepo, "--json"], serverEnv);
    const [first] = jsonFrom<ReadonlyArray<{ readonly threadId: string }>>(listed, "[");
    threadId = first?.threadId ?? "";
  }

  const descriptor = (await (await fetch(`${origin}/.well-known/t3/environment`)).json()) as {
    readonly environmentId: string;
  };
  const title = await pullRequestTitle().catch((error: unknown) => {
    fail("reading the pull request's title", error);
    return pullRequestNumber;
  });
  const issue = ["auth", "session", "issue", "--ttl", "8h", "--json"];
  const scopes = SESSION_SCOPES.flatMap((scope) => ["--scope", scope]);
  const { token } = jsonFrom<{ readonly token: string }>(t3([...issue, ...scopes], serverEnv), "{");
  const { auth } = (await (await fetch(`${origin}/api/auth/session`)).json()) as {
    readonly auth: { readonly sessionCookieName: string };
  };

  // Every capture answers Chat's documents itself (below), and Chrome takes a page answered that
  // way for a public one, whose socket to this machine it would refuse.
  const browser = await chromium.launch({
    args: ["--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksWebSockets"],
  });
  try {
    const signedIn = await browser.newContext({ viewport: WIDTHS[0] });
    await signedIn.addCookies(
      [origin, boxOrigin].map((url) => ({ name: auth.sessionCookieName, value: token, url })),
    );
    const firstPage = await signedIn.newPage();
    // The box's default theme is adopted once the client has the server's settings. The page
    // navigates meanwhile, which can cut a read short.
    const adopted = () =>
      firstPage
        .evaluate("localStorage.getItem('t3code:theme') === 'awake'")
        .then((value) => value === true)
        .catch(() => false);
    for (const base of [origin, boxOrigin]) {
      await firstPage.goto(base);
      await waitFor(adopted, "Awake's theme to be adopted", 30_000).catch((error: unknown) =>
        fail("adopting Awake's theme", error),
      );
    }
    const storageState = await signedIn.storageState();
    await signedIn.close();

    const capture = views({
      environmentId: descriptor.environmentId,
      threadId,
      pullRequestTitle: title,
    }).filter((view) => onlyViews?.includes(view.name) ?? true);
    const passes = [undefined, 1, 2, 3, 4].map((pass) =>
      capture.filter((view) => view.pass === pass),
    );
    for (const pass of passes.filter((inPass) => inPass.length > 0))
      for (const theme of THEMES) {
        for (const viewport of WIDTHS) {
          const context = await browser.newContext({
            storageState,
            viewport,
            colorScheme: theme.colorScheme,
            reducedMotion: "reduce",
          });
          // Chat's documents answer as Awake's gateway answers them. It sets the whole content
          // policy over the box's, so T3 Code's own refusal to be framed goes, and it gives no
          // page from a box the microphone.
          await context.route(/^http:\/\/(127\.0\.0\.1|maya-chen\.localhost):/, async (route) => {
            const url = route.request().url();
            const isChat = url.startsWith(origin) || url.startsWith(boxOrigin);
            if (!isChat || route.request().resourceType() !== "document") return route.fallback();
            const response = await route.fetch({ url: url.replace(boxOrigin, origin) });
            const headers = { ...response.headers() };
            headers["permissions-policy"] = GATEWAY_PERMISSIONS;
            delete headers["content-security-policy"];
            delete headers["x-frame-options"];
            return route.fulfill({ response, headers });
          });
          // A sign-in's page and a pull request's open in tabs of their own, and nothing here leaves
          // this machine.
          for (const outside of [`https://${CLAUDE_HOST}/**`, PULL_REQUEST_URL]) {
            await context.route(outside, (route) => route.fulfill({ body: "" }));
          }
          const page = await context.newPage();
          context.on("page", (opened) => void opened.close());
          page.on("pageerror", (error) => pageErrors.push(redact(error.message)));
          page.on("console", (message) => {
            if (message.type() === "error") pageErrors.push(redact(message.text()));
          });
          for (const view of pass) {
            if (view.widths && !view.widths.includes(viewport.width)) continue;
            const name = `${view.name}-${theme.name}-${String(viewport.width)}.png`;
            try {
              await view.open(page);
              await page.evaluate("document.fonts.ready.then(() => true)");
              await page.waitForTimeout(500);
              for (const frame of page.frames()) {
                const drawn = await frame.locator(VOICE_CONTROLS).count();
                if (drawn > 0) throw new Error(`${String(drawn)} voice control(s) are drawn`);
              }
              await page.screenshot({ path: NodePath.join(out, name), animations: "disabled" });
              captured.push(name);
            } catch (error) {
              fail(name, error);
              const shown = await page
                .evaluate("document.body.innerText.slice(0, 1500)")
                .catch(() => "");
              const deep = await page.evaluate(DEEP_DUMP).catch(() => "");
              console.error(`[awake-screenshots] ${page.url()} showed:\n${redact(String(shown))}`);
              console.error(`[awake-screenshots] beneath it:\n${redact(String(deep))}`);
              await page
                .screenshot({ path: NodePath.join(out, `FAILED-${name}`) })
                .catch(() => undefined);
            }
          }
          await context.close();
        }
      }

    // Themes an agent may write stay, with Match Awake the default (Awake's FDD-0053). `t3 theme
    // set` publishes a theme and makes it the box's, and every page takes the box's theme once
    // each time it's set. So an agent's takes Match Awake's place, for a member who chose none too.
    const themeContext = await browser.newContext({ storageState, viewport: WIDTHS[0] });
    try {
      const themePage = await themeContext.newPage();
      await themePage.goto(`${origin}/`);
      const themeIs = (id: string) =>
        themePage
          .evaluate(`localStorage.getItem('t3code:theme') === '${id}'`)
          .then((value) => value === true)
          .catch(() => false);
      await waitFor(() => themeIs("awake"), "Match Awake on a new page", 30_000);
      t3(["theme", "set", NodePath.resolve(options.theme), "--id", AGENT_THEME]);
      await waitFor(() => themeIs(AGENT_THEME), "an agent's theme to take Awake's place", 30_000);
      t3(["theme", "set", "awake"]);
      await waitFor(() => themeIs("awake"), "Match Awake once it's set again", 30_000);
      console.log("[awake-screenshots] an agent's theme took Match Awake's place, and back.");
    } catch (error) {
      fail("an agent's theme", error);
    } finally {
      await themeContext.close();
    }
  } finally {
    await browser.close();
  }
} catch (error) {
  fail("seeding the server", error);
} finally {
  devServer.close();
  consoleServer.close();
  server.kill("SIGTERM");
  NodeFS.writeFileSync(NodePath.join(out, "server.log"), redact(serverOutput.join("")));
  const summary = { captured, failures, pageErrors };
  NodeFS.writeFileSync(NodePath.join(out, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

// Twenty-one views at every width: the framed thread and pull request, the model picker's, the
// Browser panel's, the browser alone's, the dropped box's three and a sign-in's seven among them,
// the agent that isn't on in the box one of them.
const expected = THEMES.length * WIDTHS.length * (onlyViews?.length ?? 21);
console.log(`[awake-screenshots] ${String(captured.length)} of ${String(expected)} captured.`);
if (failures.length > 0 || captured.length !== expected) {
  const log = NodeFS.readFileSync(NodePath.join(out, "server.log"), "utf8").split("\n");
  console.error(`[awake-screenshots] the server's last lines:\n${log.slice(-60).join("\n")}`);
  const errors = [...new Set(pageErrors)].slice(0, 20);
  console.error(`[awake-screenshots] the pages' errors:\n${errors.join("\n")}`);
  process.exitCode = 1;
}
