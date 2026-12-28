import { useId } from "react";
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Rect, Stop } from "react-native-svg";

/** Awake's mark, a sunrise window in oak, in the brand's own colors in every theme. */
export function AwakeMark(props: { readonly size: number }) {
  // The drawing of assets/awake/awake-mark.svg.
  const id = useId();
  const window = `${id}-window`;
  const dawn = `${id}-dawn`;
  return (
    <Svg accessible={false} height={props.size} width={props.size} viewBox="0 0 100 100">
      <Defs>
        <ClipPath id={window}>
          <Rect width={100} height={100} rx={22} />
        </ClipPath>
        <LinearGradient id={dawn} x1="0.281" y1="-0.103" x2="0.719" y2="1.103">
          <Stop offset={0} stopColor="#f1c9a3" />
          <Stop offset={0.6} stopColor="#d9946a" />
          <Stop offset={1} stopColor="#c27a50" />
        </LinearGradient>
      </Defs>
      <G clipPath={`url(#${window})`}>
        <Rect width={100} height={100} fill="#834a2b" />
        <Circle cx={50} cy={91} r={32} fill={`url(#${dawn})`} />
        <Rect x={18} y={66} width={64} height={7} rx={3.5} fill="#fff7ee" fillOpacity={0.9} />
      </G>
    </Svg>
  );
}
