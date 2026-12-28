import { useAtomValue } from "@effect/atom-react";
import { awakeBoxChanging } from "@t3tools/client-runtime/connection";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { AwakeMark } from "./AwakeMark";
import { boxWords, noBoxWords, refusalWords, type BoxWords } from "./boxWords";
import { awakeBoxAtom, awakeBoxesAtom } from "./boxes";
import { useAskAwake, useBoxOpening } from "./useAwakeBox";

/** What the box at the app's head is doing, in place of a screen it hasn't opened to yet. */
export function AwakeBoxState() {
  const gt = useGT();
  const m = useMessages();
  const { answer } = useAtomValue(awakeBoxesAtom);
  const box = useAtomValue(awakeBoxAtom);
  const opening = useBoxOpening(box);
  if (box === null) {
    // The mark by day is Awake's own logo, which says nothing of a box not known yet.
    return <State sky="day" {...noBoxWords(answer, m)} />;
  }
  if (box.phase !== "awake") return <BoxAtRest />;
  if (opening.step === "failed") {
    return (
      <State
        sky="day"
        title={gt`Couldn't open ${{ box: box.displayName }}`}
        detail={opening.error ?? gt`It's awake, but this phone can't connect to it.`}
        action={{ label: gt`Try again`, onPress: opening.retry }}
      />
    );
  }
  return (
    <State
      sky="day"
      title={gt`Opening ${{ box: box.displayName }}…`}
      detail={gt`Your threads are on their way.`}
      loading
    />
  );
}

/** The box's state as a card over the threads this phone kept, while the box isn't awake. */
export function AwakeBoxCard() {
  const box = useAtomValue(awakeBoxAtom);
  if (box === null || box.phase === "awake") return null;
  return (
    <View className="px-4 pt-1 pb-3">
      <BoxAtRest card />
    </View>
  );
}

/** A box that isn't awake: its state in words, and Wake where its owner's tap may wake it. */
function BoxAtRest(props: { readonly card?: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const box = useAtomValue(awakeBoxAtom);
  const { asking, refusal, wake } = useAskAwake(box);
  if (box === null) return null;
  const failed = box.phase === "wake-failed" || box.phase === "setup-failed";
  return (
    <State
      {...boxWords(box, m, props.card)}
      card={props.card}
      loading={awakeBoxChanging(box)}
      supportCode={failed ? box.supportCode : null}
      refusal={refusal === null ? null : refusalWords(refusal, m)}
      action={
        box.canWake
          ? {
              label: failed ? gt`Try again` : gt`Wake`,
              accessibilityLabel: failed
                ? gt`Try to wake ${{ box: box.displayName }} again`
                : gt`Wake ${{ box: box.displayName }}`,
              loading: asking === "wake",
              onPress: wake,
            }
          : undefined
      }
    />
  );
}

function State(props: {
  readonly sky: BoxWords["sky"];
  readonly title: string;
  readonly detail: string;
  readonly card?: boolean;
  readonly loading?: boolean;
  readonly supportCode?: string | null;
  readonly refusal?: string | null;
  readonly action?: {
    readonly label: string;
    readonly accessibilityLabel?: string;
    readonly loading?: boolean;
    readonly onPress: () => void;
  };
}) {
  const gt = useGT();
  const align = props.card ? undefined : "text-center";
  const words = (
    <View className={props.card ? "min-w-0 flex-1 gap-1" : "items-center gap-2"}>
      <Text
        textRole={props.card ? "body" : "title"}
        accessibilityRole="header"
        accessibilityLiveRegion="polite"
        className={cn("font-t3-medium text-foreground", align)}
      >
        {props.title}
      </Text>
      {props.detail ? (
        <Text
          textRole={props.card ? "footnote" : "body"}
          className={cn("leading-normal text-foreground-muted", align)}
        >
          {props.detail}
        </Text>
      ) : null}
      {props.supportCode ? (
        <Text textRole="footnote" selectable className={cn("text-foreground-muted", align)}>
          {gt`Support code ${{ code: props.supportCode }}`}
        </Text>
      ) : null}
    </View>
  );
  const refusal = props.refusal ? (
    <Text
      textRole="footnote"
      accessibilityLiveRegion="polite"
      className={cn("text-danger-foreground", align)}
    >
      {props.refusal}
    </Text>
  ) : null;
  const button = props.action ? (
    <Button tone="primary" fullWidth={props.card} {...props.action} />
  ) : null;
  const spinner = props.loading ? (
    <AppActivityIndicator colorClassName="accent-icon-muted" />
  ) : null;

  if (props.card) {
    return (
      <View className="gap-3 rounded-2xl border border-border bg-card p-4">
        <View className="flex-row items-center gap-3">
          <AwakeMark size={44} sky={props.sky} />
          {words}
          {spinner}
        </View>
        {refusal}
        {button}
      </View>
    );
  }
  return (
    <View className="items-center gap-5 px-6 py-8">
      <AwakeMark size={72} sky={props.sky} />
      {words}
      {refusal}
      {spinner}
      {/* The button hugs its label, so the row it sits in is what centers it. */}
      {button ? <View>{button}</View> : null}
    </View>
  );
}
