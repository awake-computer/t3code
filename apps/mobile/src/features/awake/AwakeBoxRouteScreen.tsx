import { useAtomValue } from "@effect/atom-react";
import {
  type AwakeBoxSummary,
  type AwakeConsole,
  awakeBoxChanging,
} from "@t3tools/client-runtime/connection";
import { useNavigation, useRoute } from "@react-navigation/native";
import * as WebBrowser from "expo-web-browser";
import { type M, msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import type { ConnectionsNewRouteScreen } from "../connection/ConnectionsNewRouteScreen";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { awakeConfig } from "./appConfig";
import { AwakeMark } from "./AwakeMark";
import { awakeBoxOptions, readAwakeBoxes } from "./boxRequest";
import { boxWords, noBoxWords, refusalWords, sinceWords, sizeWords, timeWords } from "./boxWords";
import { awakeBoxAtom, awakeBoxesAtom, chosenBoxAtom } from "./boxes";
import { useAskAwake } from "./useAwakeBox";

/**
 * The member's box: what it's doing and what they may do to it (FDD-0074 §5.2). It takes the place
 * of T3 Code's connection screens in Awake's build, where a box comes from the member's account
 * and none is paired on the phone, and of their params, which it has no use for.
 */
export const AwakeBoxRouteScreen: typeof ConnectionsNewRouteScreen = () => {
  const gt = useGT();
  const navigation = useNavigation();
  const { name } = useRoute();
  const several = (useAtomValue(awakeBoxesAtom).boxes?.length ?? 0) > 1;
  const title = several ? gt`Your boxes` : gt`Your box`;
  if (name === "SettingsEnvironments" || name === "SettingsEnvironmentNew") {
    return (
      <SettingsScreen title={title}>
        <BoxPage />
      </SettingsScreen>
    );
  }
  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar title={title} onClose={() => navigation.goBack()} />
      <BoxPage />
    </View>
  );
};

function BoxPage() {
  const insets = useSafeAreaInsets();
  const { answer } = useAtomValue(awakeBoxesAtom);
  const box = useAtomValue(awakeBoxAtom);
  const m = useMessages();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks Awake, outside React, for the boxes' state now that someone looks at it
  useEffect(() => {
    void readAwakeBoxes().catch(() => {});
  }, []);
  const missing = noBoxWords(answer, m);
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1"
      contentContainerStyle={{
        gap: 20,
        paddingHorizontal: 16,
        paddingTop: 16,
        paddingBottom: Math.max(insets.bottom, 18) + 18,
      }}
    >
      {box === null ? (
        <View className="items-center gap-2 py-6">
          <Text textRole="title" className="text-center font-t3-medium">
            {missing.title}
          </Text>
          <Text textRole="body" className="text-center text-foreground-muted">
            {missing.detail}
          </Text>
          {missing.loading ? <AppActivityIndicator colorClassName="accent-icon-muted" /> : null}
        </View>
      ) : (
        // Its own component for each box, so one's refusal or options never show on another.
        <Box key={box.name} box={box} stale={answer === "unanswered"} />
      )}
      <Boxes chosen={box?.name ?? null} />
    </ScrollView>
  );
}

function Box(props: { readonly box: AwakeBoxSummary; readonly stale: boolean }) {
  const { box } = props;
  const gt = useGT();
  const m = useMessages();
  const now = useNowMinuteMs();
  const words = boxWords(box, m);
  const { asking, refusal, ask, wake } = useAskAwake(box);
  const failed = box.phase === "wake-failed" || box.phase === "setup-failed";
  return (
    <View className="gap-5">
      <View className="items-center gap-1.5">
        <AwakeMark size={86} sky={words.sky} />
        <Text textRole="title" className="mt-2 text-center font-t3-medium">
          {box.displayName}
        </Text>
        <View className="flex-row items-center gap-1" accessibilityLiveRegion="polite">
          <ConnectionStatusDot state={words.dot} pulse={false} size={8} />
          <Text textRole="body">{sinceWords(box, words, m, now)}</Text>
          {awakeBoxChanging(box) ? (
            <View className="ml-1">
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            </View>
          ) : null}
        </View>
        {words.detail ? (
          <Text
            textRole="footnote"
            className="px-4 text-center leading-normal text-foreground-muted"
          >
            {words.detail}
          </Text>
        ) : null}
        {failed && box.supportCode ? (
          <Text textRole="footnote" selectable className="text-center text-foreground-muted">
            {gt`Support code ${{ code: box.supportCode }}`}
          </Text>
        ) : null}
        {box.size ? (
          <Text textRole="footnote" className="text-center text-foreground-muted">
            {sizeWords(box.size)}
          </Text>
        ) : null}
      </View>
      {props.stale ? (
        <Notice
          message={gt`${{ product: "Awake" }} can't be reached, so this may be out of date.`}
          icon="wifi.slash"
        />
      ) : null}
      {refusal === null ? null : <Notice tone="danger" message={refusalWords(refusal, m)} />}
      {box.canWake ? (
        <Button
          tone="primary"
          fullWidth
          label={failed ? gt`Try again` : gt`Wake`}
          accessibilityLabel={
            failed
              ? gt`Try to wake ${{ box: box.displayName }} again`
              : gt`Wake ${{ box: box.displayName }}`
          }
          loading={asking === "wake"}
          onPress={wake}
        />
      ) : null}
      {box.phase === "awake" ? <BoxActions box={box} now={now} asking={asking} ask={ask} /> : null}
    </View>
  );
}

