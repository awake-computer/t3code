import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Awake's build of the app (FDD-0074 §6.7), as app.config.awake.ts sets it in the app's extra. */
export interface AwakeAppConfig {
  /** Awake's console, which signs the member in and lists their boxes. */
  readonly consoleOrigin: string;
}

const decodeExtra = Schema.decodeUnknownOption(
  Schema.Struct({
    distribution: Schema.Literal("awake"),
    awake: Schema.Struct({ consoleOrigin: Schema.String }),
  }),
);

/** Awake's configuration, or null for T3 Code's own build; an origin that isn't https is none. */
export function resolveAwakeConfig(extra: unknown): AwakeAppConfig | null {
  const decoded = Option.getOrUndefined(decodeExtra(extra));
  if (decoded === undefined || !URL.canParse(decoded.awake.consoleOrigin)) return null;
  const url = new URL(decoded.awake.consoleOrigin);
  return url.protocol === "https:" ? { consoleOrigin: url.origin } : null;
}
