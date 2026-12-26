import {
  type AwakeSignInError,
  finishAwakeSignIn,
  startAwakeSignIn,
} from "@t3tools/client-runtime/connection";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";

import * as Runtime from "../../lib/runtime";
import type { AwakeAppConfig } from "./config";
import { saveAwakeSession } from "./session";
import { sheetNeverOpened } from "./signInSheet";

export type AwakeSignInOutcome =
  | { readonly _tag: "SignedIn" }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Failed"; readonly reason: AwakeSignInError["reason"] | "notReady" };

/**
 * Opens the console's sign-in in the system's sign-in sheet and waits for its return address. On
 * iOS 17.4 and later the sheet takes the universal link back itself; elsewhere the system opens the
 * app with it, which this hears too.
 */
async function signInSheet(
  url: string,
  returnAddress: string,
): Promise<{ readonly url: string } | "cancelled" | "notReady"> {
  let heard: (url: string) => void = () => {};
  const linked = new Promise<string>((resolve) => {
    heard = resolve;
  });
  const subscription = Linking.addEventListener("url", (event) => {
    if (!event.url.startsWith(`${returnAddress}?`)) return;
    heard(event.url);
    WebBrowser.dismissAuthSession();
  });
  const openedAt = Date.now();
  try {
    const result = await Promise.race([
      WebBrowser.openAuthSessionAsync(url, returnAddress, { preferUniversalLinks: true }),
      linked.then((returned) => ({ type: "success", url: returned }) as const),
    ]);
    if (result.type === "success") return { url: result.url };
    const refused = sheetNeverOpened({
      result,
      host: new URL(returnAddress).host,
      elapsedMs: Date.now() - openedAt,
    });
    return refused ? "notReady" : "cancelled";
  } finally {
    subscription.remove();
  }
}

/** Signs the member in to Awake (FDD-0074 §6.2) and keeps the session on this device. */
export async function signInToAwake(config: AwakeAppConfig): Promise<AwakeSignInOutcome> {
  const start = await Runtime.runtime.runPromise(startAwakeSignIn(config.consoleOrigin));
  const returned = await signInSheet(start.url, start.returnAddress);
  if (returned === "cancelled") return { _tag: "Cancelled" };
  if (returned === "notReady") return { _tag: "Failed", reason: "notReady" };
  const finished = await Runtime.runtime.runPromiseExit(finishAwakeSignIn(start, returned.url));
  if (Exit.isFailure(finished)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(finished.cause));
    return { _tag: "Failed", reason: error?.reason ?? "unavailable" };
  }
  await saveAwakeSession(finished.value);
  return { _tag: "SignedIn" };
}
