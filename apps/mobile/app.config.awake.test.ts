import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { afterEach, expect, it, vi } from "vite-plus/test";

import { AWAKE_EAS_PROJECT_ID } from "./app.config.awake.ts";

// The config reads the environment through loadRepoEnv; keep it to what each test stubs.
const STUBBED = [
  "APP_VARIANT",
  "T3CODE_DISTRIBUTION",
  "T3CODE_RELAY_URL",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "EXPO_PUBLIC_OTLP_TRACES_TOKEN",
  "AWAKE_APPLE_TEAM_ID",
  "AWAKE_CONSOLE_HOST",
] as const;
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => Object.fromEntries(STUBBED.map((name) => [name, process.env[name]])),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(env: Partial<Record<(typeof STUBBED)[number], string>>) {
  vi.resetModules();
  for (const name of STUBBED) vi.stubEnv(name, env[name]);
  return (await import("./app.config.ts")).default;
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]);
  }
  return [];
}

function pluginNames(plugins: unknown[] | undefined): string[] {
  return (plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) as string);
}

it("leaves T3 Code's config as it is without T3CODE_DISTRIBUTION", async () => {
  const config = await loadConfig({});
  expect(config.name).toBe("T3 Code");
  expect(config.ios?.bundleIdentifier).toBe("com.t3tools.t3code");
  expect(config.extra?.distribution).toBeUndefined();
});

it("builds Awake Mobile with T3CODE_DISTRIBUTION=awake", async () => {
  const config = await loadConfig({ T3CODE_DISTRIBUTION: "awake" });
  expect(config).toMatchObject({
    name: "Awake",
    slug: "awake",
    owner: "gad-systems",
    scheme: "awake",
    updates: { enabled: false, url: `https://u.expo.dev/${AWAKE_EAS_PROJECT_ID}` },
    ios: {
      bundleIdentifier: "computer.awake.mobile",
      associatedDomains: ["applinks:app.awake.computer", "webcredentials:app.awake.computer"],
    },
    android: { package: "computer.awake.mobile" },
    extra: {
      distribution: "awake",
      awake: { consoleOrigin: "https://app.awake.computer" },
      eas: { projectId: AWAKE_EAS_PROJECT_ID },
      relay: { url: null },
      clerk: { publishableKey: null, jwtTemplate: null },
      observability: { tracesUrl: null, tracesDataset: null, tracesToken: null },
    },
  });
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    "$(AppIdentifierPrefix)computer.awake.mobile",
  ]);
  // Awake's Apple team comes from AWAKE_APPLE_TEAM_ID alone, never T3's.
  expect(config.ios?.appleTeamId).toBeUndefined();
  // The sign-in's return opens the app on Android as the universal link does on iOS (FDD-0074 §6.2).
  expect(config.android?.intentFilters).toEqual([
    {
      action: "VIEW",
      autoVerify: true,
      data: [{ scheme: "https", host: "app.awake.computer", pathPrefix: "/m/auth/done" }],
      category: ["BROWSABLE", "DEFAULT"],
    },
  ]);
});

it("turns off what reaches past Awake's gateway, and what shows a box's words outside the app", async () => {
  const config = await loadConfig({ T3CODE_DISTRIBUTION: "awake" });
  const plugins = pluginNames(config.plugins);
  for (const dropped of ["@clerk/expo", "expo-widgets", "./plugins/withWidgetLogoAsset.cjs"]) {
    expect(plugins).not.toContain(dropped);
  }
  expect(plugins).toContain("expo-sharing");
  // HTTPS alone on Android, as App Transport Security is on iOS.
  expect(plugins).not.toContain("./plugins/withAndroidNetworkSecurityConfig.cjs");
  expect(plugins).toContain("./plugins/withAwakeAndroidNetworkSecurityConfig.cjs");
  const security = NodeFS.readFileSync(
    NodePath.join(import.meta.dirname, "plugins/withAwakeAndroidNetworkSecurityConfig.cjs"),
    "utf8",
  );
  expect(security).toContain('cleartextTrafficPermitted="false"');
  expect(security).not.toContain('cleartextTrafficPermitted="true"');
  const infoPlist = config.ios?.infoPlist ?? {};
  expect(infoPlist.NSAppTransportSecurity).toBeUndefined();
  expect(infoPlist.NSLocalNetworkUsageDescription).toBeUndefined();
  expect(
    Object.keys(config.extra ?? {}).filter((key) => key.startsWith("EXPO_PUBLIC_CLERK_")),
  ).toEqual([]);
  const camera = config.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-camera",
  );
  expect(camera).toMatchObject(["expo-camera", { barcodeScannerEnabled: false }]);
});

