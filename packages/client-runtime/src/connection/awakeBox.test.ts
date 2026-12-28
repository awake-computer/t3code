import {
  type AssetResource,
  EnvironmentId,
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as TokenStore from "../authorization/tokenStore.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Persistence from "../platform/persistence.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import type * as RpcSession from "../rpc/session.ts";
import * as AwakeBox from "./awakeBox.ts";
import {
  type AwakeBoxFile,
  AwakeBoxFileError,
  AwakeBoxFiles,
  awakeBoxAttachment,
  keepAwakeBoxFile,
} from "./awakeBoxFiles.ts";
import {
  type AwakeBoxEnvironment,
  type AwakeBoxMemory,
  awakeBoxRegistrations,
} from "./awakeBoxSource.ts";
import * as AwakeConsole from "./awakeConsole.ts";
import { AwakeBoxConnectionRegistration, AwakeBoxConnectionTarget } from "./awakeBoxTarget.ts";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionDriver from "./driver.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  ConnectionBlockedError,
  type ConnectionTarget,
  type PreparedConnection,
  PrimaryConnectionTarget,
} from "./model.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as ConnectionResolver from "./resolver.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import * as Wakeups from "./wakeups.ts";

const CONSOLE = "https://app.awake.test";
const CHAT = "https://chat-quiet-fox.cell.awake-usercontent.test";
const BOX = "orgs/acme/boxes/ada";
const UP = {
  name: BOX,
  display_name: "Ada",
  main: true,
  status: { state: "STATE_RUNNING", ready_time: "1970-01-01T00:00:00Z" },
};
const encodeDescriptor = Schema.encodeSync(Schema.fromJsonString(ExecutionEnvironmentDescriptor));
const descriptor = {
  environmentId: EnvironmentId.make("environment-box"),
  label: "Ada's box",
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.1.17",
  orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
  capabilities: { repositoryIdentity: true },
} satisfies ExecutionEnvironmentDescriptor;

interface Sent {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | undefined;
}

type Answer = (sent: Sent) => Response;

/**
 * Awake's console and a box's gateway, as far as the app sees them, each route answering from
 * `routes` and every request kept. The defaults answer as a working console and gateway do.
 */
function world(routes: Partial<Record<string, Answer>> = {}) {
  const sent: Array<Sent> = [];
  let sessions = 0;
  const defaults: Record<string, Answer> = {
    [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ boxes: [UP] }),
    [`GET ${CONSOLE}/auth/session`]: () => Response.json({ csrf_token: "csrf-1" }),
    [`POST ${CONSOLE}/v1/chat-tokens`]: () =>
      Response.json({
        token: "chat-token",
        url: `${CHAT}/__awake/enter`,
        expires_at: "1970-01-01T00:05:00Z",
        box: BOX,
      }),
    [`POST ${CHAT}/__awake/native/session`]: () => {
      sessions += 1;
      return Response.json({ session: `native-${sessions}`, expires_at: "1970-01-01T08:00:00Z" });
    },
    [`GET ${CHAT}/.well-known/t3/environment`]: () =>
      new Response(encodeDescriptor(descriptor), {
        headers: { "content-type": "application/json" },
      }),
  };
  const httpClient = HttpClient.make((request) =>
    Effect.sync(() => {
      const entry: Sent = {
        method: request.method,
        url: request.url,
        headers: { ...request.headers },
        body:
          request.body._tag === "Uint8Array"
            ? new TextDecoder().decode(request.body.body)
            : undefined,
      };
      sent.push(entry);
      const answer =
        routes[`${request.method} ${request.url}`] ?? defaults[`${request.method} ${request.url}`];
      return HttpClientResponse.fromWeb(
        request,
        answer === undefined ? new Response(null, { status: 404 }) : answer(entry),
      );
    }),
  );
  return { sent, httpClient };
}

function layers(
  httpClient: HttpClient.HttpClient,
  options: { readonly token?: string | null; readonly ended?: Array<string> } = {},
) {
  const token = options.token === undefined ? "console-session" : options.token;
  const session = Layer.succeed(
    AwakeConsole.AwakeConsoleSession,
    AwakeConsole.AwakeConsoleSession.of({
      origin: CONSOLE,
      token: Effect.succeed(Option.fromNullishOr(token)),
      ended: (ended) => Effect.sync(() => options.ended?.push(ended)),
    }),
  );
  const shared = Layer.mergeAll(
    session,
    Layer.succeed(HttpClient.HttpClient, httpClient),
    Layer.succeed(
      ManagedRelay.ManagedRelayDpopSigner,
      ManagedRelay.ManagedRelayDpopSigner.of({
        thumbprint: Effect.succeed("device-thumbprint"),
        createProof: (input) =>
          Effect.succeed(`proof ${input.method} ${input.url} ${input.accessToken ?? "-"}`),
      }),
    ),
    Layer.succeed(
      ClientCapabilities.ClientPresentation,
      ClientCapabilities.ClientPresentation.of({
        metadata: { surface: "mobile", appVersion: "1.0.0", deviceType: "mobile", os: "ios" },
      }),
    ),
  );
  const console = AwakeConsole.layer.pipe(Layer.provide(shared));
  return AwakeBox.layer.pipe(Layer.provideMerge(console), Layer.provideMerge(shared));
}

const target = new AwakeBoxConnectionTarget({
  environmentId: descriptor.environmentId,
  label: "Ada's box",
  box: BOX,
});

