import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  awakeConsoleOriginFrom,
  type DesktopBridge,
  type EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import {
  type LinkedPrompt,
  PROMPT_LINK_MAX_PROMPT_LENGTH,
  sanitizeLinkedPrompt,
} from "@t3tools/shared/promptLinks";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import * as Stream from "effect/Stream";

import { IS_AWAKE_BRAND, MATCH_AWAKE_THEME_ID } from "./branding";
import { readThemePreference, setAppearanceMode } from "./hooks/useTheme";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "./state/primaryEnvironment";
import { environmentPresentations } from "./state/presentation";
import { primaryServerConfigAtom, primaryServerSettingsAtom } from "./state/server";
import { allReachableShellsLiveAtom } from "./state/shell";

export type ConsoleTheme = "light" | "dark" | "system";

/** The root's mark while the console frames Chat: index.css draws Match Awake's header by it. */
export const FRAMED_ATTRIBUTE = "data-awake-framed";

/** What Chat posts the console when the gateway has ended its session (protocol v1). */
export const SESSION_ENDED_MESSAGE = {
  awake: "chat",
  state: "failed",
  code: "stream.session_ended",
} as const;

export function consoleThemeFrom(value: unknown): ConsoleTheme | undefined {
  return value === "light" || value === "dark" || value === "system" ? value : undefined;
}

/** The theme a boot URL's #awake-theme= names, and the fragment to leave in its place. */
export function takeBootTheme(hash: string): {
  readonly theme: ConsoleTheme | undefined;
  readonly hash: string;
} {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  if (!params.has("awake-theme")) return { theme: undefined, hash };
  const theme = consoleThemeFrom(params.get("awake-theme"));
  params.delete("awake-theme");
  const rest = params.toString();
  return { theme, hash: rest.length > 0 ? `#${rest}` : "" };
}

/** The theme a message asks for, only when it is protocol v1 from exactly the console's origin. */
export function consoleThemeMessage(
  message: { readonly origin: string; readonly data: unknown },
  consoleOrigin: string | undefined,
): ConsoleTheme | undefined {
  if (consoleOrigin === undefined || message.origin !== consoleOrigin) return undefined;
  const { data } = message;
  if (typeof data !== "object" || data === null) return undefined;
  const fields = data as Record<string, unknown>;
  return fields.awake === "chat" ? consoleThemeFrom(fields.theme) : undefined;
}

/** What Chat posts the console once it can open a link in its browser (protocol v1). */
export const BROWSER_READY_MESSAGE = { awake: "chat", browser: "ready" } as const;

/** The longest link the console may hand Chat's browser. */
const MAX_BROWSER_LINK = 2048;

/**
 * Whether a link is to one of the box's own addresses, http or https with no user or password:
 * localhost, a name under .localhost, 127.0.0.0/8 or [::1] (FDD-0060 §5.4).
 */
export function isBoxLocalLink(value: string): boolean {
  if (value.length > MAX_BROWSER_LINK) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "") return false;
  const host = url.hostname;
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "[::1]" ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
  );
}

/** The link a message hands Chat's browser, only protocol v1's from exactly the console's origin. */
export function consoleBrowserLink(
  message: { readonly origin: string; readonly data: unknown },
  consoleOrigin: string | undefined,
): string | undefined {
  if (consoleOrigin === undefined || message.origin !== consoleOrigin) return undefined;
  const { data } = message;
  if (typeof data !== "object" || data === null) return undefined;
  const { awake, browser } = data as Record<string, unknown>;
  return awake === "chat" && typeof browser === "string" && isBoxLocalLink(browser)
    ? browser
    : undefined;
}

/** How long Chat waits to leave its index before it says it's ready anyway, as with no project. */
export const LANDING_WAIT_MS = 10_000;
const LANDING_POLL_MS = 100;

/**
 * Resolves once Chat has left its index, or after LANDING_WAIT_MS. The index starts a draft in the
 * latest project as Chat loads, and a link handed over meanwhile races that navigation and isn't
 * opened, so Chat tells the console it's ready only after.
 */
