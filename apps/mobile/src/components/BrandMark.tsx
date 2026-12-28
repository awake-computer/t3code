import Constants from "expo-constants";
import { Image } from "expo-image";
import { msg, T, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "./ui/AppText";
import { T3_CODE_BRAND_MARK_SOURCE } from "./brandAssets";
import { awakeConfig } from "../features/awake/appConfig";
import { AwakeMark } from "../features/awake/AwakeMark";
import { APP_NAME } from "../lib/appName";

const appVariant = Constants.expoConfig?.extra?.appVariant;
const DEFAULT_STAGE_LABEL =
  appVariant === "development"
    ? msg({ context: "app release stage badge" })`Dev`
    : appVariant === "preview"
      ? msg({ context: "app release stage badge" })`Preview`
      : null;

export function BrandMark(props: { readonly compact?: boolean; readonly stageLabel?: string }) {
  const m = useMessages();
  const compact = props.compact ?? false;
  const iconSize = compact ? 32 : 44;
  const stageLabel = props.stageLabel ?? (DEFAULT_STAGE_LABEL ? m(DEFAULT_STAGE_LABEL) : null);

  if (awakeConfig !== null) {
    return (
      <View accessible accessibilityLabel={APP_NAME} className="flex-row items-center gap-2.5">
        <AwakeMark size={iconSize} />
        <Text className="text-2xl font-t3-semibold tracking-[-0.4px] text-foreground">awake</Text>
      </View>
    );
  }

  return (
    <View className="flex-row items-center gap-3">
      <Image
        source={T3_CODE_BRAND_MARK_SOURCE}
        accessibilityIgnoresInvertColors
        style={{
          width: iconSize,
          height: iconSize,
          borderRadius: compact ? 10 : 14,
        }}
      />
      <View className="gap-1">
        <View className="flex-row items-center gap-2">
          <Text className="text-lg font-t3-bold tracking-[-0.4px] text-foreground">T3 Code</Text>
          {stageLabel ? (
            <View className="rounded-full bg-subtle px-2 py-1">
              <Text className="text-3xs font-t3-bold tracking-[1.1px] uppercase text-foreground-muted">
                {stageLabel}
              </Text>
            </View>
          ) : null}
        </View>
        {!compact ? (
          <Text className="text-xs font-medium text-foreground-muted">
            <T>Mobile control surface for your live coding environments</T>
          </Text>
        ) : null}
      </View>
    </View>
  );
}
