import { msg } from "gt-i18n";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";

import { translatableDetail } from "../errors/translatable.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { AwakeBoxReply, type AwakeBoxSummary, awakeBoxSummary } from "./awakeBoxState.ts";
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

/** The member's boxes as Awake last answered them, which the app's screens show. */
export interface AwakeBoxesObserved {
  /** The main box first; null until Awake first answers, and while signed out. */
  readonly boxes: ReadonlyArray<AwakeBoxSummary> | null;
  /** How the last question went; with "unanswered", `boxes` is what Awake said before. */
  readonly answer: "not-asked" | "answered" | "unanswered" | "signed-out";
}

/** What a member may do to their box now, as Awake's policy decides it (FDD-0034 §6.1). */
export interface AwakeBoxOptions {
  readonly suspend: boolean;
  readonly restart: boolean;
  /** The lengths policy allows it to be kept awake for, in minutes, as Awake orders them. */
  readonly keepAwakeMinutes: ReadonlyArray<number>;
}

/** Why Awake didn't do what a member asked of their box. */
export const AwakeBoxRefusal = Schema.Literals([
  "held",
  "license-ended",
  "not-running",
  "policy",
  "unsupported",
  "busy",
  "signed-out",
  "unreachable",
  "other",
]);
export type AwakeBoxRefusal = typeof AwakeBoxRefusal.Type;

export class AwakeBoxActionError extends Schema.TaggedError<AwakeBoxActionError>()(
  "AwakeBoxActionError",
  { refusal: AwakeBoxRefusal },
) {
  override get message(): string {
    return `Awake did not do this: ${this.refusal}.`;
  }
}

/** Awake's console, as the Awake app calls it: the routes the console's own pages call. */
export class AwakeConsole extends Context.Service<
  AwakeConsole,
  {
    /** The member's boxes, the main box first (FDD-0063), or just the main box without more boxes. */
    readonly boxes: Effect.Effect<
      ReadonlyArray<AwakeBoxSummary>,
      ConnectionBlockedError | ConnectionTransientError
    >;
    /** What `boxes` last answered. */
    readonly observed: SubscriptionRef.SubscriptionRef<AwakeBoxesObserved>;
    /** A connection token for the box's chat, which `box:attach` decides (FDD-0053 §6.2). */
    readonly chatToken: (
      box: string,
    ) => Effect.Effect<AwakeChatGrant, ConnectionBlockedError | ConnectionTransientError>;
    /** Wakes the box, as its owner's tap asks: nothing else may (FDD-0074 §5.1). */
    readonly wake: (box: string) => Effect.Effect<void, AwakeBoxActionError>;
    /** None where Awake serves no box actions. */
    readonly options: (
      box: AwakeBoxSummary,
    ) => Effect.Effect<Option.Option<AwakeBoxOptions>, AwakeBoxActionError>;
    readonly suspend: (box: string) => Effect.Effect<void, AwakeBoxActionError>;
    readonly restart: (box: string) => Effect.Effect<void, AwakeBoxActionError>;
    /** Keeps the box awake for `minutes` from now; 0 ends a keep-awake. */
    readonly keepAwake: (box: string, minutes: number) => Effect.Effect<void, AwakeBoxActionError>;
  }
>()("@t3tools/client-runtime/connection/awakeConsole") {}

const REQUEST_TIMEOUT = Duration.seconds(15);
// How long a wake Awake accepted shows before its box list says so too.
const WAKE_ACCEPTED_MS = 30_000;
const SIGNED_OUT: AwakeBoxesObserved = { boxes: null, answer: "signed-out" };

