import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { msg } from "gt-i18n";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpMethod from "effect/http/HttpMethod";

import { appendClientConnectionParams } from "../authorization/remote.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import { translatableDetail } from "../errors/translatable.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import type { AwakeBoxSummary } from "./awakeBoxState.ts";
import { AwakeConsole, AwakeConsoleSession } from "./awakeConsole.ts";
import { awakeBoxConnectionId, type AwakeBoxConnectionTarget } from "./awakeBoxTarget.ts";
import { DpopConnectionCredential } from "./catalog.ts";
import { mapRemoteEnvironmentError } from "./errors.ts";
import {
  type ConnectionAttemptError,
  ConnectionBlockedError,
  ConnectionTransientError,
  DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS,
  type PreparedConnection,
} from "./model.ts";

/** What preparing a box's connection gives the resolver, which adds the target. */
export type AuthorizedAwakeBox = Omit<PreparedConnection, "target"> & {
  readonly descriptor: ExecutionEnvironmentDescriptor;
};

/**
 * An Awake box's sessions at Awake's gateway (FDD-0074 §6.3): the app trades a connection token from
 * Awake's console for a native session at the box's chat origin, bound to this device's DPoP key,
 * and sends it on every request with a fresh proof. Sessions live in memory alone: a restart enters
 * again, and no gateway session is ever stored.
 */
export class AwakeBoxSessions extends Context.Service<
  AwakeBoxSessions,
  {
    /** The box's chat origin, its socket with the session's headers, and its descriptor. */
    readonly prepare: (
      target: AwakeBoxConnectionTarget,
    ) => Effect.Effect<AuthorizedAwakeBox, ConnectionAttemptError>;
    /** A session for HTTP requests, entered again near its end or once the box refused it. */
    readonly authorize: (
      box: string,
      rejectedAccessToken?: string,
    ) => Effect.Effect<DpopConnectionCredential, ConnectionAttemptError>;
    /** What the box's T3 Code says of itself, such as its environment ID, which Awake doesn't hold. */
    readonly describe: (
      box: string,
    ) => Effect.Effect<ExecutionEnvironmentDescriptor, ConnectionAttemptError>;
    /**
     * The headers a plain request to the box needs, one an upload or a download makes outside T3's
     * HTTP client: the session and a proof of this request alone, so each request asks for its own.
     * A URL anywhere but the box's chat origin gets none and fails, so no session leaves for it.
     */
    readonly sign: (
      box: string,
      request: { readonly method: "GET" | "POST"; readonly url: string },
    ) => Effect.Effect<AwakeBoxHeaders, ConnectionAttemptError>;
    /** Drops every session, as signing out does. */
    readonly forget: Effect.Effect<void>;
  }
>()("@t3tools/client-runtime/connection/awakeBox/AwakeBoxSessions") {}

/** A request's session and proof, as Awake's gateway takes them. */
export interface AwakeBoxHeaders {
  readonly authorization: string;
  readonly dpop: string;
}

const NATIVE_SESSION_PATH = "/__awake/native/session";
const SOCKET_PATH = "/ws";
const DOOR_TIMEOUT = Duration.seconds(15);
// The gateway closes a socket when its session ends, so a socket opens on a session with time left.
const SOCKET_MIN_LIFE_MS = 10 * 60_000;

const encodeDoorRequest = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ token: Schema.String })),
);
const decodeDoorReply = Schema.decodeUnknownEffect(
  Schema.Struct({ session: Schema.String, expires_at: Schema.String }),
);
const GatewayRefusal = Schema.Struct({
  code: Schema.String,
  message: Schema.optionalKey(Schema.String),
});
const decodeRefusal = Schema.decodeUnknownOption(GatewayRefusal);

interface NativeSession {
  readonly origin: string;
  readonly session: string;
  readonly expiresAtEpochMs: number;
}

/**
 * The URI a proof names for a path at the gateway: https, the host and the path, never ws and never
 * a query, as the gateway checks it (FDD-0074 §6.3 step 3), even where a dev origin is plain http.
 */
const awakeProofUrl = (origin: string, path: string): string =>
  `https://${new URL(origin).host}${path}`;

/**
 * The chat origin a connection token's entry names. It must be https, unless Awake's console is
 * itself plain http, as a developer's is; anything else is refused, never followed.
 */
const awakeChatOrigin = (entryUrl: string, consoleOrigin: string): string | null => {
  let url: URL;
  try {
    url = new URL(entryUrl);
  } catch {
    return null;
  }
  const plainDev = new URL(consoleOrigin).protocol === "http:";
  if (url.protocol !== "https:" && !(plainDev && url.protocol === "http:")) return null;
  return url.origin;
};

const invalidEntryError = () =>
  new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(msg("Awake named a box address this app will not open.")),
  });

