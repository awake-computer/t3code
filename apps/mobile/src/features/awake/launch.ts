import { useAtomValue } from "@effect/atom-react";
import { useLayoutEffect } from "react";

import { holdLaunchSplashForWelcome } from "../../lib/launch-splash";
import { resetRootStack } from "../../lib/root-stack-reset";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { awakeSessionAtom, restoreAwakeSession } from "./session";

/** Reads the member's Awake session at launch. */
export function installAwakeSession(): () => void {
  void restoreAwakeSession();
  return () => {};
}

/**
 * Opens Awake's sign-in whenever there's no session: at launch, at Sign out, or when Awake ended
 * the session. True while the keychain is still being read, so the splash holds until then.
 */
export function useAwakeLaunch(): boolean {
  const signedOut = useAtomValue(awakeSessionAtom, (session) =>
    session === undefined ? undefined : session === null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session changes outside React: at launch, at Sign out, or when Awake ends it, and each time no session opens the sign-in.
  useLayoutEffect(() => {
    if (signedOut !== true) return;
    // The sign-in's first frame replaces the splash; it releases the hold once it has drawn.
    holdLaunchSplashForWelcome();
    whenRootNavigationReady(() => {
      if (rootNavigationRef.getRootState()?.routes.at(-1)?.name === "AwakeSignIn") return;
      resetRootStack(rootNavigationRef, (state) => {
        const home = state.routes.find((route) => route.name === "Home") ?? { name: "Home" };
        return { ...state, index: 1, routes: [home, { name: "AwakeSignIn" }] };
      });
    });
  }, [signedOut]);

  return signedOut === undefined;
}
