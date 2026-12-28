import { useId } from "react";
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import type { BoxWords } from "./boxWords";

const STARS = [
  [61.5, 17.5],
  [79.5, 31.5],
  [67.5, 47.5],
] as const;

/**
 * Awake's mark, a sunrise window in oak, in the brand's own colors in every theme. Beside a box it
 * shows the box's hour: night while it rests, dusk with the sun low as it wakes, day once awake.
 */
export function AwakeMark(props: { readonly size: number; readonly sky?: BoxWords["sky"] }) {
  // The drawing of assets/awake/awake-mark.svg, and of the box sheet's in design/app/awake-mobile.html.
  const id = useId();
  const sky = props.sky ?? "day";
  const fill = (name: string) => `url(#${id}-${name})`;
  return (
    <Svg accessible={false} height={props.size} width={props.size} viewBox="0 0 100 100">
      <Defs>
        <ClipPath id={`${id}-window`}>
          <Rect width={100} height={100} rx={22} />
        </ClipPath>
        <LinearGradient id={`${id}-dawn`} x1="0.281" y1="-0.103" x2="0.719" y2="1.103">
          <Stop offset={0} stopColor="#f1c9a3" />
          <Stop offset={0.6} stopColor="#d9946a" />
          <Stop offset={1} stopColor="#c27a50" />
        </LinearGradient>
        <LinearGradient id={`${id}-low`} x1="0.281" y1="-0.103" x2="0.719" y2="1.103">
          <Stop offset={0} stopColor="#eba275" />
          <Stop offset={0.58} stopColor="#cf6e40" />
          <Stop offset={1} stopColor="#a84c25" />
        </LinearGradient>
        <LinearGradient id={`${id}-dusk`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} stopColor="#4a2817" />
          <Stop offset={0.58} stopColor="#74401f" />
          <Stop offset={1} stopColor="#a95f36" />
        </LinearGradient>
        <LinearGradient id={`${id}-night`} x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} stopColor="#120c09" />
          <Stop offset={0.55} stopColor="#22140d" />
          <Stop offset={1} stopColor="#3a2115" />
        </LinearGradient>
      </Defs>
      <G clipPath={fill("window")}>
        <Rect width={100} height={100} fill={sky === "day" ? "#834a2b" : fill(sky)} />
        {sky === "night" ? (
          <G fill="#f7ede3">
            {STARS.map(([x, y]) => (
              <Circle key={x} cx={x} cy={y} r={1.5} />
            ))}
            {/* A crescent: one disc less another of its size, up and to the right. */}
            <Path d="M26.9 13.1A10.5 10.5 0 1 0 35.1 31.7A10.5 10.5 0 0 1 26.9 13.1Z" />
          </G>
        ) : (
          <Circle
            cx={50}
            cy={sky === "day" ? 91 : 113}
            r={32}
            fill={fill(sky === "day" ? "dawn" : "low")}
          />
        )}
        <Rect x={18} y={66} width={64} height={7} rx={3.5} fill="#fff7ee" fillOpacity={0.9} />
      </G>
    </Svg>
  );
}
