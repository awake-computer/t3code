import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { vi } from "vite-plus/test";

vi.mock(import("../config.ts"), async (original) => ({
  ...(await original()),
  awakeBuild: true,
}));

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { leaseStateRoot } from "./awakeLeaseDirectory.ts";
import * as SimlockDeviceHost from "./SimlockDeviceHost.ts";

const layer = Layer.mergeAll(
  ServerConfig.layerTest(process.cwd(), { prefix: "t3-simlock-awake-" }),
  Layer.succeed(SecretResolver.SecretResolver, {
    read: (references) => Effect.succeed(references.map(() => undefined)),
    invalidate: () => Effect.void,
    label: (provider) => Effect.succeed(provider),
  }),
).pipe(Layer.provideMerge(NodeServices.layer));

it.effect("keeps a lease's files in the box's private runtime directory, and removes them", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const server = yield* ServerConfig.ServerConfig;
    const runtimeDir = yield* fs.makeTempDirectoryScoped();
    const stateDirs = new Set<string>();
    const runner = ProcessRunner.ProcessRunner.of({
      run: (input) =>
        Effect.gen(function* () {
          const args = input.args.slice(1);
          const session = args[args.indexOf("--session") + 1]!;
          const file = yield* fs.readFileString(args[args.indexOf("--config") + 1]!);
          const { stateDir } = JSON.parse(file) as { stateDir: string };
          stateDirs.add(stateDir);
          expect((yield* fs.stat(stateDir)).mode & 0o777).toBe(0o700);
          if (args[0] === "open") {
            const records = path.join(stateDir, "remote-connections");
            yield* fs.makeDirectory(records, { recursive: true });
            yield* fs.writeFileString(
              path.join(records, `${session}.json`),
              JSON.stringify({ leaseId: "lease-1" }),
            );
          }
          return {
            stdout: "{}",
            stderr: "",
            code: ChildProcessSpawner.ExitCode(0),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          };
        }).pipe(Effect.orDie),
    });
    const http = HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json(
            request.url.endsWith("/v1/catalog")
              ? {
                  platforms: [
                    {
                      platform: "ios",
                      modelRuntimes: { "iPhone 17": ["27.3"] },
                      modelClasses: { "iPhone 17": "phone" },
                    },
                  ],
                }
              : {},
          ),
        ),
      ),
    );
    const config = {
      kind: "simlock",
      id: "awake-pool",
      label: "Device pool",
      gatewayUrl: "https://pool.test/",
      agentToken: "agent-token",
      maxLeases: 1,
      maxLeaseMinutes: 60,
    } as const;
    const host = yield* SimlockDeviceHost.make(
      config,
      Effect.succeed({ nodePath: "node", entryPath: "/tools/agent-device.mjs" }),
      Effect.succeed(config),
      Effect.void,
    ).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(ProcessRunner.ProcessRunner, runner),
      Effect.provideService(HostProcess.Environment, { XDG_RUNTIME_DIR: runtimeDir }),
    );
    const ready = yield* host.ensureReady(() => Effect.void);
    const [device] = (yield* ready.devices.list).devices;
    const leaseId = yield* ready.devices.boot(device!);
    const [leaseDir] = [...stateDirs];
    expect(leaseDir).toMatch(
      new RegExp(`^${path.join(runtimeDir, "awake-chat", "device", "simlock", "awake-pool")}/`),
    );
    expect((yield* ready.devices.agentEndpoint!(leaseId)).stateDir).toBe(leaseDir);
    expect(yield* fs.exists(path.join(server.stateDir, "device", "simlock"))).toBe(false);

    yield* ready.devices.shutdown({ id: leaseId, platform: "ios" });
    expect(stateDirs.size).toBe(1);
    expect(yield* fs.exists(leaseDir!)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("keeps to the server's own directory without a private runtime directory", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    expect(leaseStateRoot("/state", {}, path)).toBe("/state");
    expect(leaseStateRoot("/state", { XDG_RUNTIME_DIR: "run/user/1000" }, path)).toBe("/state");
    expect(leaseStateRoot("/state", { XDG_RUNTIME_DIR: "/run/user/1000" }, path)).toBe(
      "/run/user/1000/awake-chat",
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
