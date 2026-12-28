import { AWAKE_MOBILE_THEME_ID, DEFAULT_MOBILE_THEME_ID } from "../../lib/mobileTheme";
import { awakeConfig } from "./appConfig";

// Match Awake is Awake Mobile's default and its place in the list, as "T3 Code" is in T3 Code's.
const [ours, theirs] =
  awakeConfig === null
    ? ([DEFAULT_MOBILE_THEME_ID, AWAKE_MOBILE_THEME_ID] as const)
    : ([AWAKE_MOBILE_THEME_ID, DEFAULT_MOBILE_THEME_ID] as const);

/** The theme this build starts with. */
export const defaultThemeId = ours;
/** The themes Settings doesn't offer: the other build's default, and T3 Chat's in Awake's. */
export const otherBuildsThemeIds: ReadonlySet<string> = new Set(
  awakeConfig === null ? [theirs] : [theirs, "t3-chat"],
);
