import { describe, expect, it } from "vite-plus/test";

import {
  AWAKE_MOBILE_THEME_ID,
  getMobileThemeVariables,
  resolveMobileThemeIds,
  themeColorContrastRatio,
} from "../../lib/mobileTheme";
import { readGeneratedMobileThemeVariables } from "../../lib/mobileTheme.test-support";
import { getMobileThemeRuntimeVariables } from "../../lib/mobileThemeVariables";

it("starts on Match Awake, and keeps a theme the member picked", () => {
  expect(resolveMobileThemeIds({}, AWAKE_MOBILE_THEME_ID)).toEqual({
    light: "awake",
    dark: "awake",
  });
  expect(resolveMobileThemeIds({ darkThemeId: "ocean" }, AWAKE_MOBILE_THEME_ID)).toEqual({
    light: "awake",
    dark: "ocean",
  });
});

describe.each([
  ["light", "#f5f4f2", "#8f4f2a"],
  ["dark", "#262626", "#d3a07a"],
] as const)("Awake's palette, %s", (appearance, ground, link) => {
  const variables = getMobileThemeVariables(AWAKE_MOBILE_THEME_ID, appearance);

  it("has Awake's ground, oak buttons and link ink, in the stylesheet too", () => {
    expect(variables).toMatchObject({
      "--color-screen": ground,
      "--color-primary": "#834a2b",
      "--color-primary-foreground": "#fff7ee",
      "--color-primary-text": link,
      "--color-md-link": link,
    });
    expect(readGeneratedMobileThemeVariables(`awake-${appearance}`)).toEqual(variables);
  });

  it.each(["ios", "android"])("keeps its text readable on %s", (platform) => {
    const v = getMobileThemeRuntimeVariables(AWAKE_MOBILE_THEME_ID, appearance, platform);
    const pairs = [
      ["--color-primary-foreground", "--color-primary"],
      ["--color-thread-selected-foreground", "--color-thread-selected"],
      ["--color-user-bubble-foreground", "--color-user-bubble"],
      ...(["--color-screen", "--color-grouped-card", "--color-sheet-solid"] as const).flatMap(
        (surface) =>
          (
            [
              "--color-foreground",
              "--color-foreground-secondary",
              "--color-foreground-muted",
              "--color-placeholder",
              "--color-primary-text",
              "--color-danger-foreground",
            ] as const
          ).map((ink) => [ink, surface] as const),
      ),
    ] as const;
    for (const [ink, surface] of pairs) {
      expect(themeColorContrastRatio(v[ink], v[surface]), `${ink} on ${surface}`).toBeGreaterThan(
        4.5,
      );
    }
  });
});
