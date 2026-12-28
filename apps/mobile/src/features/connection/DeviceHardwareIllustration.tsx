import { useId } from "react";
import { View } from "react-native";
import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import type { ResolvedDeviceHardwareIconId } from "./machineFleetModel";

export function DeviceHardwareIllustration(props: {
  readonly kind: ResolvedDeviceHardwareIconId;
  readonly size?: number;
  readonly connected?: boolean;
  readonly isDark?: boolean;
}) {
  const size = props.size ?? 84;
  const connected = props.connected ?? true;
  const isDark = props.isDark ?? true;
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, "");

  const metalLight = isDark ? "#E5E7EB" : "#F3F4F6";
  const metalMid = isDark ? "#B4BAC5" : "#CBD2DC";
  const metalDark = isDark ? "#6E7685" : "#8B95A5";
  const chassisDarkTop = isDark ? "#333A48" : "#465063";
  const chassisDarkBottom = isDark ? "#191E28" : "#252D3C";
  const screenTop = connected ? "#23539D" : isDark ? "#1E2430" : "#334155";
  const screenMid = connected ? "#4C3B96" : isDark ? "#151922" : "#1E293B";
  const screenBottom = connected ? "#14233F" : isDark ? "#0E1118" : "#0F172A";
  const accentGlow = connected ? "#60A5FA" : "#64748B";
  const ledColor = connected ? "#34D399" : "#6B7280";

  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Svg width={size} height={size} viewBox="0 0 120 120">
        <Defs>
          <LinearGradient id={`${uid}-metal`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor={metalLight} />
            <Stop offset="52%" stopColor={metalMid} />
            <Stop offset="100%" stopColor={metalDark} />
          </LinearGradient>
          <LinearGradient id={`${uid}-metal-v`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={metalLight} />
            <Stop offset="58%" stopColor={metalMid} />
            <Stop offset="100%" stopColor={metalDark} />
          </LinearGradient>
          <LinearGradient id={`${uid}-dark`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor={chassisDarkTop} />
            <Stop offset="100%" stopColor={chassisDarkBottom} />
          </LinearGradient>
          <LinearGradient id={`${uid}-screen`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor={screenTop} />
            <Stop offset="55%" stopColor={screenMid} />
            <Stop offset="100%" stopColor={screenBottom} />
          </LinearGradient>
          <LinearGradient id={`${uid}-glow`} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor="#93C5FD" stopOpacity={connected ? "0.52" : "0.14"} />
            <Stop offset="100%" stopColor="#C084FC" stopOpacity={connected ? "0.16" : "0.04"} />
          </LinearGradient>
        </Defs>

        {props.kind === "macStudio" ? (
          <>
            <Ellipse cx="60" cy="96" rx="34" ry="7" fill="rgba(0,0,0,0.34)" />
            <Rect x="29" y="88" width="62" height="7" rx="3.5" fill="#1F242E" />
            <Rect
              x="22"
              y="32"
              width="76"
              height="60"
              rx="15"
              fill={`url(#${uid}-metal)`}
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.2"
            />
            <Rect x="24" y="33.5" width="72" height="10" rx="5" fill="rgba(255,255,255,0.28)" />
            <Rect x="36" y="75" width="7" height="3.2" rx="1.6" fill="#2A303C" />
            <Rect x="46" y="75" width="7" height="3.2" rx="1.6" fill="#2A303C" />
            <Rect x="58" y="75.2" width="16" height="2.8" rx="1.4" fill="#2A303C" />
            <Circle cx="86" cy="76.5" r="2.1" fill={ledColor} />
          </>
        ) : props.kind === "macMini" ? (
          <>
            <Ellipse cx="60" cy="86" rx="37" ry="6.5" fill="rgba(0,0,0,0.34)" />
            <Rect x="28" y="78" width="64" height="6" rx="3" fill="#1E232D" />
            <Rect
              x="18"
              y="52"
              width="84"
              height="28"
              rx="10"
              fill={`url(#${uid}-metal)`}
              stroke="rgba(255,255,255,0.45)"
              strokeWidth="1.2"
            />
            <Rect x="21" y="53.5" width="78" height="6" rx="3" fill="rgba(255,255,255,0.3)" />
            <Rect x="33" y="68" width="5.5" height="2.6" rx="1.3" fill="#2A303C" />
            <Rect x="41.5" y="68" width="5.5" height="2.6" rx="1.3" fill="#2A303C" />
            <Circle cx="88" cy="69.2" r="2.1" fill={ledColor} />
          </>
        ) : props.kind === "macbook" ? (
          <>
            <Ellipse cx="60" cy="95" rx="46" ry="6" fill="rgba(0,0,0,0.34)" />
            <Rect
              x="21"
              y="26"
              width="78"
              height="55"
              rx="6.5"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.28)"
              strokeWidth="1.2"
            />
            <Rect x="25.5" y="30.5" width="69" height="46" rx="3.5" fill={`url(#${uid}-screen)`} />
            <Path d="M25.5 64 Q52 46 94.5 54 L94.5 76.5 L25.5 76.5 Z" fill={`url(#${uid}-glow)`} />
            <Rect x="54" y="30.5" width="12" height="3.2" rx="1.6" fill="#0B0F17" />
            <Path
              d="M11 82.5 H109 C110 82.5 110.5 85 107.5 87.5 C105.5 89 102 89.5 98 89.5 H22 C18 89.5 14.5 89 12.5 87.5 C9.5 85 10 82.5 11 82.5 Z"
              fill={`url(#${uid}-metal-v)`}
              stroke="rgba(255,255,255,0.36)"
              strokeWidth="0.9"
            />
            <Rect x="50" y="82.5" width="20" height="2.4" rx="1.2" fill="rgba(17,24,39,0.4)" />
          </>
        ) : props.kind === "imac" ? (
          <>
            <Ellipse cx="60" cy="100" rx="28" ry="5" fill="rgba(0,0,0,0.32)" />
            <Path d="M51 82 H69 L72 98 H48 Z" fill={`url(#${uid}-metal-v)`} />
            <Rect x="42" y="96" width="36" height="4" rx="2" fill={`url(#${uid}-metal)`} />
            <Rect
              x="16"
              y="21"
              width="88"
              height="62"
              rx="8"
              fill={`url(#${uid}-metal-v)`}
              stroke="rgba(255,255,255,0.42)"
              strokeWidth="1.2"
            />
            <Rect x="19" y="24" width="82" height="47" rx="4.5" fill={`url(#${uid}-dark)`} />
            <Rect x="21.5" y="26.5" width="77" height="42" rx="3" fill={`url(#${uid}-screen)`} />
            <Path d="M21.5 58 Q54 40 98.5 49 L98.5 68.5 L21.5 68.5 Z" fill={`url(#${uid}-glow)`} />
            <Circle cx="60" cy="76.5" r="2.2" fill={connected ? accentGlow : "#64748B"} />
          </>
        ) : props.kind === "windowsLaptop" ? (
          <>
            <Ellipse cx="60" cy="95" rx="46" ry="6" fill="rgba(0,0,0,0.36)" />
            <Rect
              x="21"
              y="26"
              width="78"
              height="55"
              rx="5"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="1.2"
            />
            <Rect x="25" y="30" width="70" height="47" rx="2.5" fill={`url(#${uid}-screen)`} />
            <Path d="M25 60 L60 40 L95 58 L95 77 L25 77 Z" fill={`url(#${uid}-glow)`} />
            <Path
              d="M12 82.5 H108 L104 89.5 H16 Z"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.22)"
              strokeWidth="0.9"
            />
            <Rect x="44" y="85.2" width="32" height="1.8" rx="0.9" fill={accentGlow} />
          </>
        ) : props.kind === "windowsDesktop" ? (
          <>
            <Ellipse cx="60" cy="100" rx="29" ry="5.5" fill="rgba(0,0,0,0.36)" />
            <Rect
              x="34"
              y="20"
              width="52"
              height="78"
              rx="10"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.24)"
              strokeWidth="1.2"
            />
            <Rect
              x="41"
              y="27"
              width="38"
              height="52"
              rx="6"
              fill="rgba(15, 23, 42, 0.72)"
              stroke="rgba(255,255,255,0.12)"
              strokeWidth="1"
            />
            <Rect x="45" y="32" width="3" height="42" rx="1.5" fill={accentGlow} />
            <Circle
              cx="62"
              cy="44"
              r="7.5"
              fill="none"
              stroke="rgba(148,163,184,0.36)"
              strokeWidth="2"
            />
            <Circle
              cx="62"
              cy="64"
              r="7.5"
              fill="none"
              stroke="rgba(148,163,184,0.36)"
              strokeWidth="2"
            />
            <Circle cx="74" cy="88" r="2.5" fill={ledColor} />
            <Rect x="42" y="86.5" width="16" height="3" rx="1.5" fill="rgba(255,255,255,0.16)" />
          </>
        ) : props.kind === "linuxServer" ? (
          <>
            <Ellipse cx="60" cy="96" rx="40" ry="6" fill="rgba(0,0,0,0.34)" />
            <Rect
              x="20"
              y="32"
              width="80"
              height="26"
              rx="7"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.24)"
              strokeWidth="1.1"
            />
            <Rect x="28" y="42" width="30" height="6" rx="3" fill="rgba(255,255,255,0.12)" />
            <Circle cx="78" cy="45" r="2.4" fill={ledColor} />
            <Circle cx="87" cy="45" r="2.4" fill={accentGlow} />
            <Rect
              x="20"
              y="63"
              width="80"
              height="26"
              rx="7"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.24)"
              strokeWidth="1.1"
            />
            <Rect x="28" y="73" width="30" height="6" rx="3" fill="rgba(255,255,255,0.12)" />
            <Circle cx="78" cy="76" r="2.4" fill={ledColor} />
            <Circle cx="87" cy="76" r="2.4" fill="rgba(148,163,184,0.4)" />
          </>
        ) : props.kind === "iphone" ? (
          <>
            <Ellipse cx="60" cy="102" rx="22" ry="5" fill="rgba(0,0,0,0.34)" />
            <Rect
              x="38"
              y="18"
              width="44"
              height="82"
              rx="11"
              fill={`url(#${uid}-metal-v)`}
              stroke="rgba(255,255,255,0.44)"
              strokeWidth="1.2"
            />
            <Rect x="41" y="21" width="38" height="76" rx="8.5" fill={`url(#${uid}-screen)`} />
            <Path d="M41 72 Q60 54 79 64 L79 97 L41 97 Z" fill={`url(#${uid}-glow)`} />
            <Rect x="53" y="24" width="14" height="3.8" rx="1.9" fill="#090D16" />
            <Rect x="52" y="92" width="16" height="2" rx="1" fill="rgba(255,255,255,0.55)" />
          </>
        ) : props.kind === "androidPhone" ? (
          <>
            <Ellipse cx="60" cy="102" rx="22" ry="5" fill="rgba(0,0,0,0.34)" />
            <Rect
              x="38"
              y="18"
              width="44"
              height="82"
              rx="9.5"
              fill={`url(#${uid}-dark)`}
              stroke="rgba(255,255,255,0.3)"
              strokeWidth="1.2"
            />
            <Rect x="41" y="21" width="38" height="76" rx="7" fill={`url(#${uid}-screen)`} />
            <Path d="M41 68 Q62 49 79 62 L79 97 L41 97 Z" fill={`url(#${uid}-glow)`} />
            <Circle cx="60" cy="25.5" r="2" fill="#090D16" />
            <Rect x="52" y="92" width="16" height="2" rx="1" fill="rgba(255,255,255,0.52)" />
          </>
        ) : (
          <>
            <Ellipse cx="60" cy="96" rx="40" ry="5.5" fill="rgba(0,0,0,0.34)" />
            <Rect
              x="19"
              y="26"
              width="82"
              height="64"
              rx="10"
              fill={`url(#${uid}-metal-v)`}
              stroke="rgba(255,255,255,0.42)"
              strokeWidth="1.2"
            />
            <Rect x="23" y="30" width="74" height="56" rx="6.5" fill={`url(#${uid}-screen)`} />
            <Path d="M23 68 Q56 48 97 58 L97 86 L23 86 Z" fill={`url(#${uid}-glow)`} />
            <Circle cx="60" cy="28" r="1.4" fill="#1F2937" />
            <Rect x="50" y="81.5" width="20" height="2" rx="1" fill="rgba(255,255,255,0.55)" />
          </>
        )}
      </Svg>
    </View>
  );
}