export function leftTheIndex(
  pathname: () => string = () => window.location.pathname,
  limitMs = LANDING_WAIT_MS,
): Promise<void> {
  return new Promise((resolve) => {
    let polls = Math.ceil(limitMs / LANDING_POLL_MS);
    const check = () => {
      if (pathname() !== "/" || polls <= 0) {
        resolve();
        return;
      }
      polls -= 1;
      setTimeout(check, LANDING_POLL_MS);
    };
    check();
  });
}

let consoleLinks: DesktopBridge["webLinks"] | null | undefined;

/**
 * The console's links in the desktop bridge's shape, so T3 Code's own link coordinator opens them
 * in its browser as it opens a desktop app's. One for the page, and only embedded in the console.
 */
export function awakeConsoleWebLinks(): DesktopBridge["webLinks"] | undefined {
  if (consoleLinks !== undefined) return consoleLinks ?? undefined;
  consoleLinks = null;
  if (!IS_AWAKE_BRAND || window.parent === window) return undefined;
  const parent = window.parent;
  const consoleOrigin = () =>
    awakeConsoleOriginFrom(appAtomRegistry.get(primaryServerConfigAtom)?.awakeConsoleOrigin);
  consoleLinks = {
    onOpen: (listener) => {
      const receive = (event: MessageEvent) => {
        if (event.source !== parent) return;
        const link = consoleBrowserLink(event, consoleOrigin());
        if (link !== undefined) listener(link);
      };
      window.addEventListener("message", receive);
      return () => window.removeEventListener("message", receive);
    },
    setReady: async (ready) => {
      if (!ready) return;
      await leftTheIndex();
      const origin = consoleOrigin();
      if (origin !== undefined) parent.postMessage(BROWSER_READY_MESSAGE, origin);
    },
  };
  return consoleLinks;
}

/** The box's browser shown alone, at a path of Awake's own, which the console frames. */
export const AWAKE_BROWSER_PATH = "/awake/browser";

/**
 * The thread the workspace's browser keeps its tabs under, which no thread of T3 Code's is, as
 * the Pull requests page keeps its panel. The server keeps a tab by thread and never asks whether
 * the thread exists, and an agent's tools reach only its own thread's tabs.
 */
export const AWAKE_BROWSER_THREAD_ID = ThreadId.make("awake-workspace-browser");

/** A link the console handed the browser alone, numbered so the same address can come again. */
export interface AwakeBrowserLink {
  readonly url: string;
  readonly id: number;
}

/** The browser shown alone: the console's latest link, and word back once it has opened. */
export interface AwakeBrowserAlone {
  readonly link: AwakeBrowserLink | undefined;
  readonly onLinkOpened: (id: number) => void;
}

/** How long a console's link waits to take the open tab before it opens a tab of its own. */
export const AWAKE_LINK_HOLD_MS = 5_000;

/** Whether the console shows the browser's frame, only protocol v1's from exactly its origin. */
export function consoleShownMessage(
  message: { readonly origin: string; readonly data: unknown },
  consoleOrigin: string | undefined,
): boolean | undefined {
  if (consoleOrigin === undefined || message.origin !== consoleOrigin) return undefined;
  const { data } = message;
  if (typeof data !== "object" || data === null) return undefined;
  const { awake, shown } = data as Record<string, unknown>;
  return awake === "chat" && typeof shown === "boolean" ? shown : undefined;
}

interface BrowserPageMessage {
  readonly awake: "chat";
  readonly page: string;
}

/** What the browser alone tells the console it shows: its open tab's origin, or "" for none. */
export function browserPageMessage(url: string | null | undefined): BrowserPageMessage {
  let page = "";
  try {
    const parsed = new URL(url ?? "");
    if (parsed.protocol === "http:" || parsed.protocol === "https:") page = parsed.origin;
  } catch {
    // Not an address: the browser shows no page.
  }
  return { awake: "chat", page };
}

