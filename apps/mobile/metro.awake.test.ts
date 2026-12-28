import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

type Resolution = { readonly type: string; readonly filePath: string };
type Context = {
  readonly originModulePath: string;
  readonly resolveRequest: (context: Context, name: string, platform: string) => Resolution;
};
type Config = { readonly resolver: { readonly resolveRequest?: Context["resolveRequest"] } };

const { withAwakeNames } = NodeModule.createRequire(import.meta.url)("./metro.awake.cjs") as {
  withAwakeNames: (config: Config, env: Record<string, string>) => Config;
};

const named = NodePath.join(import.meta.dirname, "src/features/awake/gtNamed.ts");
const installed = "/repo/node_modules/gt-react-native/dist/module/index.js";

function resolved(name: string, originModulePath: string, distribution = "awake") {
  const resolveRequest = () => ({ type: "sourceFile", filePath: installed });
  const config = withAwakeNames({ resolver: {} }, { T3CODE_DISTRIBUTION: distribution });
  return (config.resolver.resolveRequest ?? resolveRequest)(
    { originModulePath, resolveRequest },
    name,
    "ios",
  ).filePath;
}

describe("withAwakeNames", () => {
  it("gives the app's and the packages' imports of GT the named one", () => {
    expect(resolved("gt-react-native", "/repo/apps/mobile/src/App.tsx")).toBe(named);
    expect(resolved("gt-i18n", "/repo/packages/client-runtime/src/errors.ts")).toBe(named);
  });

  it("gives GT itself to the named one and to GT's own packages", () => {
    expect(resolved("gt-react-native", named)).toBe(installed);
    expect(resolved("gt-i18n", installed)).toBe(installed);
  });

  it("changes no other import, and nothing in T3 Code's own build", () => {
    expect(resolved("gt-react-native/testing", "/repo/apps/mobile/src/App.tsx")).toBe(installed);
    expect(resolved("gt-react-native", "/repo/apps/mobile/src/App.tsx", "")).toBe(installed);
  });
});
