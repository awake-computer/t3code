import { ProviderDriverKind, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  formatProviderUpdateRequiredNotice,
  providerSettingsOfferUpdate,
} from "./providerUpdateRequiredModels.ts";

type Advisory = NonNullable<ServerProvider["versionAdvisory"]>;

const advisory = (found: Partial<Advisory>): Advisory => ({
  status: "unknown",
  currentVersion: "1.2.0",
  latestVersion: null,
  updateCommand: null,
  canUpdate: false,
  checkedAt: null,
  message: null,
  ...found,
});
const codex = (versionAdvisory: Advisory, ...names: ReadonlyArray<string>) => ({
  driver: ProviderDriverKind.make("codex"),
  versionAdvisory,
  updateRequiredModels: names.map((name, index) => ({
    slug: `model-${String(index)}`,
    name,
    minVersion: `1.${String(index + 3)}.0`,
  })),
});
const inBox = (provider: ReturnType<typeof codex>) =>
  formatProviderUpdateRequiredNotice(provider, "", undefined, undefined, true);

describe("a model that needs a newer agent, in Awake's build", () => {
  it("leaves the copy Awake installs to Awake", () => {
    expect(inBox(codex(advisory({}), "Nova"))).toBe(
      "Nova needs Codex v1.3.0 or newer. It appears here once Awake updates Codex in your box.",
    );
    expect(inBox(codex(advisory({}), "Nova", "Vega"))).toBe(
      "Nova and Vega need Codex v1.4.0 or newer. They appear here once Awake updates Codex in your box.",
    );
  });

  it("leaves a copy that can update itself to the member who put it there", () => {
    const own = codex(advisory({ canUpdate: true }), "Nova");
    expect(inBox(own)).toBe("Update the Codex CLI to v1.3.0 or newer to use Nova.");
    expect(inBox(own)).toBe(formatProviderUpdateRequiredNotice(own));
  });

  it("sends nobody to settings that have no update to run", () => {
    const offered = (found: Partial<Advisory>) =>
      providerSettingsOfferUpdate({ versionAdvisory: advisory(found) });
    expect(offered({ status: "behind_latest", canUpdate: true })).toBe(true);
    expect(offered({ status: "behind_latest" })).toBe(false);
    expect(offered({ status: "unknown", canUpdate: true })).toBe(false);
  });
});
