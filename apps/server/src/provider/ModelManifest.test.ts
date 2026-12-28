import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProviderDriverKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { MAX_MANIFEST_BYTES, MAX_TEXT_LENGTH } from "./awakeModelManifest.ts";
import * as ModelManifest from "./ModelManifest.ts";

const REMOTE_UPDATED_AT = "2099-01-01T00:00:00Z";

const REMOTE_MANIFEST: ModelManifest.ModelManifestData = {
  version: 1,
  updatedAt: REMOTE_UPDATED_AT,
  currentModels: {
    codex: ["remote-model"],
    claudeAgent: ["remote-agent-model"],
  },
};

const REMOTE_CLAUDE_MANIFEST: ModelManifest.ModelManifestData = {
  version: 1,
  updatedAt: REMOTE_UPDATED_AT,
  currentModels: {},
  providers: {
    claudeAgent: {
      profiles: {
        synthetic: {
          adapter: { claudeCode: { effortMap: { extreme: "high" } } },
        },
      },
      models: [
        {
          slug: "remote-only-model",
          name: "Remote Only Model",
          status: "current",
          profile: "synthetic",
        },
      ],
    },
  },
};

const remoteClaudeManifestWithCompatibility = (
  compatibility: unknown,
): ModelManifest.ModelManifestData => ({
  ...REMOTE_CLAUDE_MANIFEST,
  providers: {
    claudeAgent: {
      profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
      models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models.map((model) => ({
        ...model,
        adapter: { claudeCode: compatibility },
      })),
    },
  },
});

const INVALID_REMOTE_MANIFESTS: ReadonlyArray<ModelManifest.ModelManifestData> = [
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: {
          synthetic: {
            adapter: { claudeCode: { effortMap: { extreme: 123 } } },
          },
        },
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: {},
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
        models: [
          ...REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
          {
            slug: "remote-only-model",
            name: "Duplicate Remote Model",
            status: "current",
            profile: "synthetic",
          },
        ],
      },
    },
  },
  {
    ...REMOTE_CLAUDE_MANIFEST,
    providers: {
      claudeAgent: {
        defaults: { chat: "absent-model" },
        profiles: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.profiles,
        models: REMOTE_CLAUDE_MANIFEST.providers!.claudeAgent!.models,
      },
    },
  },
  remoteClaudeManifestWithCompatibility({ minVersion: "2.x" }),
  remoteClaudeManifestWithCompatibility({ maxVersionExclusive: "2.x" }),
  remoteClaudeManifestWithCompatibility({
    minVersion: "2.2",
    maxVersionExclusive: "2.1",
  }),
];

const layerHttpClient = (handler: () => Response) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, handler()))),
  );

const layerService = (input: {
  readonly prefix: string;
  readonly response: () => Response;
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
}) =>
  ServerConfig.layerTest(process.cwd(), { prefix: input.prefix }).pipe(
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(ServerSettings.layerTest(input.settings ?? {})),
    Layer.provideMerge(layerHttpClient(input.response)),
  );

