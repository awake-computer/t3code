import { AWAKE_MOBILE_THEME_ID, DEFAULT_MOBILE_THEME_ID } from "../../lib/mobileTheme";
import { awakeConfig } from "./appConfig";

// Match Awake is Awake Mobile's default and its place in the list, as "T3 Code" is in T3 Code's.
const [ours, theirs] =
  awakeConfig === null
    ? ([DEFAULT_MOBILE_THEME_ID, AWAKE_MOBILE_THEME_ID] as const)
    : ([AWAKE_MOBILE_THEME_ID, DEFAULT_MOBILE_THEME_ID] as const);

/** The theme this build starts with. */
export const defaultThemeId = ours;
/** The other build's default, which Settings doesn't offer here. */
export const otherBuildsThemeId = theirs;