/** What policy lets the member do to their box while it's awake, as Awake answers it. */
function useBoxOptions(box: AwakeBoxSummary): AwakeConsole.AwakeBoxOptions | null {
  const [options, setOptions] = useState<AwakeConsole.AwakeBoxOptions | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks Awake, outside React, what policy allows for the box, again with each state of the box it reports
  useEffect(() => {
    let current = true;
    void awakeBoxOptions(box)
      .catch(() => null)
      .then((answer) => {
        if (current) setOptions(answer);
      });
    return () => {
      current = false;
    };
  }, [box]);
  return options;
}

function lengthWords(minutes: number, m: M): string {
  if (minutes === 60) return m(msg("1 hour"));
  return minutes % 60 === 0
    ? m(msg`${{ hours: minutes / 60 }} hours`)
    : m(msg`${{ minutes }} minutes`);
}

function BoxActions(props: {
  readonly box: AwakeBoxSummary;
  readonly now: number;
  readonly asking: string | null;
  readonly ask: ReturnType<typeof useAskAwake>["ask"];
}) {
  const { box, asking, ask } = props;
  const gt = useGT();
  const m = useMessages();
  const options = useBoxOptions(box);
  if (options === null) return null;
  const { suspend, restart, keepAwakeMinutes } = options;
  const until = box.keepAwakeUntilEpochMs;
  const kept = until !== null && until > props.now;
  if (!suspend && !restart && !kept && keepAwakeMinutes.length === 0) return null;
  const busy = asking !== null;

  const keepAwake = (minutes: number) =>
    ask("keep-awake", (awake) => awake.keepAwake(box.name, minutes));
  return (
    <ListSection>
      {kept ? (
        <ListActionRow
          icon="sun.max"
          label={gt`Let it sleep`}
          description={gt`Kept awake until ${{ time: timeWords(until, props.now) }}, as you asked.`}
          loading={asking === "keep-awake"}
          disabled={busy}
          onPress={() => keepAwake(0)}
        />
      ) : keepAwakeMinutes.length > 0 ? (
        <ListActionRow
          icon="sun.max"
          label={gt`Keep awake`}
          description={gt`For up to ${{ length: lengthWords(Math.max(...keepAwakeMinutes), m) }}`}
          loading={asking === "keep-awake"}
          disabled={busy}
          onPress={() =>
            void Dialog.choose(
              gt`Keep ${{ box: box.displayName }} awake for`,
              keepAwakeMinutes.map((minutes) => ({
                text: lengthWords(minutes, m),
                onPress: () => keepAwake(minutes),
              })),
            )
          }
        />
      ) : null}
      {suspend ? (
        <ListActionRow
          icon="moon"
          label={gt`Put to sleep`}
          description={gt`It hibernates, as it would on its own`}
          loading={asking === "suspend"}
          disabled={busy}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Put ${{ box: box.displayName }} to sleep now?`,
              message: gt`It hibernates, as it would on its own once nobody uses it: running processes and open terminals stop, and your files stay on its disk.`,
              confirmText: gt`Put to sleep`,
              onConfirm: () => ask("suspend", (awake) => awake.suspend(box.name)),
            })
          }
        />
      ) : null}
      {restart ? (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Restart`}
          description={gt`It's back in about 2 minutes`}
          loading={asking === "restart"}
          disabled={busy}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Restart ${{ box: box.displayName }}?`,
              message: gt`Running processes and open terminals stop, and it starts again from its disk: your files stay.`,
              confirmText: gt`Restart`,
              destructive: true,
              onConfirm: () => ask("restart", (awake) => awake.restart(box.name)),
            })
          }
        />
      ) : null}
    </ListSection>
  );
}

/** The member's boxes, to choose which one the app's head names, and where to ask for another. */
function Boxes(props: { readonly chosen: string | null }) {
  const gt = useGT();
  const m = useMessages();
  const { boxes } = useAtomValue(awakeBoxesAtom);
  const consoleOrigin = awakeConfig?.consoleOrigin;
  if (boxes === null || consoleOrigin === undefined) return null;
  return (
    <ListSection title={gt`Your boxes`}>
      {boxes.map((box, index) => {
        const words = boxWords(box, m);
        const role = box.main ? gt`Main box` : box.purpose;
        return (
          <ListChoiceRow
            key={box.name}
            label={box.displayName}
            leading={<ConnectionStatusDot state={words.dot} pulse={false} size={8} />}
            description={[role, words.state].filter(Boolean).join(" · ")}
            selected={box.name === props.chosen}
            separated={index > 0}
            onPress={() => appAtomRegistry.set(chosenBoxAtom, box.name)}
          />
        );
      })}
      <ListActionRow
        icon="plus"
        label={gt`Ask for another box`}
        description={gt`Opens the console in your browser`}
        onPress={() => void WebBrowser.openBrowserAsync(`${consoleOrigin}/`)}
      />
    </ListSection>
  );
}
