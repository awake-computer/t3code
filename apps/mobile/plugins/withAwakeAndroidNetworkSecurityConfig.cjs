const fs = require("node:fs");
const path = require("node:path");
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");

// Awake Mobile's in place of withAndroidNetworkSecurityConfig.cjs (FDD-0074 §5.2): HTTPS alone, as
// App Transport Security is on iOS, since everything goes to Awake. Certificates a device's owner or
// MDM installed are trusted, as iOS trusts a profile's root, for an enterprise's TLS proxy.
const NETWORK_SECURITY_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

module.exports = function withAwakeAndroidNetworkSecurityConfig(config) {
  const withManifest = withAndroidManifest(config, (nextConfig) => {
    const application = nextConfig.modResults.manifest.application?.[0];
    if (application == null) {
      throw new Error(
        "AndroidManifest.xml has no application element to give a network security config.",
      );
    }
    application.$ ??= {};
    application.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    application.$["android:usesCleartextTraffic"] = "false";
    return nextConfig;
  });
  return withDangerousMod(withManifest, [
    "android",
    async (nextConfig) => {
      const xmlDir = path.join(
        nextConfig.modRequest.platformProjectRoot,
        "app",
        "src",
        "main",
        "res",
        "xml",
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, "network_security_config.xml"), NETWORK_SECURITY_CONFIG);
      return nextConfig;
    },
  ]);
};
