import { expect, it } from "vite-plus/test";

import { sheetNeverOpened } from "./signInSheet";

const host = "app.awake.computer";

it("tells a sheet iOS refused to open from a member's Cancel", () => {
  const refused = { type: "cancel", error: `The app isn't associated with domain ${host}.` };
  expect(sheetNeverOpened({ result: refused, host, elapsedMs: 5000 })).toBe(true);
  expect(sheetNeverOpened({ result: { type: "cancel" }, host, elapsedMs: 40 })).toBe(true);

  const cancelled = { type: "cancel", error: "The operation couldn't be completed." };
  expect(sheetNeverOpened({ result: cancelled, host, elapsedMs: 2400 })).toBe(false);
});

it("leaves a sheet the app closed itself alone", () => {
  expect(sheetNeverOpened({ result: { type: "dismiss" }, host, elapsedMs: 40 })).toBe(false);
});
