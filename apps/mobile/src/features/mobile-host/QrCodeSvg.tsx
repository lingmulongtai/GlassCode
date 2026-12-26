import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { encodeQrMatrix } from "./qrMatrix";

interface QrSvgData {
  readonly size: number;
  readonly path: string;
}

function buildQrSvgData(value: string): QrSvgData | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  let matrix;
  try {
    matrix = encodeQrMatrix(trimmed, { ecLevel: "M" });
  } catch {
    try {
      matrix = encodeQrMatrix(trimmed, { ecLevel: "L" });
    } catch {
      return null;
    }
  }

  const segments: Array<string> = [];
  for (let row = 0; row < matrix.size; row += 1) {
    const line = matrix.modules[row]!;
    let col = 0;
    while (col < matrix.size) {
      if (!line[col]) {
        col += 1;
        continue;
      }
      const start = col;
      while (col < matrix.size && line[col]) {
        col += 1;
      }
      const runLength = col - start;
      segments.push(`M${start} ${row}h${runLength}v1h-${runLength}z`);
    }
  }

  return {
    size: matrix.size,
    path: segments.join(""),
  };
}

export function QrCodeSvg(props: {
  readonly value: string;
  readonly size?: number;
  readonly accessibilityLabel: string;
}) {
  const pixelSize = props.size ?? 196;
  const qr = buildQrSvgData(props.value);
  if (!qr) return null;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={props.accessibilityLabel}
      style={{
        alignSelf: "center",
        padding: 14,
        borderRadius: 18,
        backgroundColor: "#FFFFFF",
      }}
    >
      <Svg
        width={pixelSize}
        height={pixelSize}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        accessibilityElementsHidden
      >
        <Path d={qr.path} fill="#0B1020" />
      </Svg>
    </View>
  );
}
