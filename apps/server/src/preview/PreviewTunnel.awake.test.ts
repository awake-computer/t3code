import { describe, expect, it } from "@effect/vitest";

import { previewTunnelServes } from "./PreviewTunnel.ts";

describe("previewTunnelServes", () => {
  it("never serves in Awake's build, whatever the setting and the policy say", () => {
    const settings = { enablePreviewTunnel: true };
    expect(previewTunnelServes({ settings }, true)).toBe(false);
    expect(previewTunnelServes({ settings, managedPolicy: undefined }, true)).toBe(false);
    expect(previewTunnelServes({ settings }, false)).toBe(true);
    expect(previewTunnelServes({ settings: { enablePreviewTunnel: false } }, false)).toBe(false);
  });
});