describe("ModelManifest service", () => {
  it.effect("prefers a fetched manifest over the bundle and caches it to disk", () =>
    Effect.gen(function* () {
      const service = yield* ModelManifest.make;
      const refreshed = yield* service.refresh;
      assert.deepStrictEqual(refreshed, REMOTE_MANIFEST);

      const rebooted = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* rebooted.current, REMOTE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-fetch-test",
          response: () => Response.json(REMOTE_MANIFEST),
        }),
      ),
    ),
  );

  it.effect(
    "ignores older remote edits without replacing the current manifest or disk cache",
    () => {
      let remote = { ...REMOTE_MANIFEST, updatedAt: "2000-01-01T00:00:00Z" };
      return Effect.gen(function* () {
        const service = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
        assert.deepStrictEqual(yield* service.current, ModelManifest.BUNDLED_MODEL_MANIFEST);

        remote = { ...REMOTE_MANIFEST, updatedAt: REMOTE_UPDATED_AT };
        assert.deepStrictEqual(yield* service.forceRefresh, REMOTE_MANIFEST);
        remote = { ...REMOTE_MANIFEST, updatedAt: ModelManifest.BUNDLED_MODEL_MANIFEST.updatedAt! };
        assert.deepStrictEqual(yield* service.forceRefresh, REMOTE_MANIFEST);
        const rebooted = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* rebooted.current, REMOTE_MANIFEST);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerService({
            prefix: "model-manifest-stale-fetch-test",
            response: () => Response.json(remote),
          }),
        ),
      );
    },
  );

  it.effect("preserves the last-good remote cache when later payloads are invalid", () => {
    let responseIndex = 0;
    const responses = [REMOTE_CLAUDE_MANIFEST, ...INVALID_REMOTE_MANIFESTS];

    return Effect.gen(function* () {
      const service = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* service.refresh, REMOTE_CLAUDE_MANIFEST);

      for (const _invalid of INVALID_REMOTE_MANIFESTS) {
        yield* TestClock.adjust("1 hour");
        responseIndex += 1;
        assert.deepStrictEqual(yield* service.refresh, REMOTE_CLAUDE_MANIFEST);
      }

      const rebooted = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* rebooted.current, REMOTE_CLAUDE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-last-good-test",
          response: () => Response.json(responses[responseIndex]),
        }),
      ),
    );
  });

  it.effect("drops a disk cache of a manifest older than the bundled one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const cachePath = path.join(config.stateDir, "model-manifest.json");
      const { updatedAt: _undated, ...undatedManifest } = REMOTE_MANIFEST;
      for (const stale of [
        undatedManifest,
        { ...REMOTE_MANIFEST, updatedAt: "2000-01-01T00:00:00Z" },
        // The last bundle before Antigravity below 1.5 became broken.
        { ...REMOTE_MANIFEST, updatedAt: "2026-11-14T15:58:47Z" },
      ]) {
        yield* fs.writeFileString(
          cachePath,
          yield* ModelManifest.encodeManifestCache({ fetchedAtMs: 0, manifest: stale }),
        );
        const service = yield* ModelManifest.make;
        assert.deepStrictEqual(yield* service.current, ModelManifest.BUNDLED_MODEL_MANIFEST);
      }

      yield* fs.writeFileString(
        cachePath,
        yield* ModelManifest.encodeManifestCache({ fetchedAtMs: 0, manifest: REMOTE_MANIFEST }),
      );
      const later = yield* ModelManifest.make;
      assert.deepStrictEqual(yield* later.current, REMOTE_MANIFEST);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-newer-bundle-test",
          response: () => Response.json(REMOTE_MANIFEST),
        }),
      ),
    ),
  );

  it.effect(
    "refreshes the models alone in Awake's build when provider update checks are off",
    () => {
      const antigravity = ProviderDriverKind.make("antigravity");
      // Refuses every agent version, as an edit upstream could.
      const refusing = {
        ...REMOTE_MANIFEST,
        compatibility: [
          {
            driver: antigravity,
            t3CodeRange: ">=0.0.1",
            ranges: [{ range: ">=0.0.0", status: "broken" as const }],
          },
        ],
      };
      // A word from a later T3 Code must not take the models with it.
      const unread = {
        ...REMOTE_MANIFEST,
        compatibility: [
          ...refusing.compatibility,
          { driver: "codex", t3CodeRange: ">=0.0.1", ranges: [{ range: "<9.9.9", status: "new" }] },
        ],
      };
      let remote: unknown = unread;
      const rated = (manifest: ModelManifest.ModelManifestData) =>
        ModelManifest.providerCompatibility(manifest, antigravity, "1.5.20")?.status;
      return Effect.gen(function* () {
        yield* TestClock.setTime(Date.parse(REMOTE_UPDATED_AT));
        const settings = yield* ServerSettings.ServerSettingsService;
        const service = yield* ModelManifest.makeFor(true);
        const refreshed = yield* service.refresh;
        assert.deepStrictEqual(refreshed, REMOTE_MANIFEST);
        assert.strictEqual(rated(refreshed), rated(ModelManifest.BUNDLED_MODEL_MANIFEST));

        // The disk cache holds the models alone too, so a restart or a newer build judges by its own.
        const rebooted = yield* ModelManifest.makeFor(true);
        assert.deepStrictEqual(yield* rebooted.current, REMOTE_MANIFEST);

        // With the checks on the policies count, so one it can't read refuses the list, as upstream's.
        yield* settings.updateSettings({ enableProviderUpdateChecks: true });
        remote = { ...unread, currentModels: {} };
        assert.deepStrictEqual(yield* service.forceRefresh, REMOTE_MANIFEST);
        remote = refusing;
        assert.deepStrictEqual(yield* service.forceRefresh, refusing);
        assert.strictEqual(rated(yield* service.current), "broken");
      }).pipe(
        Effect.scoped,
        Effect.provide(
          layerService({
            prefix: "model-manifest-awake-test",
            response: () => Response.json(remote),
            settings: { enableProviderUpdateChecks: false },
          }),
        ),
      );
    },
  );

  it.effect("holds Awake's build to lists dated by now and within its limits", () => {
    const dated = (updatedAt: string) => ({ ...REMOTE_CLAUDE_MANIFEST, updatedAt });
    const { claudeAgent } = REMOTE_CLAUDE_MANIFEST.providers!;
    const [model] = claudeAgent!.models;
    // A text of any length that is a version too, in each kind of place the list has for one.
    const text = (length: number) => "2.0.0-".padEnd(length, "n");
    const holding = (held: string) => [
      { providers: { claudeAgent: { ...claudeAgent!, models: [{ ...model!, name: held }] } } },
      {
        providers: {
          claudeAgent: {
            ...claudeAgent!,
            models: [{ ...model!, adapter: { claudeCode: { minVersion: held } } }],
          },
        },
      },
      { providers: { codex: { profiles: { [held]: {} }, models: [] } } },
      { currentModels: { codex: [held] } },
    ];
    let body = "";
    let status = 200;
    let requests = 0;
    let chunksRead = 0;
    // In pieces, as a body arrives, to see that the rest of one past the limit is never read.
    const inPieces = () => {
      const bytes = new TextEncoder().encode(body);
      const piece = 64 * 1024;
      requests += 1;
      chunksRead = 0;
      return new Response(
        new ReadableStream<Uint8Array>(
          {
            pull: (controller) => {
              const start = chunksRead * piece;
              if (start >= bytes.byteLength) return controller.close();
              chunksRead += 1;
              controller.enqueue(bytes.slice(start, start + piece));
            },
          },
          { highWaterMark: 0 },
        ),
        { status },
      );
    };
    const logged: Array<unknown> = [];
    const layerLog = Logger.layer([Logger.make(({ message }) => void logged.push(message))]);
    const refused = (reason: string) => [
      "Refused the model manifest it fetched.",
      { errorTag: "ModelManifestRefused", reason },
    ];
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const reboot = (kept: ModelManifest.ModelManifestData) =>
        ModelManifest.encodeManifestCache({ fetchedAtMs: 0, manifest: kept }).pipe(
          Effect.flatMap((contents) =>
            fs.writeFileString(path.join(stateDir, "model-manifest.json"), contents),
          ),
          Effect.andThen(ModelManifest.makeFor(true)),
          Effect.flatMap((rebooted) => rebooted.current),
        );
      yield* TestClock.setTime(Date.parse("2099-01-01T00:00:00Z"));
      const service = yield* ModelManifest.makeFor(true);
      const fetched = (manifest: object, padding = "") => {
        body = JSON.stringify({ ...manifest, padding });
        return service.forceRefresh;
      };

      // One dated ahead would outrank the correct list after it, so it waits for its own date. Like
      // a failed fetch it is asked for again within minutes, and so is the list that corrects it.
      const ahead = dated("2099-01-01T02:00:00Z");
      const now = dated("2099-01-01T00:00:00Z");
      body = JSON.stringify(ahead);
      assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.deepStrictEqual(logged, [refused("dated ahead of the clock")]);
      body = JSON.stringify(now);
      yield* TestClock.adjust("4 minutes");
      assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.strictEqual(requests, 1);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* service.refresh, now);
      assert.strictEqual(requests, 2);
      assert.deepStrictEqual(yield* reboot(ahead), ModelManifest.BUNDLED_MODEL_MANIFEST);

      logged.length = 0;
      for (const place of holding(text(MAX_TEXT_LENGTH + 1))) {
        const tooLong = { ...now, ...place };
        assert.deepStrictEqual(yield* fetched(tooLong), now);
        assert.deepStrictEqual(yield* reboot(tooLong), ModelManifest.BUNDLED_MODEL_MANIFEST);
      }
      assert.deepStrictEqual(
        logged,
        holding("").map(() => refused("a text in it is too long")),
      );
      for (const place of holding(text(MAX_TEXT_LENGTH))) {
        assert.deepStrictEqual(yield* fetched({ ...now, ...place }), { ...now, ...place });
      }

      logged.length = 0;
      const held = yield* service.current;
      assert.deepStrictEqual(yield* fetched(now, "x".repeat(8 * MAX_MANIFEST_BYTES)), held);
      assert.isAtMost(chunksRead * 64 * 1024, 2 * MAX_MANIFEST_BYTES);
      const room = MAX_MANIFEST_BYTES - JSON.stringify({ ...now, padding: "" }).length;
      assert.deepStrictEqual(yield* fetched(now, "x".repeat(room + 1)), held);
      assert.deepStrictEqual(logged, [refused("too large"), refused("too large")]);
      // One that never came is the network's to explain, and every box offline would log it.
      status = 503;
      assert.deepStrictEqual(yield* fetched(now), held);
      assert.strictEqual(logged.length, 2);
      status = 200;
      assert.deepStrictEqual(yield* fetched(now, "x".repeat(room)), now);

      yield* TestClock.adjust("2 hours");
      assert.deepStrictEqual(yield* fetched(ahead), ahead);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-awake-limits-test",
          response: inPieces,
          settings: { enableProviderUpdateChecks: false },
        }).pipe(Layer.provideMerge(layerLog)),
      ),
    );
  });

  it.effect("does not fetch when provider update checks are disabled", () =>
    Effect.gen(function* () {
      let fetchCount = 0;
      const service = yield* ModelManifest.make.pipe(
        Effect.provide(
          layerHttpClient(() => {
            fetchCount += 1;
            return Response.json(REMOTE_MANIFEST);
          }),
        ),
      );
      assert.deepStrictEqual(yield* service.refresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.deepStrictEqual(yield* service.forceRefresh, ModelManifest.BUNDLED_MODEL_MANIFEST);
      assert.strictEqual(fetchCount, 0);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layerService({
          prefix: "model-manifest-optout-test",
          response: () => Response.json(REMOTE_MANIFEST),
          settings: { enableProviderUpdateChecks: false },
        }),
      ),
    ),
  );
});
