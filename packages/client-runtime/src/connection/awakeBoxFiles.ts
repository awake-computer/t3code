import {
  type AssetCreateUrlResult,
  type AssetResource,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts";
import { msg } from "gt-i18n";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { translatableMessage } from "../errors/translatable.ts";
import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import { AwakeBoxSessions, type AwakeBoxHeaders } from "./awakeBox.ts";
import { EnvironmentSupervisor } from "./supervisor.ts";

// T3 Code hands out a file by an address its server signs, which an image, a video or a download
// loads on its own. Awake's gateway takes no request without the phone's session and a proof of
// that one request (FDD-0074 §6.3), which nothing that loads an address by itself can send. So in
// Awake's build each address is loaded here, once, and the app's screens get the file on the phone.

/** The most the app keeps of one file: what a message's attachment may be. */
export const AWAKE_BOX_FILE_MAX_BYTES = PROVIDER_SEND_TURN_MAX_FILE_BYTES;
const FILE_TIMEOUT = Duration.minutes(5);

export interface AwakeBoxFile {
  /** What the file is: the same key and revision are the same bytes. */
  readonly key: string;
  /** Undefined when nothing says whether the bytes changed, so the file is loaded again. */
  readonly revision: string | undefined;
  /** The file's name as the box gives it, which nothing here has checked. */
  readonly name: string;
  readonly mimeType: string | undefined;
  readonly url: string;
}

/** A file the app couldn't load or keep. */
export class AwakeBoxFileError extends Schema.TaggedError<AwakeBoxFileError>()(
  "AwakeBoxFileError",
  { cause: Schema.Defect() },
) {}

/** Where the app keeps the boxes' files it shows, on this phone. */
export class AwakeBoxFiles extends Context.Service<
  AwakeBoxFiles,
  {
    /** The file's `file:` address, loaded with `headers` unless it's here already. */
    readonly keep: <E>(
      file: AwakeBoxFile,
      headers: Effect.Effect<AwakeBoxHeaders, E>,
    ) => Effect.Effect<string, E | AwakeBoxFileError>;
    /** Keeps a copy of a file this phone just uploaded, so showing it needs no download. */
    readonly adopt: (
      file: Omit<AwakeBoxFile, "url">,
      uri: string,
    ) => Effect.Effect<void, AwakeBoxFileError>;
  }
>()("@t3tools/client-runtime/connection/awakeBoxFiles") {}

/**
 * An attachment's key and revision. Its ID names bytes that never change, however a screen asks
 * for them: a send asks by the ID alone, and the thread adds the name it shows.
 */
export function awakeBoxAttachment(box: string, attachmentId: string) {
  return { key: JSON.stringify([box, "attachment", attachmentId]), revision: attachmentId };
}

/**
 * Whether the app would open the file as a page. A page keeps its address, which the gateway
 * refuses: as a file it would run without the policy the box's answer holds it to.
 */
export function opensAsPage(resource: AssetResource, name: string): boolean {
  if ("disposition" in resource && resource.disposition === "attachment") return false;
  const mimeType = "mimeType" in resource ? resource.mimeType?.toLowerCase() : undefined;
  return mimeType?.includes("html") === true || /\.(?:[sx]?html?|xht)$/i.test(name);
}

const resourceKey = (box: string, resource: AssetResource) => JSON.stringify([box, resource]);

function lastSegment(path: string): string {
  const segment = path.slice(path.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** An asset's answer with the phone's own copy in place of a box's address; any other as it is. */
export const keepAwakeBoxFile = Effect.fn("clientRuntime.awake.box.keepFile")(function* (
  resource: AssetResource,
  asset: AssetCreateUrlResult,
) {
  const files = yield* Effect.serviceOption(AwakeBoxFiles);
  const sessions = yield* Effect.serviceOption(AwakeBoxSessions);
  const supervisor = yield* EnvironmentSupervisor;
  const { target } = supervisor;
  if (
    Option.isNone(files) ||
    Option.isNone(sessions) ||
    target._tag !== "AwakeBoxConnectionTarget"
  ) {
    return asset;
  }
  const name = lastSegment(asset.relativeUrl);
  if (opensAsPage(resource, name)) return asset;
  const unavailable = () =>
    new EnvironmentRpcUnavailableError({
      environmentId: target.environmentId,
      ...translatableMessage(msg("The file could not be loaded from the box. Try again.")),
    });
  const prepared = yield* SubscriptionRef.get(supervisor.prepared);
  if (Option.isNone(prepared)) return yield* unavailable();
  const url = new URL(asset.relativeUrl, prepared.value.httpBaseUrl).toString();
  const relativeUrl = yield* files.value
    .keep(
      {
        ...(resource._tag === "attachment"
          ? awakeBoxAttachment(target.box, resource.attachmentId)
          : { key: resourceKey(target.box, resource), revision: asset.fileRevision }),
        name,
        mimeType: "mimeType" in resource ? resource.mimeType : undefined,
        url,
      },
      sessions.value.sign(target.box, { method: "GET", url }),
    )
    .pipe(Effect.timeout(FILE_TIMEOUT), Effect.mapError(unavailable));
  return { ...asset, relativeUrl };
});
