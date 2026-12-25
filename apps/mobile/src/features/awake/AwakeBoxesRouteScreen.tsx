import { useGT } from "gt-react-native";
import * as WebBrowser from "expo-web-browser";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import type { ConnectionsNewRouteScreen } from "../connection/ConnectionsNewRouteScreen";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { awakeConfig } from "./appConfig";

/**
 * Awake's build in place of T3 Code's pairing: a box isn't added on the phone. Each box the member
 * has comes from their Awake account, and the console is where they ask for another. It takes the
 * pairing routes' place, and their params, which it has no use for.
 */
export const AwakeBoxesRouteScreen: typeof ConnectionsNewRouteScreen = () => {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const consoleOrigin = awakeConfig?.consoleOrigin;
  return (
    <SettingsScreen title={gt`Your boxes`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 16,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <View className="gap-3 rounded-2xl bg-grouped-card px-5 py-6">
          <Text className="text-lg font-t3-bold text-foreground">
            {gt`Your boxes come from ${{ product: "Awake" }}`}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt`Each box your org gives you appears in this app on its own, with the state ${{ product: "Awake" }} reports for it. There's nothing to pair or scan.`}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {gt`To ask for another box, open the console.`}
          </Text>
          {consoleOrigin === undefined ? null : (
            <View className="mt-2">
              <Button
                tone="primary"
                label={gt`Open the console`}
                accessibilityHint={gt`Opens ${{ product: "Awake" }}'s console in your browser`}
                onPress={() => void WebBrowser.openBrowserAsync(`${consoleOrigin}/`)}
              />
            </View>
          )}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
};