it("names no T3 product, domain or account anywhere in Awake's config", async () => {
  const config = await loadConfig({ T3CODE_DISTRIBUTION: "awake" });
  const found = strings(config).filter((value) =>
    /t3 ?code|t3tools|t3\.codes|pingdotgg/i.test(value),
  );
  expect(found).toEqual([]);
});

it.each([
  ["development", "Awake Dev", "computer.awake.mobile.dev", "awake-dev"],
  ["preview", "Awake Preview", "computer.awake.mobile.preview", "awake-preview"],
  ["production", "Awake", "computer.awake.mobile", "awake"],
])("gives APP_VARIANT=%s its own name, IDs and scheme", async (variant, name, id, scheme) => {
  const config = await loadConfig({ T3CODE_DISTRIBUTION: "awake", APP_VARIANT: variant });
  expect(config.name).toBe(name);
  expect(config.ios?.bundleIdentifier).toBe(id);
  expect(config.android?.package).toBe(id);
  expect(config.scheme).toBe(scheme);
  const sharing = config.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-sharing",
  );
  expect(sharing).toMatchObject(["expo-sharing", { ios: { appGroupId: `group.${id}` } }]);
});

it.each([
  ["T3CODE_RELAY_URL", "https://relay.example.test"],
  ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_x"],
  ["EXPO_PUBLIC_OTLP_TRACES_TOKEN", "token"],
] as const)("refuses an Awake build with %s set", async (name, value) => {
  await expect(loadConfig({ T3CODE_DISTRIBUTION: "awake", [name]: value })).rejects.toThrow(name);
});

it("refuses a distribution it doesn't know", async () => {
  await expect(loadConfig({ T3CODE_DISTRIBUTION: "awake-preview" })).rejects.toThrow(
    'T3CODE_DISTRIBUTION must be "awake" or unset.',
  );
});

it("takes Awake's Apple team from AWAKE_APPLE_TEAM_ID, and refuses one that isn't a team ID", async () => {
  expect(
    (await loadConfig({ T3CODE_DISTRIBUTION: "awake", AWAKE_APPLE_TEAM_ID: "ABCDE12345" })).ios
      ?.appleTeamId,
  ).toBe("ABCDE12345");
  await expect(
    loadConfig({ T3CODE_DISTRIBUTION: "awake", AWAKE_APPLE_TEAM_ID: "abc" }),
  ).rejects.toThrow("AWAKE_APPLE_TEAM_ID");
});

it("signs in to the console AWAKE_CONSOLE_HOST names, everywhere the build names one", async () => {
  const config = await loadConfig({
    T3CODE_DISTRIBUTION: "awake",
    AWAKE_CONSOLE_HOST: "app.dev.awake.computer",
  });
  expect(config.ios?.associatedDomains).toEqual([
    "applinks:app.dev.awake.computer",
    "webcredentials:app.dev.awake.computer",
  ]);
  expect(config.extra?.awake).toEqual({ consoleOrigin: "https://app.dev.awake.computer" });
  expect(strings(config).filter((value) => value.includes("app.awake.computer"))).toEqual([]);
  await expect(
    loadConfig({ T3CODE_DISTRIBUTION: "awake", AWAKE_CONSOLE_HOST: "app.example.test" }),
  ).rejects.toThrow("AWAKE_CONSOLE_HOST must be");
});

it("names icons that exist", async () => {
  const config = await loadConfig({ T3CODE_DISTRIBUTION: "awake" });
  const assets = strings(config).filter((value) => value.startsWith("./assets/awake/"));
  expect(assets.length).toBeGreaterThan(4);
  for (const asset of new Set(assets)) {
    expect(NodeFS.existsSync(NodePath.join(import.meta.dirname, asset)), asset).toBe(true);
  }
});
