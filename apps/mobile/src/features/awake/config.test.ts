import { describe, expect, it } from "vite-plus/test";

import { resolveAwakeConfig } from "./config";

describe("resolveAwakeConfig", () => {
  it("reads Awake's console from the app's extra", () => {
    expect(
      resolveAwakeConfig({
        distribution: "awake",
        awake: { consoleOrigin: "https://app.awake.computer/" },
      }),
    ).toEqual({ consoleOrigin: "https://app.awake.computer" });
  });

  it("is null in T3 Code's own build", () => {
    expect(resolveAwakeConfig({})).toBeNull();
    expect(resolveAwakeConfig(undefined)).toBeNull();
    expect(
      resolveAwakeConfig({ awake: { consoleOrigin: "https://app.awake.computer" } }),
    ).toBeNull();
  });

  it("refuses a console that isn't https", () => {
    expect(
      resolveAwakeConfig({
        distribution: "awake",
        awake: { consoleOrigin: "http://app.awake.computer" },
      }),
    ).toBeNull();
    expect(
      resolveAwakeConfig({ distribution: "awake", awake: { consoleOrigin: "not a url" } }),
    ).toBeNull();
  });
});
