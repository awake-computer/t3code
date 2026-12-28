import { awakeConfig } from "../features/awake/appConfig";

/** The app's name as its icon shows it: "Awake" in Awake's build (FDD-0074 §6.7). */
export const APP_NAME = awakeConfig === null ? "T3 Code" : "Awake";
