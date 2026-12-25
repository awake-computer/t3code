import { describe, expect, it } from "vite-plus/test";

import { makeReactNativeWebSocket } from "./reactNativeWebSocket";

describe("makeReactNativeWebSocket", () => {
  it("passes handshake headers as React Native's third argument, and nothing else changes", () => {
    const calls: Array<ReadonlyArray<unknown>> = [];
    const FakeWebSocket = function (this: unknown, ...args: ReadonlyArray<unknown>) {
      calls.push(args);
    } as unknown as Parameters<typeof makeReactNativeWebSocket>[0];
    const open = makeReactNativeWebSocket(FakeWebSocket);

    open("wss://host/ws");
    open("wss://host/ws", ["t3"]);
    open("wss://host/ws", { protocols: "t3" });
    open("wss://host/ws", { headers: { authorization: "DPoP session", dpop: "proof" } });

    expect(calls).toEqual([
      ["wss://host/ws", undefined],
      ["wss://host/ws", ["t3"]],
      ["wss://host/ws", "t3"],
      ["wss://host/ws", undefined, { headers: { authorization: "DPoP session", dpop: "proof" } }],
    ]);
  });
});
