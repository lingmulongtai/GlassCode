import Svg, { Circle } from "react-native-svg";

export interface AttachmentProgressRingProps {
  readonly progress: number;
  readonly size: number;
  readonly strokeWidth?: number;
  readonly trackColor?: string;
  readonly progressColor?: string;
}

/** Determinate circular progress indicator with no idle or continuously repainting animations. */
export function AttachmentProgressRing(props: AttachmentProgressRingProps) {
  const clamped = Number.isFinite(props.progress) ? Math.max(0, Math.min(1, props.progress)) : 0;
  const strokeWidth = props.strokeWidth ?? 2.5;
  const center = props.size / 2;
  const radius = Math.max(1, (props.size - strokeWidth) / 2);
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - clamped);

  return (
    <Svg width={props.size} height={props.size} viewBox={`0 0 ${props.size} ${props.size}`}>
      <Circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke={props.trackColor ?? "rgba(255, 255, 255, 0.28)"}
        strokeWidth={strokeWidth}
      />
      <Circle
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke={props.progressColor ?? "#ffffff"}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={strokeDashoffset}
        rotation={-90}
        origin={`${center}, ${center}`}
      />
    </Svg>
  );
}
