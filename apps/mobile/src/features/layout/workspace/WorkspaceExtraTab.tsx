import { useNavigation } from "@react-navigation/native";
import type { ReactNode } from "react";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { MachinesWorkspaceScreen } from "../../connection/MachinesWorkspaceScreen";
import { GitHubDashboardScreen } from "../../github/GitHubDashboardScreen";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import { UsageRouteScreen } from "../../usage/UsageRouteScreen";
import { WorkflowsScreen } from "../../workflows/WorkflowsScreen";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { type NavigationTab } from "./navigation-tab-order";

export function WorkspaceExtraTab(props: {
  readonly tab: Extract<NavigationTab, "github" | "machines" | "usage" | "workflows">;
  readonly headerTrailing?: ReactNode;
}) {
  const navigation = useNavigation();
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "github" ? (
        <GitHubDashboardScreen
          workspace
          titleContent={
            <WorkspaceConnectionTitle
              grow
              onPress={() => navigation.navigate("SettingsEnvironments")}
              brand={<SharedSlotTitle tab="github" />}
            />
          }
        />
      ) : props.tab === "machines" ? (
        <MachinesWorkspaceScreen
          workspace
          titleContent={
            <WorkspaceConnectionTitle
              grow
              onPress={() => navigation.navigate("SettingsEnvironments")}
              brand={<SharedSlotTitle tab="machines" />}
            />
          }
        />
      ) : props.tab === "workflows" ? (
        <WorkflowsScreen />
      ) : (
        <UsageRouteScreen workspace headerTrailing={props.headerTrailing} />
      )}
    </>
  );
}
