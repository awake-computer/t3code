import { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/**
 * An Awake box's T3 Code, reached through Awake's gateway on the member's Awake sign-in
 * (FDD-0074 §6.4). `box` is the box's resource name, `orgs/{org}/boxes/{box}`, which Awake's
 * console asks a connection token for; the gateway's chat origin comes with each token.
 */
export class AwakeBoxConnectionTarget extends Schema.TaggedClass<AwakeBoxConnectionTarget>()(
  "AwakeBoxConnectionTarget",
  {
    environmentId: EnvironmentId,
    label: Schema.String,
    box: Schema.String,
  },
) {}

/**
 * A box the Awake app lists, from Awake's box list rather than from this device's storage. `up` is
 * whether Awake observes it running: a box asleep stays listed, switched off, since a socket that
 * finds it asleep would wake it (FDD-0024 §6.3.1), and the member wakes it on purpose instead.
 */
export class AwakeBoxConnectionRegistration extends Schema.TaggedClass<AwakeBoxConnectionRegistration>()(
  "AwakeBoxConnectionRegistration",
  {
    target: AwakeBoxConnectionTarget,
    up: Schema.Boolean,
  },
) {}

/** The connection ID an Awake box's session is renewed under; it names no stored credential. */
export const awakeBoxConnectionId = (box: string): string => `awake-box:${box}`;
