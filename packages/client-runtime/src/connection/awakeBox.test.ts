import {
  EnvironmentId,
  ExecutionEnvironmentDescriptor,
  ORCHESTRATION_PROTOCOL_VERSION,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as TokenStore from "../authorization/tokenStore.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import * as AwakeBox from "./awakeBox.ts";
import { awakeBoxRegistrations } from "./awakeBoxSource.ts";
import * as AwakeConsole from "./awakeConsole.ts";
import { AwakeBoxConnectionTarget } from "./awakeBoxTarget.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import * as ConnectionProfileStore from "./profileStore.ts";
import * as ConnectionResolver from "./resolver.ts";

const CONSOLE = "https://app.awake.test";
const CHAT = "https://chat-quiet-fox.cell.awake-usercontent.test";
const BOX = "orgs/acme/boxes/ada";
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
          boxes: [box(BOX, "STATE_IDLE", "Ada"), box(SECOND, "STATE_HIBERNATED")],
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
      expect(yield* boxes(many.httpClient)).toEqual([
        { name: BOX, displayName: "Ada", up: true },
        { name: SECOND, displayName: "ada-2", up: false },
      ]);
      expect(yield* boxes(one.httpClient)).toEqual([{ name: BOX, displayName: "Ada", up: true }]);
      expect(yield* boxes(none.httpClient)).toEqual([]);
      // A GET carries the session and its proof, and no CSRF token.
      expect(many.sent[0]?.headers).toMatchObject({
        authorization: "DPoP console-session",
        dpop: `proof GET ${CONSOLE}/v1/boxes console-session`,
      });
      expect(many.sent[0]?.headers).not.toHaveProperty("x-csrf-token");
    });
  });

  it.effect("lists a box once it's up, switched off once asleep, and never wakes one", () => {
    let listed = 0;
    const { sent, httpClient } = world({
      [`GET ${CONSOLE}/v1/boxes`]: () => {
        listed += 1;
        // The spare wakes before the third listing, and Ada's box sleeps before the fourth.
        const spare = listed >= 3 ? "STATE_RUNNING" : "STATE_SUSPENDED";
        const main = listed >= 4 ? "STATE_HIBERNATED" : "STATE_RUNNING";
        return Response.json({ boxes: [box(BOX, main, "Ada"), box(SECOND, spare, "Spare")] });
      },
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
    const asked = (name: string) =>
      sent.filter((s) => s.url.endsWith("/v1/chat-tokens") && s.body?.includes(`"${name}"`)).length;
    return Effect.gen(function* () {
      const listings = yield* awakeBoxRegistrations(
        Stream.make(undefined, undefined, undefined, undefined),
      ).pipe(
        Stream.map((listing) =>
          listing.map((r) => [r.target.environmentId, r.target.label, r.target.box, r.up]),
        ),
        Stream.runCollect,
      );
      // The second listing is the first's again, so it isn't emitted.
      expect(listings).toEqual([
        [["environment-box", "Ada", BOX, true]],
        [
          ["environment-box", "Ada", BOX, true],
          ["environment-spare", "Spare", SECOND, true],
        ],
        [
          ["environment-box", "Ada", BOX, false],
          ["environment-spare", "Spare", SECOND, true],
        ],
      ]);
      // Each box was asked for its environment once, the spare only once it was up.
      expect(asked(BOX)).toBe(1);
      expect(asked(SECOND)).toBe(1);
    }).pipe(Effect.provide(layers(httpClient)));
  });

  it.effect("lists nothing once signed out", () => {
    const { httpClient } = world();
    return Effect.gen(function* () {
      const listings = yield* awakeBoxRegistrations(Stream.make(undefined)).pipe(Stream.runCollect);
      expect(listings).toEqual([[]]);
    }).pipe(Effect.provide(layers(httpClient, { token: null })));
  });
});
