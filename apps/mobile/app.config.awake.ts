import type { ExpoConfig } from "expo/config";

// Awake Mobile's build (FDD-0074 §6.7, §6.9), when T3CODE_DISTRIBUTION is "awake": Awake's name, IDs,
// project and icons; nothing of T3 Connect, Clerk, the relay or traces, which reach past Awake's
// gateway; no widgets, which show a box's words outside the app; ATS on; no T3 OTA updates. All of
// it lives here, so a sync carries app.config.ts as upstream has it.

type Env = Readonly<Record<string, string | undefined>>;
type Plugin = NonNullable<ExpoConfig["plugins"]>[number];
type AppVariant = "development" | "preview" | "production";

/** The value of T3CODE_DISTRIBUTION that builds Awake Mobile. */
const AWAKE_DISTRIBUTION = "awake";

/** Awake's EAS project, @gad-systems/awake (FDD-0074 §6.9). */
export const AWAKE_EAS_PROJECT_ID = "de171357-8c4d-4910-b61c-0a0129366ba2";
const AWAKE_EAS_OWNER = "gad-systems";
const AWAKE_EAS_SLUG = "awake";

/**
 * The consoles a build may sign in to, by AWAKE_CONSOLE_HOST: live's, the default, or dev's. A
 * build has one, whose /m/auth/done only Awake Mobile claims (FDD-0074 §6.2).
 */
const AWAKE_CONSOLE_HOSTS = ["app.awake.computer", "app.dev.awake.computer"] as const;
const AWAKE_SIGN_IN_RETURN_PATH = "/m/auth/done";

const VARIANTS = {
  development: { name: "Awake Dev", id: "computer.awake.mobile.dev", scheme: "awake-dev" },
  preview: { name: "Awake Preview", id: "computer.awake.mobile.preview", scheme: "awake-preview" },
  production: { name: "Awake", id: "computer.awake.mobile", scheme: "awake" },
} as const satisfies Record<AppVariant, { name: string; id: string; scheme: string }>;

// Paper and Soft dark, the canvases of assets/awake/awake-theme.json.
const PAPER_CANVAS = "#f5f4f2";
const SOFT_DARK_CANVAS = "#262626";
const AWAKE_ACCENT = "#834a2b";

const ASSETS = {
  icon: "./assets/awake/ios-icon-1024.png",
  androidForeground: "./assets/awake/android-icon-foreground.png",
  androidMonochrome: "./assets/awake/android-icon-monochrome.png",
  notification: "./assets/awake/android-notification-icon.png",
  splash: "./assets/awake/splash-mark.png",
} as const;

// What T3 Code's build reads from the environment that would reach a service of T3's. An Awake
// build with any of them set is refused rather than built: it would otherwise ship T3 Connect.
const REFUSED_ENV = [
  "T3CODE_RELAY_URL",
  "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "EXPO_PUBLIC_CLERK_JWT_TEMPLATE",
  "EXPO_PUBLIC_OTLP_TRACES_TOKEN",
  "T3CODE_IOS_PERSONAL_TEAM",
  "T3CODE_ANDROID_GOOGLE_SERVICES_FILE",
] as const;

// Plugins Awake's build leaves out: Clerk's sign-in, and the widgets with their Live Activities and
// the asset they draw from.
const DROPPED_PLUGINS = new Set([
  "@clerk/expo",
  "expo-widgets",
  "./plugins/withWidgetLogoAsset.cjs",
]);

const APPLE_TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/;

/**
 * Returns config as Awake Mobile's build when env asks for it, and config itself otherwise. It
 * throws on an Awake build that would carry a service of T3's, a console that isn't Awake's, or an
 * Apple team ID that isn't one.
 */
