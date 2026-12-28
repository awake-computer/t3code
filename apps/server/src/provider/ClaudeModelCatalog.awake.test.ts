import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind } from "@t3tools/contracts";
import { vi } from "vite-plus/test";

vi.mock(import("../config.ts"), async (original) => ({
  ...(await original()),
  awakeBuild: true,
}));

import {
  formatClaudeVersionUpgradeMessage,
  resolveClaudeModelCatalog,
  scopeClaudeUpgradeMessageToChannel,
} from "./ClaudeModelCatalog.ts";
import { resolveProviderCatalog } from "./ModelManifest.ts";

const catalogOf = (name: string, minVersion?: string) =>
  resolveClaudeModelCatalog(
    resolveProviderCatalog(
      {
        version: 1,
        currentModels: {},
        providers: {
          claudeAgent: {
            profiles: {},
            models: [
              {
                slug: "claude-synthetic-next",
                name,
                status: "current",
                adapter: { claudeCode: { minVersion } },
              },
            ],
          },
        },
      },
      ProviderDriverKind.make("claudeAgent"),
    ) ?? undefined,
  );

describe("Claude Code's upgrade message in Awake's build", () => {
  const catalog = catalogOf("Claude Next", "3.2.0");
  const waits =
    "Claude Next needs Claude Code v3.2.0 or newer. It appears in the model picker once Awake updates Claude Code in your box.";
  const settled = (
    now: typeof catalog,
    message: string,
    versionAdvisory: { latestVersion: string | null; canUpdate: boolean },
  ) =>
    scopeClaudeUpgradeMessageToChannel(now, {
      version: "3.1.9",
      message,
      versionAdvisory: { updateCommand: null, ...versionAdvisory },
    }).message;

  it("leaves a box's Claude Code to Awake", () => {
    assert.strictEqual(formatClaudeVersionUpgradeMessage(catalog, "3.1.9"), waits);
    assert.isUndefined(formatClaudeVersionUpgradeMessage(catalog, "3.2.0"));
    for (const latestVersion of [null, "3.1.9", "3.2.0"]) {
      assert.strictEqual(settled(catalog, waits, { latestVersion, canUpdate: false }), waits);
    }
    const awakes = { latestVersion: null, canUpdate: false };
    assert.isUndefined(settled(catalogOf("Claude Next"), waits, awakes));
  });

  it("leaves a copy that updates itself to its user, by the catalog as it is by then", () => {
    const own = { latestVersion: null, canUpdate: true };
    assert.strictEqual(
      settled(catalog, waits, own),
      "Claude Code v3.1.9 is too old for Claude Next. Upgrade to v3.2.0 or newer to access it.",
    );
    assert.strictEqual(
      settled(catalogOf("Claude Renamed", "3.3.0"), waits, own),
      "Claude Code v3.1.9 is too old for Claude Renamed. Upgrade to v3.3.0 or newer to access it.",
    );
    assert.isUndefined(settled(catalogOf("Claude Next"), waits, own));
    assert.strictEqual(settled(catalog, "Signed out.", own), "Signed out.");
  });
});
