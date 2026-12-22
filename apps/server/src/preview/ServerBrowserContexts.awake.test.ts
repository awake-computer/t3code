// oxlint-disable effecttsgo/node-builtin-import -- The proxy file is a real one, as a host writes it.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import type { Browser, BrowserContext, BrowserType } from "playwright-core";
import { describe, expect, it, vi } from "vite-plus/test";

import { PROXY_FILE_VARIABLE } from "./BrowserProxyFile.ts";
import { ServerBrowserContexts } from "./ServerBrowserContexts.ts";

const makeContext = () =>
  ({ on: vi.fn(), pages: () => [], close: async () => {} }) as unknown as BrowserContext;

// A pool on a stand-in for Playwright's Chromium, which records what each launch is given.
const makePool = (env: Readonly<Record<string, string>>) => {
  const launch = vi.fn<BrowserType["launch"]>(
    async () =>
      ({
        on: vi.fn(),
        contexts: () => [],
        newContext: async () => makeContext(),
        close: async () => {},
      }) as unknown as Browser,
  );
  const persistent = vi.fn<BrowserType["launchPersistentContext"]>(async () => makeContext());
  const pool = new ServerBrowserContexts({
    profilesDir: "/test/profiles",
    executable: async () => "/test/chromium",
    env,
    chrome: { version: "157.0.8103.78", platform: "linux" },
    browserType: { launch, launchPersistentContext: persistent },
    fs: { mkdir: async () => undefined, rm: async () => undefined },
  });
  return { pool, launch, persistent };
};

describe("ServerBrowserContexts behind a host's proxy", () => {
  it("allows only an explicit sandbox opt-out", async () => {
    const { pool, launch } = makePool({ T3CODE_SERVER_BROWSER_SANDBOX: "0" });
    await pool.contextFor(INCOGNITO_BROWSER_PROFILE_ID);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({ chromiumSandbox: false });
    await pool.close();
    const sandboxed = makePool({ T3CODE_SERVER_BROWSER_SANDBOX: "false" });
    await sandboxed.pool.contextFor(INCOGNITO_BROWSER_PROFILE_ID);
    expect(sandboxed.launch.mock.calls[0]?.[0]).toMatchObject({ chromiumSandbox: true });
    await sandboxed.pool.close();
  });

  it("launches through the environment's proxy, loopback alone around it, and with none without one", async () => {
    const { pool, launch } = makePool({
      HTTPS_PROXY: "http://egress.awake:3128",
      NO_PROXY: "mint.awake",
    });
    await pool.contextFor(INCOGNITO_BROWSER_PROFILE_ID);
    expect(launch.mock.calls[0]?.[0]).toMatchObject({
      proxy: {
        server: "http://egress.awake:3128",
        bypass: "localhost,127.0.0.1,[::1],*.localhost",
      },
    });
    await pool.close();
    const direct = makePool({});
    await direct.pool.contextFor("default");
    expect(direct.persistent.mock.calls[0]?.[1]).not.toHaveProperty("proxy");
    await direct.pool.close();
  });

  it("reads the file for the browser's proxy at each launch, and keeps nothing of it", async () => {
    const main = "http://egress.awake:3128";
    const own = "http://egress.awake:3130";
    const next = "http://egress.awake:3131";
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-proxy-file-test-"));
    const file = NodePath.join(directory, "proxy");
    const { pool, persistent } = makePool({ HTTPS_PROXY: main, [PROXY_FILE_VARIABLE]: file });
    try {
      await pool.contextFor("before");
      NodeFS.writeFileSync(file, `${own}\n`);
      await pool.contextFor("appeared");
      NodeFS.writeFileSync(file, `${next}\n`);
      await pool.contextFor("changed");
      NodeFS.rmSync(file);
      await pool.contextFor("gone");
      const servers = persistent.mock.calls.map(([, launch]) => launch?.proxy?.server);
      expect(servers).toEqual([main, own, next, main]);
      // A directory in the file's place can't be read, and no browser starts on another proxy.
      NodeFS.mkdirSync(file);
      await expect(pool.contextFor("unreadable")).rejects.toThrow(PROXY_FILE_VARIABLE);
      expect(persistent).toHaveBeenCalledTimes(4);
    } finally {
      await pool.close();
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  });
});
