import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import type { SheetIntroProps } from "./SheetIntro.types";
export type { SheetIntroProps } from "./SheetIntro.types";

/** Material sheets lead with the question itself, so the eyebrow is left out. */
export function SheetIntro(props: SheetIntroProps) {
  return (
    <GlassSurface cornerRadius={20} blurRadius={16} className="gap-2 p-3">
      <Text className="text-xl font-t3-medium">{props.title}</Text>
      <Text className="text-base leading-normal text-foreground-secondary">
        {props.description}
      </Text>
    </GlassSurface>
  );
}