describe("AwakeConsole", () => {
  it.effect(
    "asks a chat token as the console's pages do, with the session's proof and CSRF",
    () => {
      const { sent, httpClient } = world();
      return Effect.gen(function* () {
        const grant = yield* (yield* AwakeConsole.AwakeConsole).chatToken(BOX);
        expect(grant).toEqual({
          token: "chat-token",
          url: `${CHAT}/__awake/enter`,
          expiresAtEpochMs: 5 * 60_000,
          box: BOX,
        });
        expect(sent.map((s) => `${s.method} ${s.url}`)).toEqual([
          `GET ${CONSOLE}/auth/session`,
          `POST ${CONSOLE}/v1/chat-tokens`,
        ]);
        const [session, post] = sent;
        expect(session?.headers).toMatchObject({
          authorization: "DPoP console-session",
          dpop: `proof GET ${CONSOLE}/auth/session console-session`,
          origin: CONSOLE,
          "sec-fetch-site": "same-origin",
        });
        expect(post?.headers).toMatchObject({
          authorization: "DPoP console-session",
          dpop: `proof POST ${CONSOLE}/v1/chat-tokens console-session`,
          origin: CONSOLE,
          "sec-fetch-site": "same-origin",
          "x-csrf-token": "csrf-1",
          "content-type": "application/json",
        });
        expect(post?.body).toBe(`{"box":"${BOX}"}`);
      }).pipe(Effect.provide(layers(httpClient)));
    },
  );

  it.effect("asks the CSRF token again once when the console says it changed", () => {
    let posts = 0;
    let csrf = 0;
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/auth/session`]: () => {
        csrf += 1;
        return Response.json({ csrf_token: `csrf-${csrf}` });
      },
      [`POST ${CONSOLE}/v1/chat-tokens`]: (request) => {
        posts += 1;
        return request.headers["x-csrf-token"] === "csrf-2"
          ? Response.json({
              token: "t",
              url: `${CHAT}/`,
              expires_at: "1970-01-01T00:05:00Z",
              box: BOX,
            })
          : Response.json({ code: "permission_denied", reason: "csrf_rejected" }, { status: 403 });
      },
    });
    return Effect.gen(function* () {
      yield* (yield* AwakeConsole.AwakeConsole).chatToken(BOX);
      expect(posts).toBe(2);
      expect(sent.filter((s) => s.url.endsWith("/auth/session"))).toHaveLength(2);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("ends the session the console refuses, and asks nothing while signed out", () => {
    const ended: Array<string> = [];
    const refusing = world({
      [`GET ${CONSOLE}/auth/session`]: () =>
        Response.json({ code: "unauthenticated" }, { status: 401 }),
    });
    const signedOut = world();
    return Effect.gen(function* () {
      const refused = yield* AwakeConsole.AwakeConsole.use((c) => c.chatToken(BOX)).pipe(
        Effect.flip,
        Effect.provide(layers(refusing.httpClient, { ended })),
      );
      expect(refused).toMatchObject({
        _tag: "ConnectionBlockedError",
        reason: "authentication",
        failureCause: "session_expired",
        httpStatus: 401,
      });
      expect(ended).toEqual(["console-session"]);

      const none = yield* AwakeConsole.AwakeConsole.use((c) => c.chatToken(BOX)).pipe(
        Effect.flip,
        Effect.provide(layers(signedOut.httpClient, { token: null })),
      );
      expect(none).toMatchObject({ reason: "authentication", failureCause: "missing_credential" });
      expect(signedOut.sent).toEqual([]);
    });
  });

  it.effect("retries a console that is unavailable, and not one that decided", () => {
    const busy = world({
      [`POST ${CONSOLE}/v1/chat-tokens`]: () =>
        Response.json({ code: "unavailable" }, { status: 503 }),
    });
    const denied = world({
      [`POST ${CONSOLE}/v1/chat-tokens`]: () =>
        Response.json({ code: "permission_denied", reason: "BOX_HELD" }, { status: 403 }),
    });
    return Effect.gen(function* () {
      const chat = (client: HttpClient.HttpClient) =>
        AwakeConsole.AwakeConsole.use((c) => c.chatToken(BOX)).pipe(
          Effect.flip,
          Effect.provide(layers(client)),
        );
      expect(yield* chat(busy.httpClient)).toMatchObject({
        _tag: "ConnectionTransientError",
        httpStatus: 503,
      });
      const decided = yield* chat(denied.httpClient);
      expect(decided).toMatchObject({ _tag: "ConnectionBlockedError", reason: "permission" });
      expect(decided.detail).toContain("BOX_HELD");
    });
  });
});

describe("AwakeBoxSessions", () => {
  it.effect("opens the gateway's door and signs the socket and every request for the box", () => {
    const { sent, httpClient } = world();
    return Effect.gen(function* () {
      const prepared = yield* (yield* AwakeBox.AwakeBoxSessions).prepare(target);
      const door = sent.find((s) => s.url === `${CHAT}/__awake/native/session`);
      // The door takes the token in its body and a proof of the key over nothing; no browser headers.
      expect(door?.headers).toMatchObject({
        dpop: `proof POST ${CHAT}/__awake/native/session -`,
        "content-type": "application/json",
      });
      for (const header of ["authorization", "origin", "sec-fetch-site", "cookie"]) {
        expect(door?.headers).not.toHaveProperty(header);
      }
      expect(door?.body).toBe('{"token":"chat-token"}');
      expect(
        sent.find((s) => s.url.endsWith("/.well-known/t3/environment"))?.headers,
      ).toMatchObject({
        authorization: "DPoP native-1",
        dpop: `proof GET ${CHAT}/.well-known/t3/environment native-1`,
      });

      expect(prepared.httpBaseUrl).toBe(CHAT);
      expect(prepared.environmentId).toBe(descriptor.environmentId);
      const socket = new URL(prepared.socketUrl);
      expect(`${socket.protocol}//${socket.host}${socket.pathname}`).toBe(
        "wss://chat-quiet-fox.cell.awake-usercontent.test/ws",
      );
      expect(socket.searchParams.get("connectionMethod")).toBe("direct");
      // The handshake is an HTTP GET: its proof names https, never wss, and no query.
      expect(prepared.socketHeaders).toEqual({
        authorization: "DPoP native-1",
        dpop: `proof GET ${CHAT}/ws native-1`,
      });
      expect(prepared.socketUrl).not.toContain("native-1");
      expect(prepared.httpAuthorization).toEqual({
        _tag: "Dpop",
        accessToken: "native-1",
        expiresAtEpochMs: 8 * 3_600_000,
        directConnection: { connectionId: `awake-box:${BOX}`, httpBaseUrl: CHAT, awakeBox: BOX },
      });
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("signs one request to the box, and none to any other origin", () => {
    const { httpClient } = world();
    return Effect.gen(function* () {
      const sessions = yield* AwakeBox.AwakeBoxSessions;
      // The proof names the path alone: the gateway checks no query.
      expect(
        yield* sessions.sign(BOX, {
          method: "POST",
          url: `${CHAT}/api/attachments/upload/token?at=1`,
        }),
      ).toEqual({
        authorization: "DPoP native-1",
        dpop: `proof POST ${CHAT}/api/attachments/upload/token native-1`,
      });
      for (const url of ["https://elsewhere.test/api/assets/t/a.png", "/api/assets/t/a.png"]) {
        const refused = yield* Effect.flip(sessions.sign(BOX, { method: "GET", url }));
        expect(refused._tag).toBe("ConnectionBlockedError");
      }
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("keeps a session while it lasts, and enters again near its end or once refused", () => {
    const { sent, httpClient } = world();
    const doors = () => sent.filter((s) => s.url.endsWith("/__awake/native/session")).length;
    return Effect.gen(function* () {
      const sessions = yield* AwakeBox.AwakeBoxSessions;
      yield* sessions.prepare(target);
      expect((yield* sessions.authorize(BOX)).accessToken).toBe("native-1");
      expect(doors()).toBe(1);

      // A socket opens on a session with ten minutes left, so it isn't closed soon after.
      yield* TestClock.adjust("475 minutes");
      expect((yield* sessions.authorize(BOX)).accessToken).toBe("native-1");
      const reopened = yield* sessions.prepare(target);
      expect(reopened.socketHeaders?.authorization).toBe("DPoP native-2");
      expect(doors()).toBe(2);

      const renewed = yield* sessions.authorize(BOX, "native-2");
      expect(renewed.accessToken).toBe("native-3");

      yield* sessions.forget;
      yield* sessions.authorize(BOX);
      expect(doors()).toBe(4);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("refuses an entry that isn't https and words the gateway's refusals", () => {
    const plain = world({
      [`POST ${CONSOLE}/v1/chat-tokens`]: () =>
        Response.json({
          token: "t",
          url: "http://chat-quiet-fox.cell.awake-usercontent.test/",
          expires_at: "1970-01-01T00:05:00Z",
          box: BOX,
        }),
    });
    const refusing = (status: number, code: string) =>
      world({
        [`POST ${CHAT}/__awake/native/session`]: () =>
          Response.json({ code, message: "words" }, { status }),
      });
    const open = (client: HttpClient.HttpClient) =>
      AwakeBox.AwakeBoxSessions.use((s) => s.prepare(target)).pipe(
        Effect.flip,
        Effect.provide(layers(client)),
      );
    return Effect.gen(function* () {
      expect(yield* open(plain.httpClient)).toMatchObject({ reason: "configuration" });
      expect(plain.sent.some((s) => s.url.startsWith("http://"))).toBe(false);

      expect(yield* open(refusing(503, "stream.box_asleep").httpClient)).toMatchObject({
        _tag: "ConnectionTransientError",
        reason: "remote-unavailable",
      });
      expect(yield* open(refusing(401, "stream.bad_proof").httpClient)).toMatchObject({
        _tag: "ConnectionBlockedError",
        failureCause: "dpop_proof_rejected",
      });
      const denied = yield* open(refusing(403, "stream.forbidden").httpClient);
      expect(denied).toMatchObject({ _tag: "ConnectionBlockedError", reason: "permission" });
      expect(denied.detail).toContain("stream.forbidden");
    });
  });

  it.effect("enters again after the box failed to describe itself", () => {
    let reads = 0;
    const { sent, httpClient } = world({
      [`GET ${CHAT}/.well-known/t3/environment`]: () => {
        reads += 1;
        return reads === 1
          ? Response.json({ code: "stream.expired", message: "words" }, { status: 401 })
          : new Response(encodeDescriptor(descriptor), {
              headers: { "content-type": "application/json" },
            });
      },
    });
    return Effect.gen(function* () {
      const sessions = yield* AwakeBox.AwakeBoxSessions;
      yield* Effect.flip(sessions.prepare(target));
      const prepared = yield* sessions.prepare(target);
      expect(prepared.socketHeaders?.authorization).toBe("DPoP native-2");
      expect(sent.filter((s) => s.url.endsWith("/__awake/native/session"))).toHaveLength(2);
    }).pipe(Effect.provide(layers(httpClient)));
  });
});

/** A service the code under test reaches for but, on these paths, never calls. */
const unused = <I, S>(tag: Context.Service<I, S>) => Layer.succeed(tag, {} as S);

describe("T3 Code's connection layer with an Awake box", () => {
  const unrelated = Layer.mergeAll(
    unused(ClientCapabilities.PrimaryEnvironmentAuth),
    unused(ClientCapabilities.SshEnvironmentGateway),
    unused(ClientCapabilities.CloudSession),
    unused(ClientCapabilities.RelayDeviceIdentity),
    unused(ManagedRelay.ManagedRelayClient),
    unused(TokenStore.RemoteDpopAccessTokenStore),
    unused(ConnectionCredentialStore.ConnectionCredentialStore),
    unused(ConnectionProfileStore.ConnectionProfileStore),
  );
  const authorization = (httpClient: HttpClient.HttpClient) =>
    RemoteEnvironmentAuthorization.layerWithOptions().pipe(
      Layer.provideMerge(layers(httpClient)),
      Layer.provideMerge(unrelated),
    );
  const entry = { target, profile: Option.none(), enabled: true } as const;

  it.effect("prepares the box's connection through Awake's sessions", () => {
    const { httpClient } = world();
    return Effect.gen(function* () {
      const prepared = yield* (yield* ConnectionResolver.ConnectionResolver).prepare(entry);
      expect(prepared.target).toBe(target);
      expect(prepared.descriptor?.environmentId).toBe(descriptor.environmentId);
      expect(new URL(prepared.socketUrl).searchParams.get("orchestrationProtocol")).toBe(
        String(ORCHESTRATION_PROTOCOL_VERSION),
      );
      expect(prepared.socketHeaders?.authorization).toBe("DPoP native-1");
    }).pipe(
      Effect.provide(ConnectionResolver.layer.pipe(Layer.provideMerge(authorization(httpClient)))),
    );
  });

  it.effect("renews the box's session at Awake's gateway, never with the host", () => {
    const { sent, httpClient } = world();
    return Effect.gen(function* () {
      const remote = yield* RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization;
      const connection = { connectionId: `awake-box:${BOX}`, httpBaseUrl: CHAT, awakeBox: BOX };
      expect((yield* remote.authorizeDirectDpopHttp(connection)).accessToken).toBe("native-1");
      const renewed = yield* remote.authorizeDirectDpopHttp(connection, "native-1");
      expect(renewed).toMatchObject({ accessToken: "native-2", directConnection: connection });
      expect(sent.some((s) => s.url.endsWith("/oauth/token"))).toBe(false);
    }).pipe(Effect.provide(authorization(httpClient)));
  });

  it.effect("refuses an Awake box in a build without Awake's sessions", () => {
    const { httpClient } = world();
    return Effect.gen(function* () {
      const refused = yield* (yield* ConnectionResolver.ConnectionResolver)
        .prepare(entry)
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ConnectionBlockedError", reason: "unsupported" });
    }).pipe(
      Effect.provide(
        ConnectionResolver.layer.pipe(
          Layer.provideMerge(
            RemoteEnvironmentAuthorization.layerWithOptions().pipe(
              Layer.provideMerge(
                Layer.mergeAll(
                  Layer.succeed(HttpClient.HttpClient, httpClient),
                  unused(ManagedRelay.ManagedRelayDpopSigner),
                  unused(ClientCapabilities.ClientPresentation),
                  unrelated,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  });
});

describe("the member's boxes as T3 Code's environments", () => {
  const SECOND = "orgs/acme/boxes/ada-2";
  const CHAT2 = "https://chat-calm-owl.cell.awake-usercontent.test";
  const box = (name: string, state: string, display_name?: string) => ({
    name,
    ...(display_name === undefined ? {} : { display_name }),
    status: { state },
  });

  it.effect("reads the boxes, or the main box alone without more boxes", () => {
    const many = world({
      [`GET ${CONSOLE}/v1/boxes`]: () =>
        Response.json({
          boxes: [
            { ...box(BOX, "STATE_IDLE", "Ada"), main: true },
            box(SECOND, "STATE_HIBERNATED"),
          ],
          options: {},
        }),
    });
    const one = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ code: "unimplemented" }, { status: 501 }),
      [`GET ${CONSOLE}/v1/box`]: () => Response.json({ box: box(BOX, "STATE_RUNNING", "Ada") }),
    });
    const none = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ code: "unimplemented" }, { status: 501 }),
      [`GET ${CONSOLE}/v1/box`]: () =>
        Response.json({ code: "not_found", reason: "BOX_NOT_FOUND" }, { status: 404 }),
    });
    const boxes = (client: HttpClient.HttpClient) =>
      AwakeConsole.AwakeConsole.use((c) => c.boxes).pipe(Effect.provide(layers(client)));
    return Effect.gen(function* () {
      expect(yield* boxes(many.httpClient)).toMatchObject([
        { name: BOX, displayName: "Ada", main: true, phase: "awake" },
        { name: SECOND, displayName: "ada-2", main: false, phase: "asleep" },
      ]);
      // GET /v1/box answers the main box, whose list alone would say so.
      expect(yield* boxes(one.httpClient)).toMatchObject([
        { name: BOX, displayName: "Ada", main: true, phase: "awake" },
      ]);
      expect(yield* boxes(none.httpClient)).toEqual([]);
      // A GET carries the session and its proof, and no CSRF token.
      expect(many.sent[0]?.headers).toMatchObject({
        authorization: "DPoP console-session",
        dpop: `proof GET ${CONSOLE}/v1/boxes console-session`,
      });
      expect(many.sent[0]?.headers).not.toHaveProperty("x-csrf-token");
    });
  });

  /** The device's memory of the boxes it met, kept in the test. */
  const memory = (met: ReadonlyArray<AwakeBoxEnvironment> = []) => {
    const saves: Array<ReadonlyArray<AwakeBoxEnvironment>> = [];
    return {
      saves,
      load: Effect.succeed(met),
      save: (boxes: ReadonlyArray<AwakeBoxEnvironment>) =>
        Effect.sync(() => void saves.push(boxes)),
    };
  };
  const listings = (
    count: number,
    refreshes: Stream.Stream<void>,
    met: AwakeBoxMemory = memory(),
  ) =>
    awakeBoxRegistrations(refreshes, met, () => {}).pipe(
      Stream.map((listing) =>
        listing.map((r) => [r.target.environmentId, r.target.label, r.target.box, r.up]),
      ),
      Stream.take(count),
      Stream.runCollect,
    );
  const tokensAsked = (sent: ReadonlyArray<Sent>, name: string) =>
    sent.filter((s) => s.url.endsWith("/v1/chat-tokens") && s.body?.includes(`"${name}"`)).length;

  it.effect("lists a box once met, keeps it listed at rest, and wakes none", () => {
    let main = "STATE_RUNNING";
    let spare = "STATE_SUSPENDED";
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () =>
        Response.json({ boxes: [box(BOX, main, "Ada"), box(SECOND, spare, "Spare")] }),
      [`POST ${CONSOLE}/v1/chat-tokens`]: (request) => {
        const second = request.body?.includes(SECOND) === true;
        return Response.json({
          token: second ? "chat-token-2" : "chat-token",
          url: `${second ? CHAT2 : CHAT}/`,
          expires_at: "1970-01-01T00:05:00Z",
          box: second ? SECOND : BOX,
        });
      },
      [`POST ${CHAT2}/__awake/native/session`]: () =>
        Response.json({ session: "native-spare", expires_at: "1970-01-01T08:00:00Z" }),
      [`GET ${CHAT2}/.well-known/t3/environment`]: () =>
        new Response(
          encodeDescriptor({
            ...descriptor,
            environmentId: EnvironmentId.make("environment-spare"),
          }),
          { headers: { "content-type": "application/json" } },
        ),
    });
    const kept = memory();
    const ada = ["environment-box", "Ada", BOX];
    const other = ["environment-spare", "Spare", SECOND];
    return Effect.gen(function* () {
      const refreshes = yield* Queue.unbounded<void>();
      const seen = yield* Effect.forkChild(listings(3, Stream.fromQueue(refreshes), kept));
      yield* Queue.offer(refreshes, undefined);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      spare = "STATE_RUNNING";
      yield* Queue.offer(refreshes, undefined);
      yield* TestClock.adjust("1 second");
      main = "STATE_HIBERNATED";
      yield* Queue.offer(refreshes, undefined);
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(seen)).toEqual([
        [[...ada, true]],
        [
          [...ada, true],
          [...other, true],
        ],
        [
          [...ada, false],
          [...other, true],
        ],
      ]);
      // Each box was asked for its environment once, the spare only once it was up.
      expect(tokensAsked(sent, BOX)).toBe(1);
      expect(tokensAsked(sent, SECOND)).toBe(1);
      expect(kept.saves.map((boxes) => boxes.map((met) => met.box))).toEqual([
        [BOX],
        [BOX, SECOND],
      ]);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("lists a box it met before this launch, though it sleeps", () => {
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () =>
        Response.json({ boxes: [box(BOX, "STATE_HIBERNATED", "Ada")] }),
    });
    const met = memory([{ box: BOX, label: "Ada", environmentId: descriptor.environmentId }]);
    return Effect.gen(function* () {
      expect(yield* listings(2, Stream.make(undefined), met)).toEqual([
        // At once, before Awake answers, so its threads show; then as Awake says it is.
        [["environment-box", "Ada", BOX, true]],
        [["environment-box", "Ada", BOX, false]],
      ]);
      expect(sent.map((s) => s.url)).toEqual([`${CONSOLE}/v1/boxes`]);
      expect(met.saves).toEqual([]);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  const once = Stream.concat(Stream.make(undefined), Stream.never);

  it.effect(
    "says why a box that is up didn't open, and doesn't keep asking after a refusal",
    () => {
      let door = { status: 503, body: { code: "chat_unavailable" } };
      const { sent, httpClient } = world({
        [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ boxes: [box(BOX, "STATE_RUNNING")] }),
        [`POST ${CHAT}/__awake/native/session`]: () =>
          Response.json(door.body, { status: door.status }),
      });
      const told: Array<string | null> = [];
      // A second at a time, as each question starts the wait for the next.
      const seconds = (count: number) =>
        Effect.repeat(TestClock.adjust("1 second"), { times: count - 1 });
      return Effect.gen(function* () {
        yield* Effect.forkChild(
          Stream.runDrain(
            awakeBoxRegistrations(once, memory(), (name, error) => {
              expect(name).toBe(BOX);
              told.push(error?.message ?? null);
            }),
          ),
        );
        // Its chat may still be starting, so it's asked again within seconds.
        yield* seconds(20);
        expect(told.length).toBeGreaterThan(5);
        expect(new Set(told)).toEqual(new Set(["The box isn't ready yet (chat_unavailable)."]));
        door = { status: 403, body: { code: "chat_disabled" } };
        const before = told.length;
        yield* seconds(60);
        const refusals = told.slice(before);
        expect(new Set(refusals)).toEqual(
          new Set(["Awake refused to open the box (chat_disabled)."]),
        );
        expect(refusals.length).toBeLessThanOrEqual(2);
        expect(tokensAsked(sent, BOX)).toBe(told.length);
      }).pipe(Effect.provide(layers(httpClient)));
    },
  );

  it.effect("asks again within seconds while a box wakes, and then stops", () => {
    let asked = 0;
    const { httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => {
        asked += 1;
        return Response.json({
          boxes: [box(BOX, asked < 4 ? "STATE_WAKING" : "STATE_HIBERNATED")],
        });
      },
    });
    return Effect.gen(function* () {
      yield* Effect.forkChild(Stream.runDrain(awakeBoxRegistrations(once, memory(), () => {})));
      yield* TestClock.adjust("1 second");
      expect(asked).toBe(1);
      yield* TestClock.adjust("9 seconds");
      expect(asked).toBe(4);
      yield* TestClock.adjust("5 minutes");
      expect(asked).toBe(4);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("lists nothing once signed out, and forgets the boxes it met", () => {
    const { httpClient } = world();
    const met = memory([{ box: BOX, label: "Ada", environmentId: descriptor.environmentId }]);
    return Effect.gen(function* () {
      expect(yield* listings(2, Stream.make(undefined), met)).toEqual([
        [["environment-box", "Ada", BOX, true]],
        [],
      ]);
      expect(met.saves).toEqual([[]]);
    }).pipe(Effect.provide(layers(httpClient, { token: null })));
  });

  it.effect("keeps the last list while Awake gives no answer", () => {
    const { httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ code: "unavailable" }, { status: 503 }),
    });
    const met = memory([{ box: BOX, label: "Ada", environmentId: descriptor.environmentId }]);
    return Effect.gen(function* () {
      const all = yield* awakeBoxRegistrations(Stream.make(undefined), met, () => {}).pipe(
        Stream.runCollect,
      );
      expect(all).toHaveLength(1);
      expect(met.saves).toEqual([]);
      const { observed } = yield* AwakeConsole.AwakeConsole;
      expect(yield* SubscriptionRef.get(observed)).toEqual({ boxes: null, answer: "unanswered" });
    }).pipe(Effect.provide(layers(httpClient)));
  });
});

describe("a box at rest", () => {
  const asleep = { ...UP, status: { ...UP.status, state: "STATE_HIBERNATED" } };

  it.effect("is never woken by a connection, nor by a request on a session from before", () => {
    let main: object = UP;
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ boxes: [main] }),
    });
    const elsewhere = () => sent.filter((s) => s.url !== `${CONSOLE}/v1/boxes`).length;
    return Effect.gen(function* () {
      const sessions = yield* AwakeBox.AwakeBoxSessions;
      yield* sessions.prepare(target);
      const before = elsewhere();
      // Its socket drops as it goes to sleep, and T3 Code connects again.
      main = asleep;
      const refused = yield* Effect.flip(sessions.prepare(target));
      expect(refused).toMatchObject({ _tag: "ConnectionBlockedError", reason: "permission" });
      expect(refused.message).toContain("Ada isn't awake.");
      const url = `${CHAT}/api/assets/t/a.png`;
      expect(yield* Effect.flip(sessions.sign(BOX, { method: "GET", url }))).toEqual(refused);
      expect(yield* Effect.flip(sessions.authorize(BOX))).toEqual(refused);
      yield* sessions.forget;
      yield* Effect.flip(sessions.prepare(target));
      yield* Effect.flip(sessions.describe(BOX));
      // The console was asked for the box list, and nothing that could wake the box.
      expect(elsewhere()).toBe(before);

      main = UP;
      yield* sessions.prepare(target);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("wakes on its owner's tap, and shows as waking before its cell answers", () => {
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => Response.json({ boxes: [asleep] }),
      [`POST ${CONSOLE}/v1/chat-tokens`]: () =>
        Response.json({ waking: { name: "orgs/acme/operations/op_1" } }, { status: 202 }),
    });
    return Effect.gen(function* () {
      const awake = yield* AwakeConsole.AwakeConsole;
      yield* awake.wake(BOX);
      expect(sent.find((s) => s.method === "POST")?.body).toBe(`{"box":"${BOX}"}`);
      const observed = () => SubscriptionRef.get(awake.observed);
      expect((yield* observed()).boxes).toMatchObject([{ phase: "waking", up: false }]);
      // Awake took the wake, so a list that never says so stops being overruled.
      yield* TestClock.adjust("31 seconds");
      yield* awake.boxes;
      expect((yield* observed()).boxes).toMatchObject([{ phase: "asleep", canWake: true }]);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("says why Awake didn't do what its owner asked", () => {
    const refusing = (status: number, body: object) =>
      world({
        [`POST ${CONSOLE}/v1/chat-tokens`]: () => Response.json(body, { status }),
        [`POST ${CONSOLE}/v1/box:restart`]: () => Response.json(body, { status }),
      }).httpClient;
    const refusal = (client: HttpClient.HttpClient, action: "wake" | "restart" = "wake") =>
      AwakeConsole.AwakeConsole.use((awake) => awake[action](BOX)).pipe(
        Effect.flip,
        Effect.map((error) => error.refusal),
        Effect.provide(layers(client)),
      );
    const refused = (reason: string, holds?: ReadonlyArray<string>) => ({
      code: "failed_precondition",
      reason,
      holds,
    });
    return Effect.gen(function* () {
      expect(yield* refusal(refusing(409, refused("BOX_HELD", ["KIND_LEGAL_HOLD"])))).toBe("held");
      expect(yield* refusal(refusing(409, refused("BOX_HELD", ["KIND_BILLING"])))).toBe(
        "license-ended",
      );
      expect(yield* refusal(refusing(409, refused("BOX_NOT_RUNNING")), "restart")).toBe(
        "not-running",
      );
      expect(yield* refusal(refusing(403, refused("POLICY_DENIED")))).toBe("policy");
      expect(yield* refusal(refusing(409, refused("CHAT_UNSUPPORTED")))).toBe("unsupported");
      expect(yield* refusal(refusing(429, refused("RATE_LIMITED")))).toBe("busy");
      expect(yield* refusal(refusing(503, { code: "unavailable" }))).toBe("unreachable");
      expect(yield* refusal(refusing(404, refused("BOX_NOT_FOUND")))).toBe("other");
      expect(yield* refusal(refusing(401, { code: "unauthenticated" }))).toBe("signed-out");
    });
  });

  it.effect("offers the actions policy allows, by the main box or a further one's name", () => {
    const options = {
      options: {
        suspend: true,
        keep_awake: [
          { duration: "3600s", allowed: true },
          { duration: "14400s", allowed: true },
          { duration: "28800s" },
        ],
      },
    };
    const further = "orgs/acme/boxes/ada-2";
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/box/options`]: () => Response.json(options),
      [`GET ${CONSOLE}/v1/box/options?box=${encodeURIComponent(further)}`]: () =>
        Response.json({ code: "not_found" }, { status: 404 }),
      [`POST ${CONSOLE}/v1/box:keep-awake`]: () => Response.json({ box: UP }),
    });
    return Effect.gen(function* () {
      const awake = yield* AwakeConsole.AwakeConsole;
      const [main] = yield* awake.boxes;
      expect(yield* awake.options(main!)).toEqual(
        Option.some({ suspend: true, restart: false, keepAwakeMinutes: [60, 240] }),
      );
      expect(yield* awake.options({ ...main!, name: further, main: false })).toEqual(Option.none());
      yield* awake.keepAwake(BOX, 240);
      expect(sent.find((s) => s.url.endsWith("keep-awake"))?.body).toBe(
        `{"box":"${BOX}","minutes":240}`,
      );
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("has its waiting connection tried again once it's up, and only then", () => {
    let attempts = 0;
    const registry = EnvironmentRegistry.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(
            ConnectionDriver.ConnectionDriver,
            ConnectionDriver.ConnectionDriver.of({
              connect: () => {
                attempts += 1;
                return Effect.fail(
                  new ConnectionBlockedError({ reason: "permission", detail: "Ada isn't awake." }),
                );
              },
              preflight: () => Effect.succeed("unchecked"),
              checkHost: () => Effect.succeed("unchecked"),
            }),
          ),
          Connectivity.layer({ status: Effect.succeed("online"), changes: Stream.never }),
          Wakeups.layer({ changes: Stream.never }),
          Layer.succeed(Persistence.ConnectionTargetStore, {
            list: Effect.succeed([]),
            listDisabled: Effect.succeed([]),
            listRemoved: Effect.succeed([]),
            listPinned: Effect.succeed([]),
            listLastConnectedRoutes: Effect.succeed(new Map()),
          }),
          unused(Persistence.ConnectionRegistrationStore),
          unused(Persistence.EnvironmentCacheStore),
          unused(ConnectionProfileStore.ConnectionProfileStore),
          unused(ConnectionCredentialStore.ConnectionCredentialStore),
          unused(ClientCapabilities.SshEnvironmentGateway),
        ),
      ),
    );
    return Effect.gen(function* () {
      const { reconcilePlatform, entries } = yield* EnvironmentRegistry.EnvironmentRegistry;
      const list = (up: boolean) =>
        Effect.andThen(
          reconcilePlatform([new AwakeBoxConnectionRegistration({ target, up })]),
          TestClock.adjust("1 second"),
        );
      yield* list(true);
      expect(attempts).toBe(1);
      yield* list(false);
      yield* TestClock.adjust("1 hour");
      expect(attempts).toBe(1);
      // Switched on all the while, so its cached threads stay on screen.
      expect((yield* SubscriptionRef.get(entries)).get(target.environmentId)?.enabled).toBe(true);
      yield* list(true);
      expect(attempts).toBe(2);
    }).pipe(Effect.provide(registry));
  });
});

const threadId = ThreadId.make("thread-1");
const asset = { relativeUrl: "/api/assets/signed/photo%20one.png", expiresAt: 1 };

const keep = Effect.fn("test.keep")(function* (
  resource: AssetResource,
  answer: Parameters<typeof keepAwakeBoxFile>[1] = asset,
  options: { readonly target?: ConnectionTarget; readonly fail?: boolean } = {},
) {
  const kept: Array<AwakeBoxFile & { readonly headers: unknown }> = [];
  const environment = options.target ?? target;
  const supervisor = EnvironmentSupervisor.EnvironmentSupervisor.of({
    target: environment,
    state: yield* SubscriptionRef.make(AVAILABLE_CONNECTION_STATE),
    session: yield* SubscriptionRef.make<Option.Option<RpcSession.RpcSession>>(Option.none()),
    prepared: yield* SubscriptionRef.make<Option.Option<PreparedConnection>>(
      Option.some({
        environmentId: environment.environmentId,
        label: "Ada's box",
        httpBaseUrl: CHAT,
        socketUrl: `${CHAT}/ws`,
        httpAuthorization: null,
        target: environment,
      }),
    ),
    connect: Effect.void,
    disconnect: Effect.void,
    retryNow: Effect.void,
  } satisfies EnvironmentSupervisor.EnvironmentSupervisor["Service"]);
  const result = yield* keepAwakeBoxFile(resource, answer).pipe(
    Effect.provideService(EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    Effect.provideService(
      AwakeBoxFiles,
      AwakeBoxFiles.of({
        keep: (file, headers) =>
          Effect.gen(function* () {
            if (options.fail)
              return yield* new AwakeBoxFileError({ cause: "response has status 403" });
            kept.push({ ...file, headers: yield* headers });
            return "file:///cache/awake-box-files/1/photo_one.png";
          }),
        adopt: () => Effect.void,
      }),
    ),
    Effect.provide(layers(world().httpClient)),
    Effect.exit,
  );
  return { result, kept };
});

describe("keepAwakeBoxFile", () => {
  it.effect("loads a box's file with a proof of its own and answers with the phone's copy", () =>
    Effect.gen(function* () {
      const { result, kept } = yield* keep({
        _tag: "attachment",
        attachmentId: "photo-1",
        fileName: "photo one.png",
        mimeType: "image/png",
      });
      expect(result).toMatchObject({
        _tag: "Success",
        value: { relativeUrl: "file:///cache/awake-box-files/1/photo_one.png", expiresAt: 1 },
      });
      const url = `${CHAT}/api/assets/signed/photo%20one.png`;
      expect(kept).toEqual([
        {
          ...awakeBoxAttachment(BOX, "photo-1"),
          name: "photo one.png",
          mimeType: "image/png",
          url,
          headers: { authorization: "DPoP native-1", dpop: `proof GET ${url} native-1` },
        },
      ]);
    }),
  );

  it.effect("knows an attachment by its ID, and any other file by its revision", () =>
    Effect.gen(function* () {
      // The check before a send asks by the ID alone.
      const bare = yield* keep({ _tag: "attachment", attachmentId: "photo-1" });
      const shown = yield* keep({
        _tag: "attachment",
        attachmentId: "photo-1",
        fileName: "photo one.png",
        disposition: "inline",
      });
      expect(bare.kept[0]?.key).toBe(shown.kept[0]?.key);
      expect(bare.kept[0]?.revision).toBe(shown.kept[0]?.revision);

      const file = { _tag: "media-file", threadId, path: "/home/ada/a.png" } as const;
      const dated = yield* keep(file, { ...asset, fileRevision: "7" });
      expect(dated.kept[0]?.revision).toBe("7");
      const undated = yield* keep(file);
      expect(undated.kept[0]?.revision).toBeUndefined();
    }),
  );

  it.effect("leaves a page at its address, and a page sent as a download as a file", () =>
    Effect.gen(function* () {
      const page = { relativeUrl: "/api/assets/signed/report.html", expiresAt: 1 };
      const path = "/home/ada/report.html";
      const shown = yield* keep({ _tag: "workspace-file", threadId, path }, page);
      expect(shown.result).toMatchObject({ value: page });
      const render = yield* keep(
        { _tag: "attachment", attachmentId: "render-1", mimeType: "text/html" },
        asset,
      );
      expect(render.result).toMatchObject({ value: asset });
      expect([...shown.kept, ...render.kept]).toEqual([]);
      const saved = yield* keep(
        { _tag: "media-file", threadId, path, disposition: "attachment" },
        page,
      );
      expect(saved.kept).toHaveLength(1);
    }),
  );

  it.effect("leaves every other environment's address as it came", () =>
    Effect.gen(function* () {
      const host = new PrimaryConnectionTarget({
        environmentId: descriptor.environmentId,
        label: "A host",
        httpBaseUrl: CHAT,
        wsBaseUrl: "wss://chat.test",
      });
      const { result, kept } = yield* keep({ _tag: "attachment", attachmentId: "a" }, asset, {
        target: host,
      });
      expect(result).toMatchObject({ value: asset });
      expect(kept).toEqual([]);
    }),
  );

  it.effect("says a file couldn't be loaded, never the box's address", () =>
    Effect.gen(function* () {
      const { result } = yield* keep({ _tag: "attachment", attachmentId: "a" }, asset, {
        fail: true,
      });
      expect(result._tag).toBe("Failure");
      expect(String(result)).toContain("could not be loaded from the box");
      expect(String(result)).not.toContain("signed");
    }),
  );
});
