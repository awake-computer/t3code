import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Story from "../testkit/story/Story.ts";

const { Connection } = Story;

const primary = Story.Host.define("env-box", {
  label: "Box",
  httpBaseUrl: "http://127.0.0.1:3773",
});
const remote = Story.Host.define("env-other", {
  label: "Other box",
  httpBaseUrl: "https://other.example.test",
});

const setReleased = (released: boolean) =>
  Story.do(`${released ? "release" : "resume"} every connection`, (state) =>
    state.registry().setReleased(released),
  );

const expectSwitchedOn = (box: typeof remote) =>
  Story.do(`expect: ${box.environmentId} is still switched on`, (state) =>
    Effect.gen(function* () {
      const entries = yield* SubscriptionRef.get(state.registry().entries);
      expect(entries.get(box.environmentId)?.enabled).toBe(true);
    }),
  );

describe("Spec: Awake's Chat page releases its connections while it has no use for them", () => {
  it.effect("releasing closes every connection and leaves each saved choice alone", () =>
    Story.make({ name: "release-and-resume", hosts: [primary, remote] })(
      Story.Client.setPlatformPrimary(primary),
      Story.Client.registerBearer(remote),
      Story.Client.awaitConnected(primary, { minGeneration: 1 }),
      Story.Client.awaitConnected(remote, { minGeneration: 1 }),

      setReleased(true),
      Story.Client.awaitPhase(primary, "available", (state) => !state.desired),
      Story.Client.awaitPhase(remote, "available", (state) => !state.desired),
      Connection.expectTransport(primary, { socketCount: 1, allSocketsClosed: true }),
      Connection.expectTransport(remote, { socketCount: 1, allSocketsClosed: true }),
      expectSwitchedOn(primary),
      expectSwitchedOn(remote),
      Connection.expectStorage(remote, { disabled: false }),

      // Nothing but a resume brings one back: a box asleep behind it stays asleep.
      Story.Network.wakeup("application-active"),
      Story.Network.wakeup("network-changed"),
      Story.advance("1 hour"),
      Connection.expectTransport(primary, { socketCount: 1 }),
      Connection.expectTransport(remote, { socketCount: 1 }),

      setReleased(false),
      Story.Client.awaitConnected(primary, { minGeneration: 1 }),
      Story.Client.awaitConnected(remote, { minGeneration: 1 }),
      Connection.expectTransport(primary, { socketCount: 2 }),
      Connection.expectTransport(remote, { socketCount: 2 }),
    ),
  );

  it.effect("an environment added or switched on while released waits to be resumed", () =>
    Story.make({ name: "added-while-released", hosts: [primary, remote] })(
      Story.Client.registerBearer(remote),
      Story.Client.awaitConnected(remote, { minGeneration: 1 }),
      Story.Client.setEnabled(remote, false),
      Story.Client.awaitPhase(remote, "available"),

      setReleased(true),
      Story.Client.setPlatformPrimary(primary),
      Story.Client.setEnabled(remote, true),
      Story.settle(),
      Story.Client.expectPhase(primary, "available"),
      Story.Client.expectPhase(remote, "available"),
      Connection.expectTransport(primary, { socketCount: 0 }),
      Connection.expectTransport(remote, { socketCount: 1 }),
      expectSwitchedOn(remote),

      setReleased(false),
      Story.Client.awaitConnected(primary, { minGeneration: 1 }),
      Story.Client.awaitConnected(remote, { minGeneration: 1 }),
    ),
  );
});