interface ConsoleBrowserPage {
  readonly onShown: (listener: (shown: boolean) => void) => () => void;
  readonly reportPage: (url: string | null | undefined) => void;
}

let consoleBrowserPage: ConsoleBrowserPage | null | undefined;

/**
 * Protocol v1 for the browser alone, only where the console frames it: whether the console shows
 * the frame, and what the browser shows, a word only this page sends. One for the page.
 */
export function awakeConsoleBrowserPage(): ConsoleBrowserPage | undefined {
  if (consoleBrowserPage !== undefined) return consoleBrowserPage ?? undefined;
  consoleBrowserPage = null;
  if (!IS_AWAKE_BRAND || window.parent === window) return undefined;
  const parent = window.parent;
  const consoleOrigin = () =>
    awakeConsoleOriginFrom(appAtomRegistry.get(primaryServerConfigAtom)?.awakeConsoleOrigin);
  let reported: string | undefined;
  consoleBrowserPage = {
    onShown: (listener) => {
      const receive = (event: MessageEvent) => {
        if (event.source !== parent) return;
        const shown = consoleShownMessage(event, consoleOrigin());
        if (shown !== undefined) listener(shown);
      };
      window.addEventListener("message", receive);
      return () => window.removeEventListener("message", receive);
    },
    reportPage: (url) => {
      const origin = consoleOrigin();
      const message = browserPageMessage(url);
      if (origin === undefined || message.page === reported) return;
      reported = message.page;
      parent.postMessage(message, origin);
    },
  };
  return consoleBrowserPage;
}

/** What Chat posts the console once it takes a prompt for a new thread (protocol v1). */
export const COMPOSE_READY_MESSAGE = { awake: "chat", compose: "ready" } as const;

/** What Chat posts the console once its prompt is in a new thread's draft, or offered there. */
export const COMPOSE_PLACED_MESSAGE = { awake: "chat", compose: "placed" } as const;

/** What Chat posts the console when it refused the console's prompt or opened no thread for it. */
export const COMPOSE_FAILED_MESSAGE = { awake: "chat", compose: "failed" } as const;

type ComposeWord =
  | typeof COMPOSE_READY_MESSAGE
  | typeof COMPOSE_PLACED_MESSAGE
  | typeof COMPOSE_FAILED_MESSAGE;

/**
 * The prompt a message hands Chat for a new thread, only protocol v1's from exactly the console's
 * origin and no longer than a prompt link's, cleaned as a prompt link's is: null when nothing
 * visible is left, which Chat refuses.
 */
export function consoleComposePrompt(
  message: { readonly origin: string; readonly data: unknown },
  consoleOrigin: string | undefined,
): LinkedPrompt | null | undefined {
  if (consoleOrigin === undefined || message.origin !== consoleOrigin) return undefined;
  const { data } = message;
  if (typeof data !== "object" || data === null) return undefined;
  const { awake, compose } = data as Record<string, unknown>;
  if (awake !== "chat" || typeof compose !== "object" || compose === null) return undefined;
  const { text } = compose as Record<string, unknown>;
  if (typeof text !== "string" || text.length > PROMPT_LINK_MAX_PROMPT_LENGTH) return undefined;
  const prompt = sanitizeLinkedPrompt(text);
  return prompt.text.length > 0 ? prompt : null;
}

/**
 * Home, where the console's prompt opens its thread: the primary environment's project at the
 * folder its server started in, which Awake's boxd adds first. Never a scratch project, nor one the
 * member archived.
 */
export function awakeHomeProject<
  P extends Pick<
    EnvironmentProject,
    "environmentId" | "workspaceRoot" | "isScratch" | "archivedAt"
  >,
>(
  projects: ReadonlyArray<P>,
  environmentId: EnvironmentId | null,
  cwd: string | undefined,
): P | undefined {
  if (environmentId === null || cwd === undefined) return undefined;
  return projects.find(
    (project) =>
      project.environmentId === environmentId &&
      project.workspaceRoot === cwd &&
      project.isScratch !== true &&
      project.archivedAt == null,
  );
}

