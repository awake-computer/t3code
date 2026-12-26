import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type { ModelManifestData } from "./ModelManifest.ts";

/** Eight times upstream's largest list by 2026-12-25, which was 33 kB. */
export const MAX_MANIFEST_BYTES = 256 * 1024;
/** The longest name in any of upstream's lists by then had 25 characters. */
export const MAX_MODEL_NAME_LENGTH = 80;

/** Why Awake's build keeps the list it has. Safe to log: it never carries the list's own words. */
export class ModelManifestRefused extends Schema.TaggedError<ModelManifestRefused>()(
  "ModelManifestRefused",
  {
    reason: Schema.Literals([
      "too large",
      "dated ahead of the clock",
      "a model's name is too long",
    ]),
  },
) {}

const isRefused = Schema.is(ModelManifestRefused);
const decodeJsonObject = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/**
 * The list's JSON, read no further than the limit. Awake's build takes the models alone while the
 * vendors' update checks are off, so the version policies go before the schema sees them: one word
 * in them that this build doesn't know would otherwise fail the whole list, its new models too.
 */
export const readAwakeModelManifest = <E>(
  body: Stream.Stream<Uint8Array, E>,
  keepCompatibility: boolean,
) =>
  Effect.suspend(() => {
    let size = 0;
    return body.pipe(
      Stream.mapEffect((chunk) => {
        size += chunk.byteLength;
        return size > MAX_MANIFEST_BYTES
          ? Effect.fail(new ModelManifestRefused({ reason: "too large" }))
          : Effect.succeed(chunk);
      }),
      Stream.decodeText(),
      Stream.runFold(
        () => "",
        (text, chunk) => text + chunk,
      ),
      Effect.flatMap(decodeJsonObject),
      Effect.map((json): unknown => {
        if (keepCompatibility) return json;
        const { compatibility: _policies, ...models } = json;
        return models;
      }),
    );
  });

/**
 * Holds a list, fetched or kept on disk, to what Awake's build takes. One dated ahead of the clock
 * would win over every later list until its own date came, a restart or not.
 */
export function checkAwakeModelManifest(
  manifest: ModelManifestData,
  nowMs: number,
): Effect.Effect<void, ModelManifestRefused> {
  if (manifest.updatedAt !== undefined && Date.parse(manifest.updatedAt) > nowMs) {
    return Effect.fail(new ModelManifestRefused({ reason: "dated ahead of the clock" }));
  }
  const names = Object.values(manifest.providers ?? {}).flatMap((catalog) =>
    catalog.models.flatMap((model) => [model.name, model.shortName, model.subProvider]),
  );
  return names.some((name) => name !== undefined && name.length > MAX_MODEL_NAME_LENGTH)
    ? Effect.fail(new ModelManifestRefused({ reason: "a model's name is too long" }))
    : Effect.void;
}

/** Nothing else says why a box's picker lacks a new model. A list that never came is the network's. */
export const logRefusedModelManifest = (error: { readonly _tag: string }) =>
  error._tag === "HttpClientError"
    ? Effect.void
    : Effect.logWarning("Refused the model manifest it fetched.", {
        errorTag: error._tag,
        ...(isRefused(error) ? { reason: error.reason } : {}),
      });