/** A box at rest is left there: only its owner's tap wakes one, and a connection isn't that. */
const restingError = (box: AwakeBoxSummary | undefined) =>
  new ConnectionBlockedError({
    reason: "permission",
    ...translatableDetail(
      box === undefined
        ? msg("Awake no longer lists this box for you.")
        : msg`${{ box: box.displayName }} isn't awake.`,
    ),
  });

const proofError = () =>
  new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(msg("Could not sign the request to the box with this device's key.")),
    hop: "device",
  });

/**
 * The gateway's refusal at its door, as JSON `{code, message}` with the status the web's page has:
 * 503 and 429 are worth a retry, as a box waking up is; 401 is a proof refused, most often a
 * device clock that is off; any other is the gateway's decision about this member and box.
 */
const doorRefusalError = (status: number, body: unknown): ConnectionAttemptError => {
  const code = Option.getOrUndefined(decodeRefusal(body))?.code ?? "unknown";
  if (status === 429 || status >= 500) {
    return new ConnectionTransientError({
      reason: "remote-unavailable",
      ...translatableDetail(msg`The box isn't ready yet (${{ code }}).`),
      httpStatus: status,
    });
  }
  if (status === 401) {
    return new ConnectionBlockedError({
      reason: "authentication",
      ...translatableDetail(
        msg`The box refused this device's proof (${{ code }}). Check that the device's clock is set automatically.`,
      ),
      httpStatus: status,
      failureCause: "dpop_proof_rejected",
    });
  }
  return new ConnectionBlockedError({
    reason: "permission",
    ...translatableDetail(msg`Awake refused to open the box (${{ code }}).`),
    httpStatus: status,
  });
};

