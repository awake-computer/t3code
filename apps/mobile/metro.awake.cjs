const path = require("node:path");

// Awake's build says Awake where T3 Code's words name T3 Code (FDD-0074 §6.7). Every message goes
// through GT, so the app's and the packages' own imports of it get gtNamed.ts, which renders with
// GT and renames what it rendered. gt-react-native exports all the packages use of gt-i18n.
const NAMED = path.join(__dirname, "src/features/awake/gtNamed.ts");
const GT = new Set(["gt-react-native", "gt-i18n"]);

/** Metro's config as Awake's build takes it; any other build's is returned as it is. */
function withAwakeNames(config, env = process.env) {
  if (env.T3CODE_DISTRIBUTION !== "awake") return config;
  const upstream = config.resolver?.resolveRequest;
  return {
    ...config,
    resolver: {
      ...config.resolver,
      resolveRequest: (context, moduleName, platform) => {
        const origin = context.originModulePath;
        if (GT.has(moduleName) && origin !== NAMED && !/[/\\]node_modules[/\\]/.test(origin)) {
          return { type: "sourceFile", filePath: NAMED };
        }
        return (upstream ?? context.resolveRequest)(context, moduleName, platform);
      },
    },
  };
}

module.exports = { withAwakeNames };
