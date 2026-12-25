import { msg } from "gt-i18n";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import { translatableDetail } from "../errors/translatable.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "./model.ts";

/**
 * The Awake app's signed-in session with Awake's console (FDD-0074 §6.2): a console session of its
 * own kind, bound to this device's DPoP key, which the app keeps and ends.
 */
export class AwakeConsoleSession extends Context.Service<
  AwakeConsoleSession,
  {
    /** The console's origin, such as https://app.awake.computer. */
    readonly origin: string;
    /** The session's token; none while the member is signed out. */
    readonly token: Effect.Effect<Option.Option<string>>;
    /** The console refused `token`, so the session has ended and the member signs in again. */
    readonly ended: (token: string) => Effect.Effect<void>;
  }
>()("@t3tools/client-runtime/connection/awakeConsole/AwakeConsoleSession") {}

/** A connection token for a box's chat, with the gateway's entry for it, whose origin is the box's. */
export interface AwakeChatGrant {
  readonly token: string;
  readonly url: string;
  readonly expiresAtEpochMs: number;
  readonly box: string;
}

/** Awake's console, as the Awake app calls it: the routes the console's own pages call. */
export class AwakeConsole extends Context.Service<
  AwakeConsole,
  {
    /** A connection token for the box's chat, which `box:attach` decides (FDD-0053 §6.2). */
    readonly chatToken: (
      box: string,
    ) => Effect.Effect<AwakeChatGrant, ConnectionBlockedError | ConnectionTransientError>;
  }
>()("@t3tools/client-runtime/connection/awakeConsole") {}

const REQUEST_TIMEOUT = Duration.seconds(15);

const decodeSessionReply = Schema.decodeUnknownEffect(Schema.Struct({ csrf_token: Schema.String }));
const decodeChatGrant = Schema.decodeUnknownEffect(
  Schema.Struct({
    token: Schema.String,
    url: Schema.String,
    expires_at: Schema.String,
    box: Schema.String,
  }),
);
const encodeChatTokenRequest = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ box: Schema.String })),
);
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
  }),
);

const signedOutError = () =>
  new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(msg("Sign in to Awake to open your box.")),
    hop: "device",
    failureCause: "missing_credential",
  });

const unreachableError = () =>
  new ConnectionTransientError({
    reason: "network",
    ...translatableDetail(msg("Awake could not be reached. Check your connection.")),
    hop: "device",
  });

const invalidReplyError = () =>
  new ConnectionTransientError({
    reason: "transport",
    ...translatableDetail(msg("Awake answered in a way this app does not understand.")),
    failureCause: "invalid_response",
  });

/**
 * A refusal of Awake's console, by its status: 401 ends the session; 429 and 5xx are worth a retry;
 * any other is the console's decision, which a retry would not change. `code` and `reason` are the
 * console's, never anything it was sent.
 */
const refusalError = (status: number, body: unknown) => {
  const refusal = Option.getOrUndefined(decodeRefusal(body));
  const named = [refusal?.code, refusal?.reason].filter(Boolean).join(", ");
  if (status === 429 || status >= 500) {
    return new ConnectionTransientError({
      reason: "remote-unavailable",
      ...translatableDetail(msg`Awake is unavailable right now (${{ status: String(status) }}).`),
      httpStatus: status,
    });
  }
  return new ConnectionBlockedError({
    reason: status === 401 ? "authentication" : "permission",
    ...translatableDetail(
      named === ""
        ? msg`Awake refused to open the box (${{ status: String(status) }}).`
        : msg`Awake refused to open the box (${{ status: String(status) }}: ${{ named }}).`,
    ),
    httpStatus: status,
    ...(status === 401 ? { failureCause: "session_expired" as const } : {}),
  });
};

/**
 * Calls the console as its pages do, with the browser profile's headers (FDD-0074 §6.2 step 4):
 * `Authorization: DPoP` with a fresh proof of this device's key for each method and URI, the
 * console's own Origin, `Sec-Fetch-Site: same-origin`, and on a POST the session's CSRF token.
 */
