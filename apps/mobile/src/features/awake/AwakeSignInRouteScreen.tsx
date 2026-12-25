import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { BackHandler, Image, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useHardwareBack } from "../../lib/backHandler";
import { releaseLaunchSplashForWelcome } from "../../lib/launch-splash";
import { awakeConfig } from "./appConfig";
import { awakeSessionAtom } from "./session";
import { signInToAwake } from "./signIn";

const LOCK: AppSymbolName = { ios: "lock", android: "lock" };
const mark = require("../../../assets/awake/splash-mark.png");

type Problem = "refused" | "unavailable" | "returned";

/** Awake's sign-in (FDD-0074 §6.2): the org's own sign-in, in the system's sign-in sheet. */
export function AwakeSignInRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation<NativeStackNavigationProp<ReactNavigation.RootParamList>>();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const signedIn = useAtomValue(awakeSessionAtom, (session) => session != null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React mounts the sign-in before iOS presents it; hiding the launch splash before then shows what is under it.
  useEffect(
    () =>
      navigation.addListener("transitionEnd", (event) => {
        if (!event.data.closing) releaseLaunchSplashForWelcome();
      }),
    [navigation],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session is made outside React, by the sign-in sheet's return.
  useEffect(() => {
    if (signedIn && focused && navigation.canGoBack()) navigation.goBack();
  }, [focused, navigation, signedIn]);

  // Signed out, the app has nothing behind this screen: Back leaves the app.
  useHardwareBack(!signedIn, () => {
    BackHandler.exitApp();
    return true;
  });

  const signIn = () => {
    if (awakeConfig === null) return;
    setBusy(true);
    setProblem(null);
    void signInToAwake(awakeConfig)
      .then((outcome) => {
        if (outcome._tag === "Failed") setProblem(outcome.reason);
      })
      .catch(() => setProblem("unavailable"))
      .finally(() => setBusy(false));
  };

  const problems: Record<Problem, string> = {
    refused: gt`Awake refused that sign-in. Sign in again.`,
    unavailable: gt`Awake can't be reached right now. Try again in a moment.`,
    returned: gt`The sign-in didn't finish. Try again.`,
  };

  return (
    <View className="flex-1 bg-screen">
      <ScreenScrollView
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical={false}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "center",
          paddingTop: insets.top + 24,
          paddingBottom: Math.max(insets.bottom, 20) + 24,
          paddingHorizontal: 24,
        }}
      >
        <View className="w-full max-w-[420px] gap-3.5 self-center">
          <View className="mb-6 items-center">
            <Image
              source={mark}
              accessibilityIgnoresInvertColors
              accessible={false}
              style={{ width: 64, height: 64 }}
            />
          </View>
          <Text
            accessibilityRole="header"
            className="text-center font-t3-medium text-2xl text-foreground"
          >
            {gt`Sign in to ${{ product: "Awake" }}`}
          </Text>
          <Text className="text-center text-base text-foreground-secondary">
            {gt`Your org's own sign-in opens next.`}
          </Text>
          <View className="mt-4">
            <Button
              tone="primary"
              fullWidth
              label={gt`Continue`}
              accessibilityHint={gt`Opens your org's sign-in`}
              loading={busy}
              onPress={signIn}
            />
          </View>
          {problem === null ? null : (
            <Text accessibilityRole="alert" className="text-center text-sm text-danger-foreground">
              {problems[problem]}
            </Text>
          )}
          <View className="flex-row items-start gap-2">
            <SymbolView name={LOCK} size={14} tintColorClassName="accent-icon-muted" />
            <Text className="min-w-0 shrink text-xs text-foreground-muted">
              {gt`Your org's sign-in opens in a secure sheet from your phone's own browser. ${{ product: "Awake" }} never sees your password.`}
            </Text>
          </View>
        </View>
        <Text className="mt-10 text-center text-2xs text-foreground-muted">
          {gt`${{ product: "Awake Mobile" }} is built from ${{ product: "T3 Code" }}'s MIT-licensed source. Its licences are in Settings.`}
        </Text>
      </ScreenScrollView>
    </View>
  );
}
