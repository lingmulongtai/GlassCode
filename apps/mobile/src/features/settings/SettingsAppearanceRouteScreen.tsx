import { useGT } from "gt-react-native";
import { Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import { CodeAppearanceSection } from "./appearance/sections/CodeAppearanceSection";
import { ComposerAppearanceSection } from "./appearance/sections/ComposerAppearanceSection";
import { LiquidGlassAppearanceSection } from "./appearance/sections/LiquidGlassAppearanceSection";
import { TerminalAppearanceSection } from "./appearance/sections/TerminalAppearanceSection";
import { TextAppearanceSection } from "./appearance/sections/TextAppearanceSection";
import { ThemeAppearanceSection } from "./appearance/sections/ThemeAppearanceSection";
import { ToolCallsAppearanceSection } from "./appearance/sections/ToolCallsAppearanceSection";
import { WallpaperAppearanceSection } from "./appearance/sections/WallpaperAppearanceSection";
import { WorkspaceNavigationSettingsSection } from "./WorkspaceNavigationSettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsAppearanceRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt("Appearance")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <ThemeAppearanceSection />
        <ComposerAppearanceSection />
        {Platform.OS === "android" ? <LiquidGlassAppearanceSection /> : null}
        {Platform.OS === "android" ? <WallpaperAppearanceSection /> : null}
        {Platform.OS === "android" ? <WorkspaceNavigationSettingsSection /> : null}
        <TextAppearanceSection />
        <TerminalAppearanceSection />
        <CodeAppearanceSection />
        <ToolCallsAppearanceSection />
        <WallpaperAttributionFooter />
      </ScrollView>
    </SettingsScreen>
  );
}