export function withAwakeDistribution(config: ExpoConfig, env: Env): ExpoConfig {
  const distribution = env.T3CODE_DISTRIBUTION;
  if (distribution === undefined || distribution === "") return config;
  if (distribution !== AWAKE_DISTRIBUTION) {
    throw new Error(`T3CODE_DISTRIBUTION must be "${AWAKE_DISTRIBUTION}" or unset.`);
  }
  const refused = REFUSED_ENV.filter((name) => (env[name] ?? "").trim() !== "");
  if (refused.length > 0) {
    throw new Error(`Awake's build refuses ${refused.join(", ")}: each reaches a service of T3's.`);
  }
  const teamId = env.AWAKE_APPLE_TEAM_ID?.trim();
  if (teamId && !APPLE_TEAM_ID_PATTERN.test(teamId)) {
    throw new Error("AWAKE_APPLE_TEAM_ID must be Apple's ten-character team ID.");
  }
  const consoleHost = env.AWAKE_CONSOLE_HOST?.trim() || AWAKE_CONSOLE_HOSTS[0];
  if (!AWAKE_CONSOLE_HOSTS.some((host) => host === consoleHost)) {
    throw new Error(`AWAKE_CONSOLE_HOST must be ${AWAKE_CONSOLE_HOSTS.join(" or ")}.`);
  }
  const variant = VARIANTS[(config.extra?.appVariant as AppVariant | undefined) ?? "production"];
  const { NSAllowsArbitraryLoads: _ats, ...ats } =
    (config.ios?.infoPlist?.NSAppTransportSecurity as Record<string, unknown> | undefined) ?? {};
  const {
    NSLocalNetworkUsageDescription: _localNetwork,
    NSAppTransportSecurity: _transport,
    ...infoPlist
  } = config.ios?.infoPlist ?? {};
  const { appleTeamId: _t3Team, ...ios } = config.ios ?? {};
  const {
    googleServicesFile: _googleServices,
    intentFilters: _t3Links,
    ...android
  } = config.android ?? {};

  return {
    ...config,
    name: variant.name,
    slug: AWAKE_EAS_SLUG,
    owner: AWAKE_EAS_OWNER,
    scheme: variant.scheme,
    icon: ASSETS.icon,
    updates: {
      ...config.updates,
      enabled: false,
      url: `https://u.expo.dev/${AWAKE_EAS_PROJECT_ID}`,
    },
    ios: {
      ...ios,
      icon: ASSETS.icon,
      bundleIdentifier: variant.id,
      ...(teamId ? { appleTeamId: teamId } : {}),
      // The sign-in sheet takes its https return only from a domain that vouches for the app under
      // webcredentials; applinks opens the app when the link is followed anywhere else.
      associatedDomains: [`applinks:${consoleHost}`, `webcredentials:${consoleHost}`],
      entitlements: {
        ...config.ios?.entitlements,
        "keychain-access-groups": [`$(AppIdentifierPrefix)${variant.id}`],
      },
      infoPlist: {
        ...infoPlist,
        ...(Object.keys(ats).length > 0 ? { NSAppTransportSecurity: ats } : {}),
        NSPhotoLibraryAddUsageDescription:
          "Allow Awake to save images and videos to your photo library.",
      },
    },
    android: {
      ...android,
      icon: ASSETS.icon,
      package: variant.id,
      adaptiveIcon: {
        backgroundColor: AWAKE_ACCENT,
        foregroundImage: ASSETS.androidForeground,
        monochromeImage: ASSETS.androidMonochrome,
      },
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [{ scheme: "https", host: consoleHost, pathPrefix: AWAKE_SIGN_IN_RETURN_PATH }],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    web: { ...config.web, favicon: ASSETS.icon },
    plugins: (config.plugins ?? []).flatMap((plugin) => awakePlugin(plugin, variant.id)),
    extra: {
      ...withoutT3Services(config.extra ?? {}),
      distribution: AWAKE_DISTRIBUTION,
      awake: { consoleOrigin: `https://${consoleHost}` },
      eas: { projectId: AWAKE_EAS_PROJECT_ID, observe: { endpointUrl: "https://observe.invalid" } },
    },
  };
}

function pluginName(plugin: Plugin): string | undefined {
  if (typeof plugin === "string") return plugin;
  return Array.isArray(plugin) && typeof plugin[0] === "string" ? plugin[0] : undefined;
}

function pluginOptions(plugin: Plugin): Record<string, unknown> {
  return Array.isArray(plugin) && typeof plugin[1] === "object" && plugin[1] !== null
    ? (plugin[1] as Record<string, unknown>)
    : {};
}

const MICROPHONE = "Allow Awake to use your microphone for voice input and video recording.";

/** Each plugin as Awake's build takes it: dropped, given Awake's words and assets, or as it is. */
function awakePlugin(plugin: Plugin, appId: string): Plugin[] {
  const name = pluginName(plugin);
  if (name !== undefined && DROPPED_PLUGINS.has(name)) return [];
  const options = pluginOptions(plugin);
  switch (name) {
    case "./plugins/withAndroidNetworkSecurityConfig.cjs":
      return ["./plugins/withAwakeAndroidNetworkSecurityConfig.cjs"];
    case "expo-sharing":
      return [
        [
          name,
          {
            ...options,
            ios: {
              ...(options.ios as Record<string, unknown>),
              extensionBundleIdentifier: `${appId}.sharing`,
              appGroupId: `group.${appId}`,
            },
          },
        ],
      ];
    case "expo-notifications":
      return [[name, { ...options, icon: ASSETS.notification, color: AWAKE_ACCENT }]];
    case "expo-quick-actions":
      return [
        [
          name,
          {
            androidIcons: {
              shortcut_icon: {
                foregroundImage: ASSETS.androidForeground,
                backgroundColor: AWAKE_ACCENT,
              },
            },
          },
        ],
      ];
    case "expo-audio":
      return [[name, { ...options, microphonePermission: MICROPHONE }]];
    case "expo-camera":
      // No pairing QR codes to scan in Awake's build, so the camera only captures.
      return [
        [
          name,
          {
            ...options,
            cameraPermission:
              "Allow Awake to use your camera to capture photos and videos to attach.",
            microphonePermission: MICROPHONE,
            barcodeScannerEnabled: false,
          },
        ],
      ];
    case "expo-image-picker":
      return [[name, { ...options, microphonePermission: MICROPHONE }]];
    case "expo-splash-screen":
      // Awake's mark on its canvas, in place of the first frame of T3 Code's welcome film.
      return [
        [
          name,
          {
            image: ASSETS.splash,
            imageWidth: 120,
            resizeMode: "contain",
            backgroundColor: PAPER_CANVAS,
            dark: { image: ASSETS.splash, backgroundColor: SOFT_DARK_CANVAS },
          },
        ],
      ];
    default:
      return [plugin];
  }
}

/** extra without what points at T3's services: the relay, Clerk and the traces' ingest. */
function withoutT3Services(extra: Record<string, unknown>): Record<string, unknown> {
  const kept = Object.fromEntries(
    Object.entries(extra).filter(([key]) => !key.startsWith("EXPO_PUBLIC_CLERK_")),
  );
  return {
    ...kept,
    relay: { url: null },
    clerk: { publishableKey: null, jwtTemplate: null },
    observability: { tracesUrl: null, tracesDataset: null, tracesToken: null },
  };
}