export const make = Effect.gen(function* () {
  const session = yield* AwakeConsoleSession;
  const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
  const httpClient = yield* HttpClient.HttpClient;
  const origin = new URL(session.origin).origin;
  const csrfLock = yield* Semaphore.make(1);
  let csrf: { readonly token: string; readonly value: string } | undefined;

  const currentToken = Effect.flatMap(session.token, (token) =>
    Effect.fromOption(token, signedOutError),
  );

  const send = Effect.fnUntraced(function* (
    method: "GET" | "POST",
    path: string,
    token: string,
    extra: Readonly<Record<string, string>>,
    body?: string,
  ) {
    const url = `${origin}${path}`;
    const proof = yield* signer.createProof({ method, url, accessToken: token }).pipe(
      Effect.mapError(
        () =>
          new ConnectionBlockedError({
            reason: "configuration",
            ...translatableDetail(
              msg("Could not sign the request to Awake with this device's key."),
            ),
            hop: "device",
          }),
      ),
    );
    let request = HttpClientRequest.make(method)(url).pipe(
      HttpClientRequest.setHeaders({
        authorization: `DPoP ${token}`,
        dpop: proof,
        origin,
        "sec-fetch-site": "same-origin",
        ...extra,
      }),
    );
    if (body !== undefined) {
      request = HttpClientRequest.bodyText(request, body, "application/json");
    }
    const response: HttpClientResponse.HttpClientResponse = yield* httpClient
      .execute(request)
      .pipe(Effect.timeout(REQUEST_TIMEOUT), Effect.mapError(unreachableError));
    const json = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
    return { status: response.status, json };
  });

  /** Ends the session when the console refused its token, whatever the request. */
  const refused = Effect.fnUntraced(function* (token: string, status: number, body: unknown) {
    if (status === 401) {
      csrf = undefined;
      yield* session.ended(token);
    }
    return yield* refusalError(status, body);
  });

  const csrfFor = (token: string, renew: boolean) =>
    csrfLock.withPermits(1)(
      Effect.gen(function* () {
        if (!renew && csrf?.token === token) return csrf.value;
        const reply = yield* send("GET", "/auth/session", token, {});
        if (reply.status !== 200) return yield* refused(token, reply.status, reply.json);
        const decoded = yield* decodeSessionReply(reply.json).pipe(
          Effect.mapError(invalidReplyError),
        );
        csrf = { token, value: decoded.csrf_token };
        return decoded.csrf_token;
      }),
    );

  /** A POST with the session's CSRF token, asked again once if the console says it changed. */
  const post = Effect.fnUntraced(function* (path: string, body: string) {
    const token = yield* currentToken;
    for (const renew of [false, true]) {
      const value = yield* csrfFor(token, renew);
      const reply = yield* send("POST", path, token, { "x-csrf-token": value }, body);
      const refusal = Option.getOrUndefined(decodeRefusal(reply.json));
      if (reply.status === 403 && refusal?.reason === "csrf_rejected" && !renew) continue;
      if (reply.status < 200 || reply.status > 299) {
        return yield* refused(token, reply.status, reply.json);
      }
      return reply.json;
    }
    return yield* refusalError(403, { reason: "csrf_rejected" });
  });

  const chatToken = Effect.fn("clientRuntime.awake.console.chatToken")(function* (box: string) {
    const json = yield* post(
      "/v1/chat-tokens",
      yield* encodeChatTokenRequest({ box }).pipe(Effect.orDie), // a string can't fail to encode
    );
    const grant = yield* decodeChatGrant(json).pipe(Effect.mapError(invalidReplyError));
    const expiresAtEpochMs = Date.parse(grant.expires_at);
    if (!Number.isFinite(expiresAtEpochMs)) return yield* invalidReplyError();
    return { token: grant.token, url: grant.url, expiresAtEpochMs, box: grant.box };
  });

  return AwakeConsole.of({ chatToken });
});

export const layer = Layer.effect(AwakeConsole, make);