/** What consoleCompose needs from the page, so it's tested without one. */
export interface ConsoleComposeDeps {
  /** The console's frame: the only window whose messages count. */
  readonly console: unknown;
  /** The console's exact origin, as the server names it now. */
  readonly consoleOrigin: () => string | undefined;
  readonly post: (word: ComposeWord, origin: string) => void;
  /** Resolves once Chat can open a thread for a prompt. It never rejects. */
  readonly ready: () => Promise<void>;
  /** Opens a new thread's draft with the prompt in its composer: whether it could. */
  readonly place: (prompt: LinkedPrompt) => Promise<boolean>;
}

export interface ConsoleCompose {
  /** The server's config changed: Chat says it takes a prompt once it knows the console's origin. */
  readonly configChanged: () => void;
  readonly receive: (event: {
    readonly source: unknown;
    readonly origin: string;
    readonly data: unknown;
  }) => void;
}

/**
 * Protocol v1's prompts for a new thread. Chat says it takes them as soon as it knows the console,
 * so a box slow to bring Chat up isn't taken for one too old. It holds a prompt until it can open a
 * thread, and a later one replaces it unanswered; the console hears whether the rest were placed.
 */
export function consoleCompose(deps: ConsoleComposeDeps): ConsoleCompose {
  let saidReady = false;
  let held: LinkedPrompt | undefined;
  let placing = false;
  const reply = (word: ComposeWord) => {
    const origin = deps.consoleOrigin();
    if (origin !== undefined) deps.post(word, origin);
  };
  const placeHeld = async () => {
    placing = true;
    try {
      while (held !== undefined) {
        await deps.ready();
        const prompt = held;
        held = undefined;
        const placed = await deps.place(prompt).catch(() => false);
        reply(placed ? COMPOSE_PLACED_MESSAGE : COMPOSE_FAILED_MESSAGE);
      }
    } finally {
      placing = false;
    }
  };
  return {
    configChanged: () => {
      const origin = deps.consoleOrigin();
      if (saidReady || origin === undefined) return;
      saidReady = true;
      deps.post(COMPOSE_READY_MESSAGE, origin);
    },
    receive: (event) => {
      if (event.source !== deps.console) return;
      const prompt = consoleComposePrompt(event, deps.consoleOrigin());
      if (prompt === undefined) return;
      if (prompt === null) {
        reply(COMPOSE_FAILED_MESSAGE);
        return;
      }
      held = prompt;
      if (!placing) void placeHeld();
    },
  };
}

/** Opens a new thread's draft with a prompt in its composer: whether it could. */
export type ComposePlacer = (prompt: LinkedPrompt) => Promise<boolean>;

interface ConsoleComposeBridge {
  /** Sets what places the console's prompts, a held one included, until the call it returns. */
  readonly onCompose: (place: ComposePlacer) => () => void;
}

/** Resolves once every reachable environment has reported its projects or settled offline. */
const shellsLive = (): Promise<void> =>
  Effect.runPromise(
    AtomRegistry.toStream(appAtomRegistry, allReachableShellsLiveAtom).pipe(
      Stream.filter((live) => live),
      Stream.runHead,
      Effect.asVoid,
    ),
  );

let consoleComposeBridge: ConsoleComposeBridge | null | undefined;

/**
 * Protocol v1's prompts for a new thread, only where the console frames Chat, never in the browser
 * alone. One for the page, started with Chat: a prompt waits for a placer, for the shells to be
 * live and for Chat to leave its index, whose own draft it would race.
 */
