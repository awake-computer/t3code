import { describe, expect, it, vi } from "vite-plus/test";

import {
  AWAKE_BROWSER_PATH,
  BROWSER_READY_MESSAGE,
  browserPageMessage,
  consoleBrowserLink,
  consoleShownMessage,
  consoleThemeMessage,
  isBoxLocalLink,
  isSessionEndedAnswer,
  isSignedOutAnswer,
  LANDING_WAIT_MS,
  leftTheIndex,
  SESSION_CHECK_MS,
  SESSION_ENDED_MESSAGE,
  takeBootTheme,
  watchSessionEnd,
} from "./awakeConsole";

const consoleOrigin = "https://app.awake.computer";
const themeFrom = (origin: string, data: unknown) =>
  consoleThemeMessage({ origin, data }, consoleOrigin);

describe("protocol v1 with Awake's console", () => {
  it("takes the boot theme from the fragment and leaves the rest of it", () => {
    expect(takeBootTheme("#awake-theme=dark")).toEqual({ theme: "dark", hash: "" });
    expect(takeBootTheme("#awake-theme=system&x=1")).toEqual({ theme: "system", hash: "#x=1" });
    expect(takeBootTheme("#awake-theme=sepia")).toEqual({ theme: undefined, hash: "" });
    expect(takeBootTheme("#section")).toEqual({ theme: undefined, hash: "#section" });
    expect(takeBootTheme("")).toEqual({ theme: undefined, hash: "" });
  });

  it("takes a theme only from exactly the console's origin, in v1's shape", () => {
    const v1 = { awake: "chat", theme: "light" };
    expect(themeFrom(consoleOrigin, v1)).toBe("light");
    expect(themeFrom("https://other.example", v1)).toBeUndefined();
    expect(themeFrom(`${consoleOrigin}.other.example`, v1)).toBeUndefined();
    expect(themeFrom("http://app.awake.computer", v1)).toBeUndefined();
    // With no console origin from the server, no message counts.
    expect(consoleThemeMessage({ origin: consoleOrigin, data: v1 }, undefined)).toBeUndefined();
    expect(themeFrom(consoleOrigin, { awake: "chat", theme: "sepia" })).toBeUndefined();
    expect(themeFrom(consoleOrigin, { theme: "dark" })).toBeUndefined();
    expect(themeFrom(consoleOrigin, "dark")).toBeUndefined();
  });

  it("knows the gateway's end of the session, and reports it in v1's shape", () => {
    expect(isSessionEndedAnswer(401, '{"code":"stream.session_ended"}')).toBe(true);
    expect(isSessionEndedAnswer(403, '{"code":"stream.not_allowed"}')).toBe(false);
    expect(isSessionEndedAnswer(200, "stream.session_ended")).toBe(false);
    // Once the browser lets the ended session's cookie go, the gateway hears no sign-in at all.
    const page = '<span class="code" id="code">stream.open_from_awake</span>';
    expect(isSignedOutAnswer(403, page)).toBe(true);
    expect(isSignedOutAnswer(403, '<span class="code" id="code">stream.not_allowed</span>')).toBe(
      false,
    );
    expect(isSignedOutAnswer(401, page)).toBe(false);
    expect(isSignedOutAnswer(200, page)).toBe(false);
    expect(SESSION_ENDED_MESSAGE).toEqual({
      awake: "chat",
      state: "failed",
      code: "stream.session_ended",
    });
  });

  it("takes a link for its browser only to the box's own addresses, from exactly the console", () => {
    const link = (origin: string, data: unknown) =>
      consoleBrowserLink({ origin, data }, consoleOrigin);
    for (const url of [
      "http://localhost:5173/",
      "https://localhost:8443/checkout?step=2#pay",
      "http://app.localhost:3000/",
      "http://127.0.0.1:8080/",
      "http://127.1.2.3/",
      "http://[::1]:4000/",
    ]) {
      expect(isBoxLocalLink(url)).toBe(true);
      expect(link(consoleOrigin, { awake: "chat", browser: url })).toBe(url);
    }
    for (const url of [
      "http://0.0.0.0:3000/",
      "http://10.0.0.5:3000/",
      "https://example.com/",
      "http://localhost.example.com/",
      "http://user:secret@localhost:5173/",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "localhost:5173",
      `http://localhost/${"x".repeat(2048)}`,
    ]) {
      expect(isBoxLocalLink(url)).toBe(false);
      expect(link(consoleOrigin, { awake: "chat", browser: url })).toBeUndefined();
    }
    const v1 = { awake: "chat", browser: "http://localhost:5173/" };
    expect(link("https://other.example", v1)).toBeUndefined();
    expect(link(consoleOrigin, { browser: "http://localhost:5173/" })).toBeUndefined();
    expect(consoleBrowserLink({ origin: consoleOrigin, data: v1 }, undefined)).toBeUndefined();
    expect(link(consoleOrigin, BROWSER_READY_MESSAGE)).toBeUndefined();
    expect(BROWSER_READY_MESSAGE).toEqual({ awake: "chat", browser: "ready" });
  });

  it("says it's ready for a link once it has left its index, or after its wait", async () => {
    vi.useFakeTimers();
    try {
      const settled = (pathname: () => string) => {
        const state = { done: false };
        void leftTheIndex(pathname).then(() => {
          state.done = true;
        });
        return state;
      };
      let path = "/";
      const landing = settled(() => path);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(landing.done).toBe(false);
      path = "/draft/d1";
      await vi.advanceTimersByTimeAsync(100);
      expect(landing.done).toBe(true);

      const onAThread = settled(() => "/env/thread");
      await vi.advanceTimersByTimeAsync(0);
      expect(onAThread.done).toBe(true);

      const stuck = settled(() => "/");
      await vi.advanceTimersByTimeAsync(LANDING_WAIT_MS - 200);
      expect(stuck.done).toBe(false);
      await vi.advanceTimersByTimeAsync(300);
      expect(stuck.done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the browser alone at the one path the gateway's entry admits", () => {
    expect(AWAKE_BROWSER_PATH).toBe("/awake/browser");
  });

  it("takes whether the console shows the browser alone only from exactly the console", () => {
    const shown = (origin: string, data: unknown) =>
      consoleShownMessage({ origin, data }, consoleOrigin);
    expect(shown(consoleOrigin, { awake: "chat", shown: true })).toBe(true);
    expect(shown(consoleOrigin, { awake: "chat", shown: false })).toBe(false);
    expect(shown("https://other.example", { awake: "chat", shown: true })).toBeUndefined();
    expect(shown(consoleOrigin, { awake: "chat", shown: "true" })).toBeUndefined();
    expect(shown(consoleOrigin, { shown: true })).toBeUndefined();
    expect(shown(consoleOrigin, true)).toBeUndefined();
    const v1 = { origin: consoleOrigin, data: { awake: "chat", shown: true } };
    expect(consoleShownMessage(v1, undefined)).toBeUndefined();
  });

  it("tells the console only the origin of the page its browser shows, or nothing", () => {
    const page = (url: string | null | undefined) => browserPageMessage(url).page;
    expect(browserPageMessage("http://localhost:5173/pricing?plan=team#faq")).toEqual({
      awake: "chat",
      page: "http://localhost:5173",
    });
    expect(page("https://localhost:8443/checkout")).toBe("https://localhost:8443");
    expect(page("http://[::1]:3000/")).toBe("http://[::1]:3000");
    expect(page("https://github.com/awake-computer")).toBe("https://github.com");
    for (const url of [null, undefined, "", "about:blank", "file:///a.html", "pricing"]) {
      expect(page(url)).toBe("");
    }
  });
});

describe("watching the box's connection for the gateway's end of the session", () => {
  const watching = (answer: () => Promise<boolean>, hidden: () => boolean = () => false) => {
    const asked = { count: 0 };
    const ended = vi.fn();
    const watch = watchSessionEnd({
      check: () => {
        asked.count += 1;
        return answer();
      },
      ended,
      hidden,
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    return { asked, ended, watch };
  };
  const inTurn =
    (...answers: boolean[]) =>
    () =>
      Promise.resolve(answers.shift() ?? false);

  it("asks as the connection drops, then every 15 s while it stays down, and says so once", async () => {
    vi.useFakeTimers();
    try {
      const { asked, ended, watch } = watching(inTurn(false, false, true));
      // Down from the start is no drop: nothing was ever signed in to end.
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS * 3);
      expect(asked.count).toBe(0);
      watch.connected(true);
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(asked.count).toBe(1);
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS - 1);
      expect(asked.count).toBe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(asked.count).toBe(2);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS);
      expect(asked.count).toBe(3);
      expect(ended).toHaveBeenCalledOnce();
      watch.connected(true);
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS * 3);
      expect(asked.count).toBe(3);
      expect(ended).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops asking once the connection is back, and minds no answer that comes after", async () => {
    vi.useFakeTimers();
    try {
      let settle: (ended: boolean) => void = () => {};
      const { asked, ended, watch } = watching(
        () => new Promise<boolean>((resolve) => (settle = resolve)),
      );
      watch.connected(true);
      watch.connected(false);
      expect(asked.count).toBe(1);
      watch.connected(true);
      settle(true);
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS * 3);
      expect(ended).not.toHaveBeenCalled();
      expect(asked.count).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks only while the tab shows, and at once as it shows again", async () => {
    vi.useFakeTimers();
    try {
      let hidden = true;
      const { asked, ended, watch } = watching(inTurn(true), () => hidden);
      watch.connected(true);
      watch.shown();
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS * 4);
      expect(asked.count).toBe(0);
      hidden = false;
      watch.shown();
      await vi.advanceTimersByTimeAsync(0);
      expect(asked.count).toBe(1);
      expect(ended).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts an ask that fails as no end, and asks again", async () => {
    vi.useFakeTimers();
    try {
      const answers = [Promise.reject(new TypeError("Failed to fetch")), Promise.resolve(true)];
      const { asked, ended, watch } = watching(() => answers.shift() ?? Promise.resolve(false));
      watch.connected(true);
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS);
      expect(asked.count).toBe(2);
      expect(ended).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks nothing once stopped", async () => {
    vi.useFakeTimers();
    try {
      const { asked, ended, watch } = watching(inTurn(false, true));
      watch.connected(true);
      watch.connected(false);
      await vi.advanceTimersByTimeAsync(0);
      watch.stop();
      expect(vi.getTimerCount()).toBe(0);
      watch.shown();
      await vi.advanceTimersByTimeAsync(SESSION_CHECK_MS * 3);
      expect(asked.count).toBe(1);
      expect(ended).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
