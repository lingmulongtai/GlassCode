import { useGT } from "gt-react-native";

import { AppBar, type AppBarAction, type AppBarMenu } from "../../components/ui/AppBar";
import { SheetHeader } from "../../components/ui/SheetHeader";

/** A thread shown outside its route: in the inspector pane, or presented full screen with a close. */
export type ThreadInspectorPresentation =
  | { readonly onMaximize: () => void; readonly onBack?: () => void }
  | { readonly onClose: () => void };

export function ThreadInspectorHeader(
  props: ThreadInspectorPresentation & {
    readonly title: string;
    readonly subtitle?: string;
    readonly activityMenu?: AppBarMenu | null;
    readonly followActiveChat?: boolean;
    readonly onToggleFollowActiveChat?: () => void;
    readonly onOpenDiff?: () => void;
    readonly onOpenFiles?: () => void;
    readonly onOpenTerminal?: () => void;
    readonly onOpenPreview?: () => void;
  },
) {
  const gt = useGT();
  const menus = props.activityMenu ? [props.activityMenu] : [];
  const quickModeActions: AppBarAction[] = [
    ...(props.onToggleFollowActiveChat
      ? [
          {
            accessibilityLabel: props.followActiveChat
              ? gt`Following active chat worktree`
              : gt`Follow active chat`,
            icon: (props.followActiveChat ? "pin.fill" : "pin") as AppBarAction["icon"],
            onPress: props.onToggleFollowActiveChat,
          },
        ]
      : []),
    ...(props.onOpenDiff
      ? [{ accessibilityLabel: gt`Diff`, icon: "file.diff" as const, onPress: props.onOpenDiff }]
      : []),
    ...(props.onOpenFiles
      ? [{ accessibilityLabel: gt`Files`, icon: "folder" as const, onPress: props.onOpenFiles }]
      : []),
    ...(props.onOpenTerminal
      ? [
          {
            accessibilityLabel: gt`Terminal`,
            icon: "terminal" as const,
            onPress: props.onOpenTerminal,
          },
        ]
      : []),
    ...(props.onOpenPreview
      ? [{ accessibilityLabel: gt`Preview`, icon: "globe" as const, onPress: props.onOpenPreview }]
      : []),
  ];

  if ("onMaximize" in props) {
    return (
      <AppBar
        title={props.title}
        subtitle={
          props.followActiveChat
            ? props.subtitle
              ? gt`${{ subtitle: props.subtitle }} · Following chat`
              : gt`Following active chat`
            : props.subtitle
        }
        onBack={props.onBack}
        menus={menus}
        actions={[
          ...quickModeActions,
          {
            accessibilityLabel: gt`Maximize thread`,
            icon: "arrow.up.left.and.arrow.down.right",
            onPress: props.onMaximize,
          },
        ]}
      />
    );
  }
  return (
    <SheetHeader
      title={props.title}
      subtitle={props.subtitle}
      onClose={props.onClose}
      menus={menus}
      accessibilityLabel={gt`Close thread`}
    />
  );
}