export const make = Effect.gen(function* () {
  const awake = yield* AwakeConsole;
  const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;
  const locks = yield* KeyedLock.make<string>();
  const sessions = new Map<string, NativeSession>();
  const consoleOrigin = (yield* AwakeConsoleSession).origin;

  /**
   * Fails unless Awake says now that the box is up. The gateway and a connection token both wake a
   * box at rest (FDD-0024 §6.3.1), so the app asks before it opens either: a socket that dropped
   * because the box went to sleep would otherwise wake it again by reconnecting.
   */
  const upNow = Effect.fnUntraced(function* (box: string) {
    const found = (yield* awake.boxes).find((listed) => listed.name === box);
    if (found?.up !== true) return yield* restingError(found);
  });
  /** The same from the last list, for a request on a session the app already has. */
  const upAsListed = Effect.fnUntraced(function* (box: string) {
    const listed = (yield* SubscriptionRef.get(awake.observed)).boxes;
    const found = listed?.find((candidate) => candidate.name === box);
    if (listed !== null && found?.up !== true) return yield* restingError(found);
  });

  /** The door: a connection token, with a proof of this device's key, for a native session. */
  const enter = Effect.fnUntraced(function* (box: string) {
    yield* upNow(box);
    const grant = yield* awake.chatToken(box);
    const origin = awakeChatOrigin(grant.url, consoleOrigin);
    if (origin === null) return yield* invalidEntryError();
    const proof = yield* signer
      .createProof({ method: "POST", url: awakeProofUrl(origin, NATIVE_SESSION_PATH) })
      .pipe(Effect.mapError(proofError));
    const request = HttpClientRequest.post(`${origin}${NATIVE_SESSION_PATH}`).pipe(
      HttpClientRequest.setHeaders({ dpop: proof }),
      HttpClientRequest.bodyText(
        yield* encodeDoorRequest({ token: grant.token }).pipe(Effect.orDie),
        "application/json",
      ), // a string can't fail to encode
    );
    const response = yield* httpClient.execute(request).pipe(
      Effect.timeout(DOOR_TIMEOUT),
      Effect.mapError(
        () =>
          new ConnectionTransientError({
            reason: "network",
            ...translatableDetail(msg("The box could not be reached. Check your connection.")),
          }),
      ),
    );
    const json = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
    if (response.status !== 200) return yield* doorRefusalError(response.status, json);
    const reply = yield* decodeDoorReply(json).pipe(
      Effect.mapError(
        () =>
          new ConnectionTransientError({
            reason: "transport",
            ...translatableDetail(msg("The box answered in a way this app does not understand.")),
            failureCause: "invalid_response",
          }),
      ),
    );
    const expiresAtEpochMs = Date.parse(reply.expires_at);
    if (!Number.isFinite(expiresAtEpochMs)) return yield* invalidEntryError();
    return { origin, session: reply.session, expiresAtEpochMs } satisfies NativeSession;
  });

  /** The box's session, kept while it has `minLifeMs` left and the box hasn't refused it. */
  const session = (box: string, minLifeMs: number, rejected?: string) =>
    locks.withLock(
      box,
      Effect.gen(function* () {
        const current = sessions.get(box);
        const now = yield* Clock.currentTimeMillis;
        if (
          current !== undefined &&
          current.session !== rejected &&
          current.expiresAtEpochMs - minLifeMs > now
        ) {
          yield* upAsListed(box);
          return current;
        }
        sessions.delete(box);
        const entered = yield* enter(box).pipe(
          Effect.withSpan("clientRuntime.awake.box.enter", { attributes: { "awake.box": box } }),
        );
        sessions.set(box, entered);
        return entered;
      }),
    );

  /** Signs every request it sends with the session and a fresh proof for its method and path. */
  const signedClient = (current: NativeSession) =>
    HttpClient.mapRequestEffect(httpClient, (request) => {
      // A request the gateway gets unsigned, with no method to sign or no key, is refused there.
      if (!HttpMethod.isHttpMethod(request.method)) return Effect.succeed(request);
      return signer
        .createProof({
          method: request.method,
          // T3's HTTP client adds its base URL after this, so the path may come relative.
          url: awakeProofUrl(current.origin, new URL(request.url, current.origin).pathname),
          accessToken: current.session,
        })
        .pipe(
          Effect.map((proof) =>
            HttpClientRequest.setHeaders(request, {
              authorization: `DPoP ${current.session}`,
              dpop: proof,
            }),
          ),
          Effect.orElseSucceed(() => request),
        );
    });

  const readDescriptor = Effect.fnUntraced(function* (box: string, current: NativeSession) {
    return yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: current.origin,
      hedge: false,
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, signedClient(current)),
      Effect.mapError(mapRemoteEnvironmentError),
      // Whatever went wrong, the next attempt enters again rather than reuse this session.
      Effect.tapError(() =>
        Effect.sync(() => {
          if (sessions.get(box)?.session === current.session) sessions.delete(box);
        }),
      ),
    );
  });

  const prepare = Effect.fn("clientRuntime.awake.box.prepare")(function* (
    target: AwakeBoxConnectionTarget,
  ) {
    // A session kept from before says nothing of the box now; entering anew asks by itself.
    if (sessions.has(target.box)) yield* upNow(target.box);
    const current = yield* session(target.box, SOCKET_MIN_LIFE_MS);
    const descriptor = yield* readDescriptor(target.box, current);
    const socketUrl = new URL(SOCKET_PATH, current.origin);
    socketUrl.protocol = socketUrl.protocol === "http:" ? "ws:" : "wss:";
    appendClientConnectionParams(socketUrl, presentation.metadata, "direct");
    // The socket's proof is the last thing made, so it is fresh when the socket opens.
    const socketProof = yield* signer
      .createProof({
        method: "GET",
        url: awakeProofUrl(current.origin, SOCKET_PATH),
        accessToken: current.session,
      })
      .pipe(Effect.mapError(proofError));
    return {
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      httpBaseUrl: current.origin,
      socketUrl: socketUrl.toString(),
      socketHeaders: { authorization: `DPoP ${current.session}`, dpop: socketProof },
      httpAuthorization: {
        _tag: "Dpop",
        accessToken: current.session,
        expiresAtEpochMs: current.expiresAtEpochMs,
        directConnection: {
          connectionId: awakeBoxConnectionId(target.box),
          httpBaseUrl: current.origin,
          awakeBox: target.box,
        },
      },
      descriptor,
    } satisfies AuthorizedAwakeBox;
  });

  return AwakeBoxSessions.of({
    prepare,
    authorize: Effect.fn("clientRuntime.awake.box.authorize")(function* (box, rejectedAccessToken) {
      const current = yield* session(box, DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS, rejectedAccessToken);
      return new DpopConnectionCredential({
        accessToken: current.session,
        expiresAtEpochMs: current.expiresAtEpochMs,
      });
    }),
    sign: Effect.fn("clientRuntime.awake.box.sign")(function* (box, request) {
      const current = yield* session(box, DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS);
      const url = URL.canParse(request.url) ? new URL(request.url) : null;
      if (url === null || url.origin !== current.origin) return yield* invalidEntryError();
      const dpop = yield* signer
        .createProof({
          method: request.method,
          url: awakeProofUrl(current.origin, url.pathname),
          accessToken: current.session,
        })
        .pipe(Effect.mapError(proofError));
      return { authorization: `DPoP ${current.session}`, dpop };
    }),
    describe: Effect.fn("clientRuntime.awake.box.describe")(function* (box) {
      return yield* readDescriptor(box, yield* session(box, DPOP_ACCESS_TOKEN_REFRESH_SKEW_MS));
    }),
    forget: Effect.sync(() => sessions.clear()),
  });
});

export const layer = Layer.effect(AwakeBoxSessions, make);
