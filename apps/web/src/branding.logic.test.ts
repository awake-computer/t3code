import { msg } from "gt-react";
import { describe, expect, it } from "vite-plus/test";

import { awakeDocumentTitle, resolvingAppName, withAppName } from "./branding.logic";
import { m } from "./i18n/messages";

describe("awakeDocumentTitle", () => {
  const app = "Awake Chat";

  it("leads with the open thread, then the box, then names the app alone", () => {
    expect(awakeDocumentTitle({ thread: "Fix the flaky test", box: "payments-api", app })).toBe(
      "Fix the flaky test · Awake Chat",
    );
    expect(awakeDocumentTitle({ thread: undefined, box: "payments-api", app })).toBe(
      "payments-api · Awake Chat",
    );
    expect(awakeDocumentTitle({ thread: "  ", box: "payments-api", app })).toBe(
      "payments-api · Awake Chat",
    );
    expect(awakeDocumentTitle({ thread: undefined, box: undefined, app })).toBe("Awake Chat");
  });
});

describe("the app's name in T3 Code's own words", () => {
  it("names the app where they name T3 Code, and leaves T3 Connect, the relay, as it is", () => {
    expect(withAppName("T3 Code on george-alonge did not answer", "Awake Chat")).toBe(
      "Awake Chat on george-alonge did not answer",
    );
    expect(withAppName("Wait a moment. T3 Code retries on its own.", "Awake Chat")).toBe(
      "Wait a moment. Awake Chat retries on its own.",
    );
    expect(withAppName("This device can't reach T3 Connect", "Awake Chat")).toBe(
      "This device can't reach T3 Connect",
    );
  });

  it("resolves the connection diagnosis's words first, then names the app", () => {
    const resolve = resolvingAppName(m, "Awake Chat");
    expect(resolve(msg("T3 Code on {host} did not answer", { host: "george-alonge" }))).toBe(
      "Awake Chat on george-alonge did not answer",
    );
    expect(resolve(msg("{host} runs an older T3 Code", { host: "george-alonge" }))).toBe(
      "george-alonge runs an older Awake Chat",
    );
    expect(resolve(undefined)).toBeUndefined();
  });
});
