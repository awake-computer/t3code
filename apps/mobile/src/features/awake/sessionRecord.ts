import type { AwakeSession } from "@t3tools/client-runtime/connection";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Session = Schema.Struct({ token: Schema.NonEmptyString, expiresAtEpochMs: Schema.Number });
const decodeSession = Schema.decodeUnknownOption(Schema.fromJsonString(Session));
const encodeSession = Schema.encodeSync(Schema.fromJsonString(Session));

/** The session as the keychain keeps it. */
export const storedSession = (session: AwakeSession): string => encodeSession(session);

/** The keychain's session while it lasts; anything else is none. */
export function sessionFromStore(raw: string | null, now: number): AwakeSession | null {
  if (raw === null) return null;
  const session = Option.getOrUndefined(decodeSession(raw));
  return session !== undefined && session.expiresAtEpochMs > now ? session : null;
}

/** The session's token while it lasts. */
export function liveToken(session: AwakeSession | null | undefined, now: number): string | null {
  return session != null && session.expiresAtEpochMs > now ? session.token : null;
}

/**
 * Whether forgetting `token` ends `session`. Sign out names no token and ends any; a refusal of
 * one token ends only that session, never one a later sign-in made.
 */
export function forgetEnds(session: AwakeSession | null | undefined, token?: string): boolean {
  return session != null && (token === undefined || session.token === token);
}
