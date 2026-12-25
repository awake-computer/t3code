import { describe, expect, it } from "vite-plus/test";

import { forgetEnds, liveToken, sessionFromStore, storedSession } from "./sessionRecord";

const session = { token: "cs_1.secret", expiresAtEpochMs: 2_000 };

describe("the Awake session's record", () => {
  it("keeps a session until its end", () => {
    const raw = storedSession(session);
    expect(sessionFromStore(raw, 1_999)).toEqual(session);
    expect(sessionFromStore(raw, 2_000)).toBeNull();
    expect(liveToken(session, 1_999)).toBe("cs_1.secret");
    expect(liveToken(session, 2_000)).toBeNull();
  });

  it("reads nothing from an empty or damaged keychain entry", () => {
    expect(sessionFromStore(null, 0)).toBeNull();
    expect(sessionFromStore("{", 0)).toBeNull();
    expect(sessionFromStore('{"token":"","expiresAtEpochMs":9}', 0)).toBeNull();
    expect(liveToken(null, 0)).toBeNull();
    expect(liveToken(undefined, 0)).toBeNull();
  });

  it("ends only the session a refusal names", () => {
    expect(forgetEnds(session)).toBe(true);
    expect(forgetEnds(session, "cs_1.secret")).toBe(true);
    expect(forgetEnds(session, "cs_0.older")).toBe(false);
    expect(forgetEnds(null)).toBe(false);
  });
});