export function awakeConsoleCompose(): ConsoleComposeBridge | undefined {
  if (consoleComposeBridge !== undefined) return consoleComposeBridge ?? undefined;
  consoleComposeBridge = null;
  if (!IS_AWAKE_BRAND || window.parent === window) return undefined;
  if (window.location.pathname === AWAKE_BROWSER_PATH) return undefined;
  const parent = window.parent;
  let placer: ComposePlacer | undefined;
  const awaitingPlacer: Array<() => void> = [];
  const compose = consoleCompose({
    console: parent,
    consoleOrigin: () =>
      awakeConsoleOriginFrom(appAtomRegistry.get(primaryServerConfigAtom)?.awakeConsoleOrigin),
    post: (word, origin) => parent.postMessage(word, origin),
    ready: async () => {
      if (placer === undefined) await new Promise<void>((resolve) => awaitingPlacer.push(resolve));
      await shellsLive();
      await leftTheIndex();
    },
    place: (prompt) => placer?.(prompt) ?? Promise.resolve(false),
  });
  appAtomRegistry.subscribe(primaryServerConfigAtom, compose.configChanged, { immediate: true });
  window.addEventListener("message", compose.receive);
  consoleComposeBridge = {
    onCompose: (place) => {
      placer = place;
      for (const resolve of awaitingPlacer.splice(0)) resolve();
      return () => {
        if (placer === place) placer = undefined;
      };
    },
  };
  return consoleComposeBridge;
}

/** Whether an answer from the box's host is the gateway ending this session. */
export function isSessionEndedAnswer(status: number, body: string): boolean {
  return status === 401 && body.includes("stream.session_ended");
}

/**
 * Whether an answer from the box's host is the gateway's for a tab with no sign-in it takes: its page
 * to open Chat from Awake, as once the browser has let an ended session's cookie go.
 */
export function isSignedOutAnswer(status: number, body: string): boolean {
  return status === 403 && body.includes("stream.open_from_awake");
}

/** How long Chat waits to ask the gateway again while the box's connection stays down. */
export const SESSION_CHECK_MS = 15_000;

/** What watchSessionEnd needs: its ask, what to do once the answer says so, and the page's timers. */
export interface SessionWatchDeps {
  /** Whether the gateway has ended this tab's session. */
  readonly check: () => Promise<boolean>;
  /** It has: called once. */
  readonly ended: () => void;
  readonly hidden: () => boolean;
  readonly setTimeout: (run: () => void, ms: number) => unknown;
  readonly clearTimeout: (handle: unknown) => void;
}

export interface SessionWatch {
  /** Each change of whether the box's connection is up. */
  connected(up: boolean): void;
  /** The tab shows again: it asks at once while the connection is down. */
  shown(): void;
  stop(): void;
}

/**
 * Watches the box's connection for the gateway ending its session. Once the connection drops, it
 * asks at once, then every SESSION_CHECK_MS while the connection stays down and the tab shows, and as
 * the tab shows again: the first ask can come while the gateway still takes a cookie whose life just
 * ended, since its verifier allows a little skew, and a computer that slept asks only once it wakes.
 */
export function watchSessionEnd(deps: SessionWatchDeps): SessionWatch {
  let up = false;
  let done = false;
  let asking = false;
  let timer: unknown = null;
  const cancel = () => {
    if (timer !== null) deps.clearTimeout(timer);
    timer = null;
  };
  const later = () => {
    timer = deps.setTimeout(ask, SESSION_CHECK_MS);
  };
  const answered = (isEnded: boolean) => {
    asking = false;
    if (done || up) return;
    if (!isEnded) {
      later();
      return;
    }
    done = true;
    deps.ended();
  };
  function ask(): void {
    timer = null;
    if (done || up) return;
    if (deps.hidden()) {
      later();
      return;
    }
    asking = true;
    void deps.check().then(answered, () => answered(false));
  }
  return {
    connected(now) {
      if (done) return;
      const dropped = up && !now;
      up = now;
      if (now) cancel();
      else if (dropped && !asking) {
        cancel();
        ask();
      }
    },
    shown() {
      if (done || up || asking || timer === null) return;
      cancel();
      ask();
    },
    stop() {
      done = true;
      cancel();
    },
  };
}