const decodeSessionReply = Schema.decodeUnknownEffect(Schema.Struct({ csrf_token: Schema.String }));
const decodeChatGrant = Schema.decodeUnknownEffect(
  Schema.Struct({
    token: Schema.String,
    url: Schema.String,
    expires_at: Schema.String,
    box: Schema.String,
  }),
);
const encodeBoxRequest = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({ box: Schema.String, minutes: Schema.optionalKey(Schema.Number) }),
  ),
);
const decodeBoxes = Schema.decodeUnknownEffect(
  Schema.Struct({ boxes: Schema.optionalKey(Schema.Array(AwakeBoxReply)) }),
);
const decodeBox = Schema.decodeUnknownEffect(Schema.Struct({ box: AwakeBoxReply }));
const decodeOptions = Schema.decodeUnknownEffect(
  Schema.Struct({
    options: Schema.optionalKey(
      Schema.Struct({
        suspend: Schema.optionalKey(Schema.Boolean),
        restart: Schema.optionalKey(Schema.Boolean),
        keep_awake: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              duration: Schema.String,
              allowed: Schema.optionalKey(Schema.Boolean),
            }),
          ),
        ),
      }),
    ),
  }),
);

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({
    code: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
    holds: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
);

/** Why the console refused a box action, by its status and BoxService's reason (FDD-0034 §5). */
function actionRefusal(status: number, body: unknown): AwakeBoxRefusal {
  const refusal = Option.getOrUndefined(decodeRefusal(body));
  if (status === 401) return "signed-out";
  if (status === 429) return "busy";
  switch (refusal?.reason) {
    case "BOX_HELD":
      return refusal.holds?.includes("KIND_BILLING") === true ? "license-ended" : "held";
    case "BOX_NOT_RUNNING":
      return "not-running";
    case "POLICY_DENIED":
      return "policy";
    case "BOX_ACTIONS_UNSUPPORTED":
    case "CHAT_UNSUPPORTED":
      return "unsupported";
    default:
      return status >= 500 ? "unreachable" : "other";
  }
}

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
  const endedBy = Effect.fnUntraced(function* (token: string, status: number) {
    if (status !== 401) return;
    csrf = undefined;
    yield* session.ended(token);
  });
  const refused = (token: string, status: number, body: unknown) =>
    Effect.andThen(endedBy(token, status), Effect.fail(refusalError(status, body)));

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

  /**
   * A POST with the session's CSRF token, asked again once if the console says it changed. It
   * answers whatever the console did, a refusal too, which each caller reads in its own words.
   */
  const post = Effect.fnUntraced(function* (path: string, body: string) {
    const token = yield* currentToken;
    for (const renew of [false, true]) {
      const value = yield* csrfFor(token, renew);
      const reply = yield* send("POST", path, token, { "x-csrf-token": value }, body);
      const refusal = Option.getOrUndefined(decodeRefusal(reply.json));
      if (reply.status === 403 && refusal?.reason === "csrf_rejected" && !renew) continue;
      yield* endedBy(token, reply.status);
      return reply;
    }
    return yield* refusalError(403, { reason: "csrf_rejected" });
  });
  const accepted = (status: number) => status >= 200 && status <= 299;

  /** A GET, which carries no CSRF token; `missing` is the status that answers nothing, not a refusal. */
  const get = Effect.fnUntraced(function* (path: string, missing: number) {
    const token = yield* currentToken;
    const reply = yield* send("GET", path, token, {});
    if (reply.status === missing) return Option.none<unknown>();
    if (reply.status !== 200) return yield* refused(token, reply.status, reply.json);
    return Option.some(reply.json);
  });

  const observed = yield* SubscriptionRef.make<AwakeBoxesObserved>({
    boxes: null,
    answer: "not-asked",
  });
  // Until when a wake Awake accepted counts, for a list read before the box's cell has answered it.
  const wakes = new Map<string, number>();

  const listBoxes = Effect.gen(function* () {
    // Without more boxes, /v1/boxes is unimplemented (501), and the main box is all there is.
    const listed = yield* get("/v1/boxes", 501);
    if (Option.isSome(listed)) {
      const decoded = yield* decodeBoxes(listed.value).pipe(Effect.mapError(invalidReplyError));
      return (decoded.boxes ?? []).map((box) => awakeBoxSummary(box));
    }
    // A member with no box yet has none (404); the console's Home makes it.
    const main = yield* get("/v1/box", 404);
    if (Option.isNone(main)) return [];
    const decoded = yield* decodeBox(main.value).pipe(Effect.mapError(invalidReplyError));
    return [awakeBoxSummary(decoded.box, true)];
  });

  const boxes = listBoxes.pipe(
    Effect.zipWith(Clock.currentTimeMillis, (listed, now) =>
      listed.map((box): AwakeBoxSummary => {
        if (!box.canWake) wakes.delete(box.name);
        return (wakes.get(box.name) ?? 0) > now ? { ...box, phase: "waking", canWake: false } : box;
      }),
    ),
    Effect.tap((listed) => SubscriptionRef.set(observed, { boxes: listed, answer: "answered" })),
    Effect.tapError((error) =>
      SubscriptionRef.update(observed, (last) =>
        error.reason === "authentication" ? SIGNED_OUT : { ...last, answer: "unanswered" as const },
      ),
    ),
    Effect.withSpan("clientRuntime.awake.console.boxes"),
  );

  const chatToken = Effect.fn("clientRuntime.awake.console.chatToken")(function* (box: string) {
    const reply = yield* post(
      "/v1/chat-tokens",
      yield* encodeBoxRequest({ box }).pipe(Effect.orDie), // a string can't fail to encode
    );
    if (!accepted(reply.status)) return yield* refusalError(reply.status, reply.json);
    if (reply.status === 202) {
      return yield* new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(msg("Your box is waking.")),
      });
    }
    const grant = yield* decodeChatGrant(reply.json).pipe(Effect.mapError(invalidReplyError));
    const expiresAtEpochMs = Date.parse(grant.expires_at);
    if (!Number.isFinite(expiresAtEpochMs)) return yield* invalidReplyError();
    return { token: grant.token, url: grant.url, expiresAtEpochMs, box: grant.box };
  });

  const unanswered = (error: ConnectionBlockedError | ConnectionTransientError) =>
    new AwakeBoxActionError({
      refusal: error.reason === "authentication" ? "signed-out" : "unreachable",
    });

  /** One of the box's actions, then its state again, so the app shows what it brought. */
  const act = (path: string) =>
    Effect.fn("clientRuntime.awake.console.act")(function* (box: string, minutes?: number) {
      const body = yield* encodeBoxRequest({
        box,
        ...(minutes === undefined ? {} : { minutes }),
      }).pipe(Effect.orDie); // a string and a number can't fail to encode
      const reply = yield* post(path, body).pipe(Effect.mapError(unanswered));
      if (!accepted(reply.status)) {
        return yield* new AwakeBoxActionError({ refusal: actionRefusal(reply.status, reply.json) });
      }
      // Only a wake answers 202: Awake took it, and the box's cell answers it in its own time.
      if (reply.status === 202) {
        wakes.set(box, (yield* Clock.currentTimeMillis) + WAKE_ACCEPTED_MS);
      }
      yield* Effect.ignore(boxes);
    });

  const options = Effect.fn("clientRuntime.awake.console.options")(function* (
    box: AwakeBoxSummary,
  ) {
    // The main box goes unnamed, as an Awake without more boxes takes no name (FDD-0063 §6.6).
    const path = box.main
      ? "/v1/box/options"
      : `/v1/box/options?box=${encodeURIComponent(box.name)}`;
    const reply = yield* get(path, 404).pipe(Effect.mapError(unanswered));
    if (Option.isNone(reply)) return Option.none<AwakeBoxOptions>();
    // An answer this app can't read offers nothing, as none does.
    return Option.map(
      yield* Effect.option(decodeOptions(reply.value)),
      ({ options: may }): AwakeBoxOptions => ({
        suspend: may?.suspend === true,
        restart: may?.restart === true,
        keepAwakeMinutes: (may?.keep_awake ?? [])
          .filter((choice) => choice.allowed === true)
          .map((choice) => Number.parseInt(choice.duration, 10) / 60)
          .filter((minutes) => Number.isInteger(minutes) && minutes > 0),
      }),
    );
  });

  return AwakeConsole.of({
    boxes,
    observed,
    chatToken,
    // The same question that opens a box's chat wakes one at rest, and Awake says which it did.
    wake: act("/v1/chat-tokens"),
    options,
    suspend: act("/v1/box:suspend"),
    restart: act("/v1/box:restart"),
    keepAwake: act("/v1/box:keep-awake"),
  });
});

export const layer = Layer.effect(AwakeConsole, make);
