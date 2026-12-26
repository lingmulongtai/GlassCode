import { View } from "react-native";

import { GlassListSkeleton } from "../../components/ui/GlassSkeleton";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export function FilePreviewLoading(props: {
  readonly message: string;
  readonly background?: "sheet" | "card";
}) {
  return (
    <View
      className={cn(
        "flex-1 justify-center px-5",
        props.background === "card"
          ? "bg-card android:bg-transparent"
          : "bg-sheet android:bg-transparent",
      )}
    >
      <GlassListSkeleton count={4} message={props.message} />
    </View>
  );
}

export function FilePreviewNotice(props: { readonly title?: string; readonly children: string }) {
  return (
    <View className="border-b border-warning-border bg-warning px-4 py-2">
      {props.title ? (
        <Text className="text-2xs font-t3-bold text-warning-foreground">
          {props.title.toUpperCase()}
        </Text>
      ) : null}
      <Text className="text-xs leading-snug text-warning-foreground">{props.children}</Text>
    </View>
  );
}
