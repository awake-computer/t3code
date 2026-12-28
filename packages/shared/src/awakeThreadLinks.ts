import type { ScopedThreadRef } from "@t3tools/contracts";

// Awake's web address for a thread: its console's workspace on the Chat tab, with the thread's own
// path in the fragment, which no server sees (wakebox's web/apps/console/src/chatapp/link.ts).
const SEGMENT = String.raw`[A-Za-z0-9_%-]+(?:\.+[A-Za-z0-9_%-]+)*`;
const PAGE = String.raw`\/workspace(?:\?box=${SEGMENT})?#chat=`;
const LINK = new RegExp(String.raw`^https?:\/\/[^/?#]+${PAGE}(%2F${SEGMENT})$`);
const CONSOLES = ["https://app.awake.computer", "https://app.dev.awake.computer"];

/** The source of a pattern for such a link, live's or dev's, for threadLinks.ts to find in text. */
export const AWAKE_THREAD_LINK = String.raw`https:\/\/app(?:\.dev)?\.awake\.computer${PAGE}%2F${SEGMENT}`;

export const mentionsAwakeThread = (text: string) => text.includes(".awake.computer/workspace");

const originOf = (href: string) => (URL.canParse(href) ? new URL(href).origin : null);

/**
 * A thread's path in such a link, `<environment>/<thread>`, each still escaped; null for no link.
 * Awake's own consoles write them, and those at `origins`, as a self-hosted one's.
 */
export function awakeThreadLinkPath(
  href: string,
  origins: ReadonlyArray<string> = [],
): string | null {
  const [, environment, thread, ...rest] = LINK.exec(href)?.[1]?.split("%2F") ?? [];
  if (!environment || !thread || rest.length > 0) return null;
  const origin = originOf(href);
  return origin !== null && (CONSOLES.includes(origin) || origins.map(originOf).includes(origin))
    ? `${environment}/${thread}`
    : null;
}

// As T3 Code's own links do, so a sentence's closing period never reads as part of an ID.
const escaped = (id: string) =>
  encodeURIComponent(id).replace(
    /[.!~*'()]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** A box's workspace on the console at `origin`: with no name, the box that browser last opened. */
export const awakeWorkspace = (origin: string, box?: string) =>
  `${origin}/workspace${box ? `?box=${escaped(box)}` : ""}`;

export const isAwakeWorkspace = (href: string) =>
  URL.canParse(href) && new URL(href).pathname === "/workspace";

/** The thread's link in a workspace, as awakeWorkspace names it. */
export const awakeThreadLink = (ref: ScopedThreadRef, workspace: string) =>
  `${workspace}#chat=%2F${escaped(ref.environmentId)}%2F${escaped(ref.threadId)}`;
