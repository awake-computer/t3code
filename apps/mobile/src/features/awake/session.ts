import type { AwakeSession } from "@t3tools/client-runtime/connection";
import { Atom } from "effect/reactivity";
import * as SecureStore from "expo-secure-store";

import { whenProtectedDataAvailable } from "../../lib/protectedData";
import { appAtomRegistry } from "../../state/atom-registry";
import { forgetEnds, liveToken, sessionFromStore, storedSession } from "./sessionRecord";

// The session's token is bound to this device's key: it stays on this device, never in a backup,
// and it's readable from first unlock, so a box's notification can open without Face ID first.
const key = "awake.session.v1";
const deviceOnly = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

/** The member's Awake session: undefined until read from the keychain, null when signed out. */
export const awakeSessionAtom = Atom.make<AwakeSession | null | undefined>(undefined).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:awake-session"),
);

const current = () => appAtomRegistry.get(awakeSessionAtom);

/** Reads the session at launch; one past its end is dropped. */
export async function restoreAwakeSession(now = Date.now()): Promise<void> {
  await whenProtectedDataAvailable();
  const raw = await SecureStore.getItemAsync(key, deviceOnly).catch(() => null);
  const session = sessionFromStore(raw, now);
  if (session === null && raw !== null) {
    await SecureStore.deleteItemAsync(key, deviceOnly).catch(() => {});
  }
  // A sign-in that finished while the keychain was read keeps its session.
  if (current() === undefined) appAtomRegistry.set(awakeSessionAtom, session);
}

export async function saveAwakeSession(session: AwakeSession): Promise<void> {
  await SecureStore.setItemAsync(key, storedSession(session), deviceOnly);
  appAtomRegistry.set(awakeSessionAtom, session);
}

/** Forgets the session on this device: at Sign out, or when Awake refused `token`. */
export async function forgetAwakeSession(token?: string): Promise<void> {
  if (!forgetEnds(current(), token)) return;
  appAtomRegistry.set(awakeSessionAtom, null);
  await SecureStore.deleteItemAsync(key, deviceOnly).catch(() => {});
}

/** The session's token while it lasts. */
export function awakeSessionToken(now = Date.now()): string | null {
  return liveToken(current(), now);
}
