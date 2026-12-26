import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { vi } from "vite-plus/test";

vi.mock(import("../config.ts"), async (original) => ({
  ...(await original()),
  awakeBuild: true,
}));

import { requireAdvertisedModel } from "./OrchestratorMcpService.ts";

const provider = (canUpdate: boolean): ServerProvider => ({
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "3.1.9",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-26T00:00:00.000Z",
  models: [{ slug: "claude-here", name: "Claude Here", isCustom: false, capabilities: null }],
  updateRequiredModels: [
    { slug: "claude-synthetic-next", name: "Claude Next", minVersion: "3.2.0" },
  ],
  versionAdvisory: {
    status: "unknown",
    currentVersion: "3.1.9",
    latestVersion: null,
    updateCommand: null,
    canUpdate,
    checkedAt: null,
    message: null,
  },
  slashCommands: [],
  skills: [],
});

it.effect("tells an agent who updates a CLI too old for the model it asked for", () =>
  Effect.gen(function* () {
    const told = (canUpdate: boolean) =>
      requireAdvertisedModel(provider(canUpdate), "claude-synthetic-next").pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      );
    const tooOld =
      "Model claude-synthetic-next needs provider claudeAgent at v3.2.0 or newer, but the detected CLI is v3.1.9.";
    assert.strictEqual(
      yield* told(false),
      `${tooOld} Awake updates it in this box, so use another model until then.`,
    );
    assert.strictEqual(
      yield* told(true),
      `${tooOld} Ask the user to update it or point the provider's binary path at a newer install.`,
    );
  }),
);
