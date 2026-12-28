import type { AwakeBoxSummary } from "@t3tools/client-runtime/connection";
import { useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { AwakeMark } from "./AwakeMark";
import { boxWords } from "./boxWords";
import { openBoxSheet } from "./useAwakeBox";

const MAX_FONT_SCALE = 1.3;

/** The member's box at the head of the app: its name and what it's doing, which open its sheet. */
export function AwakeBoxTitle(props: {
  readonly box: AwakeBoxSummary;
  /** The screen the head is on, for a screen reader. */
  readonly screen: string;
  readonly allowFontScaling?: boolean;
  readonly marginLeft: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const { scale } = useAndroidControlSizing();
  const words = boxWords(props.box, m);
  // The row takes the width the header gives it, and the button inside only what it needs.
  return (
    <View className="min-w-0 shrink flex-row items-center" style={{ marginLeft: props.marginLeft }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.screen}. ${props.box.displayName}, ${words.state}`}
        accessibilityHint={gt`Opens your box`}
        hitSlop={8}
        onPress={() => openBoxSheet()}
        className="shrink flex-row items-center gap-2.5 active:opacity-70"
      >
        <AwakeMark size={Math.round(28 * scale)} sky={words.sky} />
        <View className="min-w-0 shrink">
          <View className="flex-row items-center gap-1.5">
            <Text
              allowFontScaling={props.allowFontScaling}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              numberOfLines={1}
              className="shrink font-t3-medium text-foreground"
              style={{ fontSize: 16 * scale, lineHeight: 20 * scale }}
            >
              {props.box.displayName}
            </Text>
            <SymbolView
              name="chevron.down"
              size={Math.round(11 * scale)}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
              weight="semibold"
            />
          </View>
          <View className="flex-row items-center gap-0.5">
            <ConnectionStatusDot state={words.dot} pulse={false} size={6} />
            <Text
              allowFontScaling={props.allowFontScaling}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              numberOfLines={1}
              className="shrink text-foreground-muted"
              style={{ fontSize: 12 * scale, lineHeight: 15 * scale }}
            >
              {words.state}
            </Text>
          </View>
        </View>
      </Pressable>
    </View>
  );
}
