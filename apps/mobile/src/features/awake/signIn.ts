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

export type AwakeSignInOutcome =
  | { readonly _tag: "SignedIn" }
  | { readonly _tag: "Cancelled" }
  | { readonly _tag: "Failed"; readonly reason: AwakeSignInError["reason"] };

/**
 * Opens the console's sign-in in the system's sign-in sheet and waits for its return address. On
 * iOS 17.4 and later the sheet takes the universal link back itself; elsewhere the system opens the
 * app with it, which this hears too.
 */
async function signInSheet(url: string, returnAddress: string): Promise<string | null> {
  let heard: (url: string) => void = () => {};
  const linked = new Promise<string>((resolve) => {
    heard = resolve;
  });
  const subscription = Linking.addEventListener("url", (event) => {
    if (!event.url.startsWith(`${returnAddress}?`)) return;
    heard(event.url);
    WebBrowser.dismissAuthSession();
  });
  try {
    const result = await Promise.race([
      WebBrowser.openAuthSessionAsync(url, returnAddress, { preferUniversalLinks: true }),
      linked.then((returned) => ({ type: "success", url: returned }) as const),
    ]);
    return result.type === "success" ? result.url : null;
  } finally {
    subscription.remove();
  }
}

/** Signs the member in to Awake (FDD-0074 §6.2) and keeps the session on this device. */
export async function signInToAwake(config: AwakeAppConfig): Promise<AwakeSignInOutcome> {
  const start = await Runtime.runtime.runPromise(startAwakeSignIn(config.consoleOrigin));
  const returned = await signInSheet(start.url, start.returnAddress);
  if (returned === null) return { _tag: "Cancelled" };
  const finished = await Runtime.runtime.runPromiseExit(finishAwakeSignIn(start, returned));
  if (Exit.isFailure(finished)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(finished.cause));
    return { _tag: "Failed", reason: error?.reason ?? "unavailable" };
  }
  await saveAwakeSession(finished.value);
  return { _tag: "SignedIn" };
}
