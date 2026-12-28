import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { MachinesDashboardContent, useMachinesViewMode } from "./MachinesDashboardContent";

export function ConnectionsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const { viewMode, toggleViewMode } = useMachinesViewMode();

  return (
    <SheetGlassRoot>
      <AppBar
        title={gt`Environments`}
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close environments`}
        actions={[
          {
            accessibilityLabel:
              viewMode === "grid" ? gt`Switch to list view` : gt`Switch to grid view`,
            icon: viewMode === "grid" ? "list.bullet.indent" : "square.grid.2x2",
            onPress: toggleViewMode,
          },
          {
            accessibilityLabel: gt`Add environment`,
            icon: "plus",
            onPress: () => navigation.navigate("ConnectionsNew"),
          },
        ]}
      />
      <MachinesDashboardContent
        surface="connections"
        onAddEnvironment={() => navigation.navigate("ConnectionsNew")}
        onAddRoute={(environmentId) =>
          navigation.navigate("ConnectionsNew", { routeFor: environmentId })
        }
      />
    </SheetGlassRoot>
  );
}
