import { describe, expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  awakeReturnedCode,
  finishAwakeSignIn,
  startAwakeSignIn,
  type AwakeSignInStart,
} from "./awakeSignIn.ts";

const CONSOLE = "https://app.awake.test";

function layers(answer: (body: string, headers: Record<string, string>) => Response) {
  const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  const httpClient = HttpClient.make((request) =>
    Effect.sync(() => {
      const body =
        request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
      const headers = { ...request.headers };
      sent.push({ url: request.url, headers, body });
      return HttpClientResponse.fromWeb(request, answer(body, headers));
    }),
  );
  const layer = Layer.mergeAll(
    Layer.succeed(HttpClient.HttpClient, httpClient),
    Layer.succeed(
      ManagedRelay.ManagedRelayDpopSigner,
      ManagedRelay.ManagedRelayDpopSigner.of({
        thumbprint: Effect.succeed("device-thumbprint"),
        createProof: (input) => Effect.succeed(`proof ${input.method} ${input.url}`),
      }),
    ),
    Digest.layerWebCrypto,
    SecureRandom.layerWebCrypto,
  );
  return { sent, layer };
}

const start: AwakeSignInStart = {
  url: `${CONSOLE}/auth/native?…`,
  returnAddress: `${CONSOLE}/m/auth/done`,
  verifier: "v".repeat(43),
  state: "state-1",
};

describe("Awake Mobile's sign-in", () => {
  it.effect("asks the console's native sign-in with an S256 challenge of a fresh verifier", () =>
    Effect.gen(function* () {
      const begun = yield* startAwakeSignIn(`${CONSOLE}/ignored/path`);
      const url = new URL(begun.url);
      expect(`${url.origin}${url.pathname}`).toBe(`${CONSOLE}/auth/native`);
      // Exactly the five parameters the console takes, and nothing else.
      expect([...url.searchParams.keys()].sort()).toEqual([
        "client_id",
        "code_challenge",
        "code_challenge_method",
        "redirect_uri",
        "state",
      ]);
      expect(url.searchParams.get("client_id")).toBe("awake-mobile");
      expect(url.searchParams.get("redirect_uri")).toBe(`${CONSOLE}/m/auth/done`);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(begun.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(begun.state).toMatch(/^[A-Za-z0-9_-]{22}$/);
      const digest = yield* Digest.Digest;
      const expected = Base64Url.encode(
        yield* digest.digest(Digest.sha256, new TextEncoder().encode(begun.verifier)),
      );
      expect(url.searchParams.get("code_challenge")).toBe(expected);
      const again = yield* startAwakeSignIn(CONSOLE);
      expect(again.verifier).not.toBe(begun.verifier);
      expect(again.state).not.toBe(begun.state);
    }).pipe(Effect.provide(layers(() => Response.json({})).layer)),
  );

  it("takes a return's code only at its own address, with its own state", () => {
    const at = (query: string) => `${CONSOLE}/m/auth/done?${query}`;
    expect(awakeReturnedCode(start, at("code=c-1&state=state-1"))).toBe("c-1");
    expect(awakeReturnedCode(start, at("code=c-1&state=state-2"))).toBeNull();
    expect(awakeReturnedCode(start, at("code=c-1&code=c-2&state=state-1"))).toBeNull();
    expect(awakeReturnedCode(start, at("error=access_denied&state=state-1"))).toBeNull();
    expect(awakeReturnedCode(start, at("code=&state=state-1"))).toBeNull();
    expect(
      awakeReturnedCode(start, "https://evil.example/m/auth/done?code=c-1&state=state-1"),
    ).toBeNull();
    expect(awakeReturnedCode(start, `${CONSOLE}/m/auth/other?code=c-1&state=state-1`)).toBeNull();
  });

  it.effect("redeems the code with its verifier and a proof of this device's key", () => {
    const { sent, layer } = layers(() =>
      Response.json({
        token: "lgn_1.secret",
        token_type: "DPoP",
        expires_at: "1970-01-02T00:00:00Z",
      }),
    );
    return Effect.gen(function* () {
      const session = yield* finishAwakeSignIn(
        start,
        `${CONSOLE}/m/auth/done?code=c-1&state=state-1`,
      );
      expect(session).toEqual({ token: "lgn_1.secret", expiresAtEpochMs: 86_400_000 });
      expect(sent).toHaveLength(1);
      expect(sent[0]?.url).toBe(`${CONSOLE}/auth/native/token`);
      expect(sent[0]?.headers).toMatchObject({
        dpop: `proof POST ${CONSOLE}/auth/native/token`,
        origin: CONSOLE,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
      });
      expect(sent[0]?.headers).not.toHaveProperty("authorization");
      expect(JSON.parse(sent[0]?.body ?? "")).toEqual({
        code: "c-1",
        code_verifier: start.verifier,
        client_id: "awake-mobile",
        redirect_uri: `${CONSOLE}/m/auth/done`,
      });
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "sends nothing for a return it didn't ask for, and words the console's refusals",
    () => {
      const refusing = layers(() =>
        Response.json({ code: "unauthenticated", reason: "invalid_grant" }, { status: 401 }),
      );
      const down = layers(() => Response.json({ code: "unavailable" }, { status: 503 }));
      const returned = `${CONSOLE}/m/auth/done?code=c-1&state=state-1`;
      return Effect.gen(function* () {
        const forged = yield* finishAwakeSignIn(
          start,
          `${CONSOLE}/m/auth/done?code=c&state=x`,
        ).pipe(Effect.flip, Effect.provide(refusing.layer));
        expect(forged).toMatchObject({ _tag: "AwakeSignInError", reason: "returned" });
        expect(refusing.sent).toHaveLength(0);
        expect(
          yield* finishAwakeSignIn(start, returned).pipe(
            Effect.flip,
            Effect.provide(refusing.layer),
          ),
        ).toMatchObject({ reason: "refused" });
        expect(
          yield* finishAwakeSignIn(start, returned).pipe(Effect.flip, Effect.provide(down.layer)),
        ).toMatchObject({ reason: "unavailable" });
      });
    },
  );
});
