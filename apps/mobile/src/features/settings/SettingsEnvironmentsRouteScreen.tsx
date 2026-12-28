import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { relayEnvironmentDiscovery } from "../../state/relay";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  MachinesDashboardContent,
  useMachinesViewMode,
} from "../connection/MachinesDashboardContent";
import { SettingsScreen } from "./components/SettingsScreen";

export function SettingsEnvironmentsRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const headerIconColor = useUniwindTheme()["--color-icon"];
  const { viewMode, toggleViewMode } = useMachinesViewMode();
  const relaySession = useAtomValue(managedRelaySessionAtom);
  const refreshRelayEnvironments = useAtomCommand(
    relayEnvironmentDiscovery.refresh,
    "relay environment refresh",
  );
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const cloudRefreshPendingRef = useRef(false);

  async function refreshCloudEnvironments() {
    if (!relaySession || cloudRefreshPendingRef.current) return;
    cloudRefreshPendingRef.current = true;
    setIsRefreshingCloud(true);
    await refreshRelayEnvironments();
    cloudRefreshPendingRef.current = false;
    setIsRefreshingCloud(false);
  }

  return (
    <SettingsScreen
      title={gt`Environments`}
      refresh={
        relaySession
          ? {
              accessibilityLabel: gt`Refresh cloud environments`,
              disabled: isRefreshingCloud,
              onPress: () => void refreshCloudEnvironments(),
            }
          : undefined
      }
      actions={[
        {
          accessibilityLabel:
            viewMode === "grid" ? gt`Switch to list view` : gt`Switch to grid view`,
          icon: viewMode === "grid" ? "list.bullet.indent" : "square.grid.2x2",
          tintColor: headerIconColor,
          onPress: toggleViewMode,
        },
        {
          accessibilityLabel: gt`Add environment`,
          icon: "plus",
          tintColor: headerIconColor,
          onPress: () => navigation.navigate("SettingsEnvironmentNew"),
        },
      ]}
    >
      <MachinesDashboardContent
        surface="settings"
        onAddEnvironment={() => navigation.navigate("SettingsEnvironmentNew")}
        onAddRoute={(environmentId) =>
          navigation.navigate("SettingsEnvironmentNew", { routeFor: environmentId })
        }
      />
    </SettingsScreen>
  );
}
