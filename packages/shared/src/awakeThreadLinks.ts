import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";

// Awake's web address for a thread: its console's workspace on the Chat tab, with the thread's own
// path in the fragment, which no server sees (wakebox's web/apps/console/src/chatapp/link.ts).
const SEGMENT = String.raw`[A-Za-z0-9_%-]+(?:\.+[A-Za-z0-9_%-]+)*`;
const WORKSPACE = String.raw`https:\/\/app(?:\.dev)?\.awake\.computer\/workspace`;

/** The source of a pattern for such a link, live's or dev's, for threadLinks.ts to find in text. */
export const AWAKE_THREAD_LINK = String.raw`${WORKSPACE}(?:\?box=${SEGMENT})?#chat=%2F${SEGMENT}`;
const LINK = new RegExp(String.raw`^${WORKSPACE}(?:\?box=${SEGMENT})?#chat=(%2F${SEGMENT})$`);
const MENTION = ".awake.computer/workspace";

export const mentionsAwakeThread = (text: string) => text.includes(MENTION);

/** A thread's path in such a link, `<environment>/<thread>`, each still escaped; null for no link. */
export function awakeThreadLinkPath(href: string): string | null {
  const [, environment, thread, ...rest] = LINK.exec(href)?.[1]?.split("%2F") ?? [];
  return environment && thread && rest.length === 0 ? `${environment}/${thread}` : null;
}

// As T3 Code's own links do, so a sentence's closing period never reads as part of an ID.
const escaped = (id: string) =>
  encodeURIComponent(id).replace(
    /[.!~*'()]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The thread's link on the console at `origin`, which opens the main box unless `box` is another. */
export function awakeThreadLink(
  ref: { readonly environmentId: EnvironmentId; readonly threadId: ScopedThreadRef["threadId"] },
  origin: string,
  box?: { readonly main: boolean; readonly displayName: string },
): string {
  const search = !box || box.main ? "" : `?box=${escaped(box.displayName)}`;
  return `${origin}/workspace${search}#chat=%2F${escaped(ref.environmentId)}%2F${escaped(ref.threadId)}`;
}
