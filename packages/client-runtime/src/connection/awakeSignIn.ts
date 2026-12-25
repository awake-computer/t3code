import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as ManagedRelay from "../relay/managedRelay.ts";

/**
 * Awake Mobile's sign-in, as OAuth for native apps has it (RFC 8252; FDD-0074 §6.2): the system's
 * browser opens `start`'s address with a PKCE challenge and a state, the console's own sign-in
 * runs there, and the browser comes back to an address only the app claims, whose code `finish`
 * redeems, with the verifier and a DPoP proof, for a session bound to this device's key.
 */

/** The one client Awake's console signs in this way. */
export const AWAKE_MOBILE_CLIENT_ID = "awake-mobile";
const START_PATH = "/auth/native";
const TOKEN_PATH = "/auth/native/token";
const RETURN_PATH = "/m/auth/done";
const TOKEN_TIMEOUT = Duration.seconds(15);

export class AwakeSignInError extends Schema.TaggedError<AwakeSignInError>()("AwakeSignInError", {
  /**
   * `returned` is a return the app didn't ask for, or a sign-in the console ended; `refused` a code
   * or proof the console refused, so the member signs in again; `unavailable` worth a retry.
   */
  reason: Schema.Literals(["returned", "refused", "unavailable"]),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/** A sign-in begun: the address to open, where it comes back, and what only this app knows. */
export interface AwakeSignInStart {
  readonly url: string;
  readonly returnAddress: string;
  readonly verifier: string;
  readonly state: string;
}

/** The session a sign-in made: its token, bound to this device's DPoP key, and its absolute end. */
export interface AwakeSession {
  readonly token: string;
  readonly expiresAtEpochMs: number;
}

const encodeTokenRequest = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      code: Schema.String,
      code_verifier: Schema.String,
      client_id: Schema.String,
      redirect_uri: Schema.String,
    }),
  ),
);
const decodeTokenReply = Schema.decodeUnknownEffect(
  Schema.Struct({
    token: Schema.String,
    token_type: Schema.Literal("DPoP"),
    expires_at: Schema.String,
  }),
);

/** The return address on the console's origin, which only the app claims (a universal link). */
export const awakeReturnAddress = (consoleOrigin: string): string =>
  `${new URL(consoleOrigin).origin}${RETURN_PATH}`;

/** Begins a sign-in: a 32-byte PKCE verifier, its S256 challenge, and a 16-byte state. */
export const startAwakeSignIn = Effect.fn("clientRuntime.awake.signIn.start")(function* (
  consoleOrigin: string,
) {
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const origin = new URL(consoleOrigin).origin;
  const verifier = Base64Url.encode(yield* random.randomBytes(32));
  const challenge = Base64Url.encode(
    yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)),
  );
  const state = Base64Url.encode(yield* random.randomBytes(16));
  const returnAddress = awakeReturnAddress(origin);
  const url = new URL(START_PATH, origin);
  url.search = new URLSearchParams({
    client_id: AWAKE_MOBILE_CLIENT_ID,
    redirect_uri: returnAddress,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  }).toString();
  return { url: url.toString(), returnAddress, verifier, state } satisfies AwakeSignInStart;
});

/**
 * The code of a return to `start`'s address with its state, or why it's no sign-in of this app's:
 * another address, another state, or the console's error.
 */
export const awakeReturnedCode = (start: AwakeSignInStart, returned: string): string | null => {
  let url: URL;
  try {
    url = new URL(returned);
  } catch {
    return null;
  }
  if (`${url.origin}${url.pathname}` !== start.returnAddress) return null;
  const code = url.searchParams.getAll("code");
  const state = url.searchParams.getAll("state");
  if (url.searchParams.has("error") || code.length !== 1 || state.length !== 1) return null;
  return state[0] === start.state && code[0] !== "" ? (code[0] ?? null) : null;
};

/** Redeems the return's code, with the verifier and a proof of this device's key, for a session. */
export const finishAwakeSignIn = Effect.fn("clientRuntime.awake.signIn.finish")(function* (
  start: AwakeSignInStart,
  returned: string,
) {
  const code = awakeReturnedCode(start, returned);
  if (code === null) {
    return yield* new AwakeSignInError({
      reason: "returned",
      message: "The sign-in came back without this app's code.",
    });
  }
  const signer = yield* ManagedRelay.ManagedRelayDpopSigner;
  const httpClient = yield* HttpClient.HttpClient;
  const origin = new URL(start.returnAddress).origin;
  const unavailable = () =>
    new AwakeSignInError({ reason: "unavailable", message: "Awake could not be reached." });
  const proof = yield* signer.createProof({ method: "POST", url: `${origin}${TOKEN_PATH}` }).pipe(
    Effect.mapError(
      (cause) =>
        new AwakeSignInError({
          reason: "refused",
          message: "This device's key could not sign the sign-in.",
          cause,
        }),
    ),
  );
  const body = yield* encodeTokenRequest({
    code,
    code_verifier: start.verifier,
    client_id: AWAKE_MOBILE_CLIENT_ID,
    redirect_uri: start.returnAddress,
  }).pipe(Effect.orDie); // strings can't fail to encode
  // The console's anonymous routes take the browser profile's headers, so the app sends them.
  const request = HttpClientRequest.post(`${origin}${TOKEN_PATH}`).pipe(
    HttpClientRequest.setHeaders({ dpop: proof, origin, "sec-fetch-site": "same-origin" }),
    HttpClientRequest.bodyText(body, "application/json"),
  );
  const response = yield* httpClient
    .execute(request)
    .pipe(Effect.timeout(TOKEN_TIMEOUT), Effect.mapError(unavailable));
  const json = yield* response.json.pipe(Effect.orElseSucceed((): unknown => undefined));
  if (response.status === 429 || response.status >= 500) return yield* unavailable();
  if (response.status !== 200) {
    return yield* new AwakeSignInError({
      reason: "refused",
      message: "Awake refused the sign-in. Sign in again.",
    });
  }
  const reply = yield* decodeTokenReply(json).pipe(Effect.mapError(unavailable));
  const expiresAtEpochMs = Date.parse(reply.expires_at);
  if (!Number.isFinite(expiresAtEpochMs)) return yield* unavailable();
  return { token: reply.token, expiresAtEpochMs } satisfies AwakeSession;
});
