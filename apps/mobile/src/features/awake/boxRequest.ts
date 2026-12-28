import { AwakeBox, AwakeBoxFiles } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentSession } from "../../state/session";
import { awakeConfig } from "./appConfig";

/** The Awake box behind a connected environment; null in T3 Code's own build. */
function awakeBoxOf(environmentId: EnvironmentId): string | null {
  if (awakeConfig === null) return null;
  const prepared = Option.getOrNull(
    appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(environmentId)),
  );
  const authorization = prepared?.httpAuthorization;
  return authorization?._tag === "Dpop" ? (authorization.directConnection?.awakeBox ?? null) : null;
}

/** Runs with the app's own services, where Awake's are in Awake's build. */
const run = <A, E>(effect: Effect.Effect<A, E>, signal?: AbortSignal) =>
  Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) => effect.pipe(Effect.provide(context))),
    ),
    { signal },
  );

/**
 * The headers Awake's gateway asks of a request the app makes outside T3's HTTP client, as an
 * upload does (FDD-0074 §6.3). They're good for this one request, once. None for any other host.
 */
export async function awakeBoxHeaders(
  environmentId: EnvironmentId,
  request: { readonly method: "GET" | "POST"; readonly url: string },
  signal?: AbortSignal,
): Promise<Record<string, string>> {
  const box = awakeBoxOf(environmentId);
  if (box === null) return {};
  const signed = Effect.gen(function* () {
    const sessions = yield* Effect.serviceOption(AwakeBox.AwakeBoxSessions);
    return Option.isNone(sessions) ? {} : { ...(yield* sessions.value.sign(box, request)) };
  });
  return run(signed, signal);
}

/**
 * Keeps the file this phone just sent to a box, so the thread shows it without loading it back.
 * It only saves a download, so a copy that fails is let go.
 */
export async function adoptAwakeBoxAttachment(
  environmentId: EnvironmentId,
  attachment: { readonly id: string; readonly name: string; readonly mimeType: string },
  uri: string,
): Promise<void> {
  const box = awakeBoxOf(environmentId);
  if (box === null) return;
  const adopted = Effect.gen(function* () {
    const files = yield* Effect.serviceOption(AwakeBoxFiles.AwakeBoxFiles);
    if (Option.isNone(files)) return;
    yield* files.value.adopt(
      {
        ...AwakeBoxFiles.awakeBoxAttachment(box, attachment.id),
        name: attachment.name,
        mimeType: attachment.mimeType,
      },
      uri,
    );
  });
  await run(adopted).catch((error: unknown) => {
    console.warn("[awake] could not keep an uploaded file", error);
  });
}
