import Constants from "expo-constants";

import { type AwakeAppConfig, resolveAwakeConfig } from "./config";

/** This build's Awake configuration: null in T3 Code's own build. */
export const awakeConfig: AwakeAppConfig | null = resolveAwakeConfig(Constants.expoConfig?.extra);