/** The console's theme applies only while the appearance setting is Match Awake. */
function applyConsoleTheme(theme: ConsoleTheme): void {
  try {
    if (readThemePreference() === MATCH_AWAKE_THEME_ID) setAppearanceMode(theme);
  } catch {
    // Storage the browser refuses leaves the appearance as it is.
  }
}

/**
 * Whether the gateway has ended this tab's session: it says so, or, once the browser has let the
 * session's cookie go, it hears no sign-in at all. Either way nothing in this page can sign in again.
 */
async function sessionEnded(): Promise<boolean> {
  try {
    const answer = await fetch("/", { credentials: "same-origin", cache: "no-store" });
    const body = await answer.text();
    return isSessionEndedAnswer(answer.status, body) || isSignedOutAnswer(answer.status, body);
  } catch {
    return false;
  }
}

/** Tells each primary environment's watch whether its connection is up, and the tab's shows. */
function watchPrimaryConnection(start: () => SessionWatch): void {
  let current: SessionWatch | null = null;
  let unwatch = () => {};
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") current?.shown();
  });
  appAtomRegistry.subscribe(
    primaryEnvironmentIdAtom,
    (environmentId: EnvironmentId | null) => {
      unwatch();
      current?.stop();
      current = null;
      unwatch = () => {};
      if (environmentId === null) return;
      const watch = start();
      current = watch;
      unwatch = appAtomRegistry.subscribe(
        environmentPresentations.presentationAtom(environmentId),
        (presentation) => watch.connected(presentation?.connection.phase === "connected"),
        { immediate: true },
      );
    },
    { immediate: true },
  );
}

/**
 * Protocol v1 with Awake's console, in Awake's build: the boot fragment's theme, the console's
 * theme messages and prompts while embedded, and word to the console when the gateway ends the
 * session, or in a tab of its own, a reload.
 * The console's origin comes from the server; without a valid one, nothing is taken or posted.
 */
export function startAwakeConsoleBridge(): void {
  if (!IS_AWAKE_BRAND) return;
  const boot = takeBootTheme(window.location.hash);
  if (boot.hash !== window.location.hash) {
    const { pathname, search } = window.location;
    window.history.replaceState(window.history.state, "", `${pathname}${search}${boot.hash}`);
  }
  // The box's default theme can land after boot, so the console's theme waits for it.
  let latestTheme = boot.theme;
  const apply = () => {
    if (latestTheme !== undefined) applyConsoleTheme(latestTheme);
  };
  apply();
  appAtomRegistry.subscribe(primaryServerSettingsAtom, apply);

  const parent = window.parent;
  const framed = parent !== window;
  const consoleOrigin = () =>
    awakeConsoleOriginFrom(appAtomRegistry.get(primaryServerConfigAtom)?.awakeConsoleOrigin);
  // The gateway's end of the session. Framed, Chat tells the console, which draws its own state for
  // it. In a tab of its own, Chat reloads: the gateway sends the tab back through Awake, which signs
  // Chat in again, or shows its own page with the way there.
  watchPrimaryConnection(() =>
    watchSessionEnd({
      check: sessionEnded,
      ended: () => {
        if (!framed) {
          window.location.reload();
          return;
        }
        const origin = consoleOrigin();
        if (origin !== undefined) parent.postMessage(SESSION_ENDED_MESSAGE, origin);
      },
      hidden: () => document.visibilityState === "hidden",
      setTimeout: (run, ms) => window.setTimeout(run, ms),
      clearTimeout: (handle) => window.clearTimeout(handle as number),
    }),
  );
  if (!framed) return;
  // Only the console frames Chat, as the gateway's frame-ancestors allow, and its sheet is the
  // page's ground, so Match Awake's header takes that ground here (Awake's FDD-0053 §16).
  document.documentElement.setAttribute(FRAMED_ATTRIBUTE, "");
  // Chat says it takes the console's prompts as soon as it can (Awake's FDD-0062 §6.15).
  awakeConsoleCompose();
  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const theme = consoleThemeMessage(event, consoleOrigin());
    if (theme === undefined) return;
    latestTheme = theme;
    apply();
  });
}
