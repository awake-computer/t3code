import { AwakeBoxEnvironment, type AwakeBoxMemory } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SecureStore from "expo-secure-store";

// Beside the session, and as long as it: a box's name and the ID its threads are cached under here.
const KEY = "awake.boxes.v1";
const deviceOnly = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

const Met = Schema.fromJsonString(Schema.Array(AwakeBoxEnvironment));
const decode = Schema.decodeUnknownOption(Met);
const encode = Schema.encodeSync(Met);

/**
 * The boxes this phone has met, kept between launches, so one asleep is listed with its cached
 * threads. The phone only loses that if the keychain refuses, so a failure here is let go.
 */
export const boxMemory: AwakeBoxMemory = {
  load: Effect.promise(() => SecureStore.getItemAsync(KEY, deviceOnly).catch(() => null)).pipe(
    Effect.map((stored) => Option.getOrElse(decode(stored), () => [])),
  ),
  save: (boxes) =>
    Effect.promise(() =>
      (boxes.length === 0
        ? SecureStore.deleteItemAsync(KEY, deviceOnly)
        : SecureStore.setItemAsync(KEY, encode(boxes), deviceOnly)
      ).catch(() => {}),
    ),
};
