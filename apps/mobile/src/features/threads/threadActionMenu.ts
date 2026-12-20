import type { MenuAction } from "@react-native-menu/menu";
import type { SnoozePreset } from "@t3tools/client-runtime/state/thread-settled";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { getThreadListNewBranchMenuTitle } from "./thread-list-row-appearance";
import { buildThreadTitleRegenerationMenuItems } from "./thread-title-regeneration-menu";
import { layoutThreadListV2RowMenuActions } from "./threadListV2";

export type MobileThreadActionMenuId =
  | "new-thread-on-branch"
  | "pin"
  | "unpin"
  | "settle"
  | "unsettle"
  | "snooze"
  | `snooze:${string}`
  | "unsnooze"
  | "rename"
  | "regenerate-title"
  | "mark-unread"
  | "share-guest"
  | "continue-elsewhere"
  | "filter-by-project"
  | "turn-into-project"
  | "auto-settle"
  | "auto-settle:enabled"
  | "auto-settle:disabled"
  | "arrange"
  | "move-up"
  | "move-down"
  | "copy"
  | "copy-path"
  | "copy-branch"
  | "copy-thread"
  | "copy-thread-id"
  | "project-settings"
  | "archive"
  | "delete";

export interface MobileThreadActionMenuState {
  readonly layout: "grouped" | "ios-row";
  readonly isTemporaryChat?: boolean;
  readonly canOperate: boolean;
  /** Settle, snooze and their undo stay available until the host denies the operate scope. */
  readonly canTriage: boolean;
  readonly branch: string | null;
  readonly copyPath: string | null;
  readonly isPinned: boolean;
  readonly isSettled: boolean;
  readonly autoSettleEnabled: boolean;
  readonly isSnoozed: boolean;
  readonly canSnoozeNow: boolean;
  readonly isRegeneratingTitle: boolean;
  /** Archive and project promotion reject attached providers while running. */
  readonly isRunning: boolean;
  /** The server marks unread against the latest run's completion, so stopped/in-flight runs cannot be. */
  readonly hasCompletedRun: boolean;
  readonly supports: {
    readonly settlement: boolean;
    readonly autoSettleOptOut: boolean;
    readonly snooze: boolean;
    readonly pinning: boolean;
    readonly titleRegeneration: boolean;
  };
  readonly snoozePresets: ReadonlyArray<SnoozePreset>;
  readonly canShareWithGuest: boolean;
  readonly canContinueElsewhere: boolean;
  readonly canTurnIntoProject: boolean;
  readonly canOpenProjectSettings: boolean;
  readonly projectFilter: {
    readonly label: string;
    readonly isActive: boolean;
  } | null;
  readonly reorder: {
    readonly includeMoveSteps: boolean;
    readonly canMoveUp: boolean;
    readonly canMoveDown: boolean;
  } | null;
}

/** Local navigation, read markers, and copying remain available to read-only clients. */
export function threadActionRequiresOperate(actionId: string): boolean {
  return ![
    "new-thread-on-branch",
    "filter-by-project",
    "project-settings",
    "mark-unread",
    "share-guest",
    "copy",
    "copy-path",
    "copy-branch",
    "copy-thread",
    "copy-thread-id",
  ].includes(actionId);
}

/**
 * The server marks unread against the latest run's completion, and a stopped run never reads as
 * unread, so only a run that finished on its own can be marked unread.
 */
export function canMarkLatestRunUnread(
  run: { readonly status: string; readonly completedAt?: string | null } | null | undefined,
): boolean {
  return run?.completedAt != null && run.status !== "interrupted" && run.status !== "cancelled";
}

export function isThreadTriageAction(actionId: string): boolean {
  return (
    actionId === "settle" ||
    actionId === "unsettle" ||
    actionId === "snooze" ||
    actionId === "unsnooze" ||
    actionId.startsWith("snooze:")
  );
}

function disableDisallowedActions(
  actions: ReadonlyArray<MenuAction>,
  canOperate: boolean,
  canTriage: boolean,
): MenuAction[] {
  if (canOperate) return [...actions];
  return actions.map((action) => {
    if (action.displayInline && action.subactions) {
      return {
        ...action,
        subactions: disableDisallowedActions(action.subactions, canOperate, canTriage),
      };
    }
    const id = action.id ?? "";
    const disallowed = threadActionRequiresOperate(id) && !(canTriage && isThreadTriageAction(id));
    if (!disallowed) {
      return action.subactions
        ? {
            ...action,
            subactions: disableDisallowedActions(action.subactions, canOperate, canTriage),
          }
        : action;
    }
    return {
      ...action,
      attributes: { ...action.attributes, disabled: true },
      ...(action.subactions
        ? {
            subactions: action.subactions.map((child) => ({
              ...child,
              attributes: { ...child.attributes, disabled: true },
            })),
          }
        : {}),
    };
  });
}

function inlineSection(id: string, subactions: ReadonlyArray<MenuAction>): MenuAction[] {
  return subactions.length > 0
    ? [{ id, title: "", displayInline: true, subactions: [...subactions] }]
    : [];
}

export function buildMobileThreadActionMenu(
  state: MobileThreadActionMenuState,
  resolve: MessageResolver = m,
): MenuAction[] {
  const newBranchAction: MenuAction[] = state.branch
    ? [
        {
          id: "new-thread-on-branch",
          title: getThreadListNewBranchMenuTitle(state.branch, resolve),
          image: "square.and.pencil",
        },
      ]
    : [];

  const pinActions: MenuAction[] = state.supports.pinning
    ? [
        state.isPinned
          ? {
              id: "unpin",
              title: resolve(msg("Unpin thread")),
              image: "pin.slash",
            }
          : {
              id: "pin",
              title: resolve(msg("Pin thread")),
              image: "pin",
            },
      ]
    : [];

  const settleActions: MenuAction[] = state.supports.settlement
    ? [
        state.isSettled
          ? {
              id: "unsettle",
              title: resolve(msg("Un-settle thread")),
              image: "arrow.uturn.backward",
            }
          : {
              id: "settle",
              title: resolve(msg("Settle thread")),
              image: "checkmark.circle",
            },
      ]
    : [];

  const snoozePresetActions: MenuAction[] = [
    ...state.snoozePresets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
    })),
    {
      id: "snooze:custom",
      title: resolve(msg({ context: "custom snooze time" })`Custom…`),
    },
  ];

  const snoozeActions: MenuAction[] = state.supports.snooze
    ? [
        state.isSnoozed
          ? {
              id: "unsnooze",
              title: resolve(msg("Wake thread")),
              image: "clock",
            }
          : {
              id: "snooze",
              title: resolve(msg({ context: "verb, thread action" })`Snooze`),
              image: "clock",
              ...(!state.canSnoozeNow ? { attributes: { disabled: true } } : {}),
              subactions: snoozePresetActions,
            },
      ]
    : [];

  const continueElsewhereAction: MenuAction[] = state.canContinueElsewhere
    ? [
        {
          id: "continue-elsewhere",
          title: resolve(msg("Continue on another machine…")),
          image: "arrow.left.arrow.right",
        },
      ]
    : [];

  const renameAndTitleActions: MenuAction[] = [
    {
      id: "rename",
      title: resolve(msg("Rename thread")),
      image: "pencil",
    },
    ...buildThreadTitleRegenerationMenuItems(
      {
        supported: state.supports.titleRegeneration,
        isRegenerating: state.isRegeneratingTitle,
      },
      resolve,
    ),
    ...(state.hasCompletedRun && !state.isRunning
      ? [{ id: "mark-unread", title: resolve(msg("Mark unread")), image: "envelope.badge" }]
      : []),
    ...(state.canShareWithGuest
      ? [
          {
            id: "share-guest",
            title: resolve(msg("Share with guest")),
            image: "person.badge.plus",
          },
        ]
      : []),
    ...(state.projectFilter
      ? [
          {
            id: "filter-by-project",
            title: state.projectFilter.isActive
              ? resolve(msg("Show all projects"))
              : resolve(msg`Filter by ${{ project: state.projectFilter.label }}`),
            image: "line.3.horizontal.decrease.circle",
          },
        ]
      : []),
    ...(state.canTurnIntoProject
      ? [
          {
            id: "turn-into-project",
            title: resolve(msg("Turn into project")),
            image: "folder.badge.plus",
            ...(state.isRunning ? { attributes: { disabled: true } } : {}),
          },
        ]
      : []),
  ];

  const autoSettleActions: MenuAction[] = state.supports.autoSettleOptOut
    ? [
        {
          id: "auto-settle",
          title: resolve(msg("Auto-settle behavior")),
          image: "timer",
          subactions: [
            {
              id: "auto-settle:enabled",
              title: resolve(msg("Follow settings")),
              state: state.autoSettleEnabled ? "on" : "off",
            },
            {
              id: "auto-settle:disabled",
              title: resolve(msg({ context: "never auto-settle this thread" })`Never`),
              state: state.autoSettleEnabled ? "off" : "on",
            },
          ],
        },
      ]
    : [];

  const reorderActions: MenuAction[] = state.reorder
    ? [
        { id: "arrange", title: resolve(msg("Arrange threads…")), image: "line.3.horizontal" },
        ...(state.reorder.includeMoveSteps
          ? [
              {
                id: "move-up",
                title: resolve(msg("Move up")),
                image: "arrow.up",
                attributes: { disabled: !state.reorder.canMoveUp },
              } satisfies MenuAction,
              {
                id: "move-down",
                title: resolve(msg("Move down")),
                image: "arrow.down",
                attributes: { disabled: !state.reorder.canMoveDown },
              } satisfies MenuAction,
            ]
          : []),
      ]
    : [];

  const copyAction: MenuAction = {
    id: "copy",
    title: resolve(msg({ context: "submenu of things to copy" })`Copy`),
    image: "doc.on.doc",
    subactions: [
      ...(state.copyPath
        ? [
            {
              id: "copy-path",
              title: resolve(msg({ context: "copy the file path" })`Path`),
              image: "folder",
            },
          ]
        : []),
      ...(state.branch
        ? [
            {
              id: "copy-branch",
              title: resolve(msg({ context: "copy the git branch name" })`Branch`),
              image: "arrow.triangle.branch",
            },
          ]
        : []),
      {
        id: "copy-thread",
        title: resolve(msg({ context: "copy the thread contents" })`Thread`),
        image: "text.bubble",
      },
      {
        id: "copy-thread-id",
        title: resolve(msg("Thread ID")),
        image: "doc.on.doc",
      },
    ],
  };

  const projectSettingsAction: MenuAction[] = state.canOpenProjectSettings
    ? [
        {
          id: "project-settings",
          title: resolve(msg("Project settings")),
          image: "gearshape",
        },
      ]
    : [];

  const archiveAction: MenuAction = {
    id: "archive",
    title: resolve(msg("Archive thread")),
    image: "archivebox",
    ...(state.isRunning ? { attributes: { disabled: true } } : {}),
  };

  const deleteAction: MenuAction = {
    id: "delete",
    title: state.isTemporaryChat
      ? resolve(msg("Delete temporary chat"))
      : resolve(msg({ context: "verb, thread action" })`Delete`),
    image: "trash",
    attributes: { destructive: true },
  };

  const rawActions: MenuAction[] =
    state.layout === "ios-row"
      ? layoutThreadListV2RowMenuActions(
          {
            nested: true,
            direct: [
              ...newBranchAction,
              ...settleActions,
              ...(state.isSnoozed || state.canSnoozeNow ? snoozeActions : []),
              ...(!state.supports.settlement ? [archiveAction] : []),
              copyAction,
            ],
            reorder: reorderActions,
            pin: pinActions,
            secondary: [
              ...continueElsewhereAction,
              ...renameAndTitleActions,
              ...autoSettleActions,
              ...projectSettingsAction,
              ...(state.supports.settlement ? [archiveAction] : []),
              deleteAction,
            ],
          },
          resolve,
        )
      : [
          ...inlineSection("section:lifecycle", [
            ...newBranchAction,
            ...pinActions,
            ...settleActions,
            ...snoozeActions,
          ]),
          ...inlineSection("section:manage", [
            ...continueElsewhereAction,
            ...renameAndTitleActions,
            ...autoSettleActions,
            ...(reorderActions.length > 1
              ? [
                  {
                    id: "arrange-menu",
                    title: resolve(msg({ context: "submenu for reordering threads" })`Arrange`),
                    image: "line.3.horizontal",
                    subactions: reorderActions,
                  },
                ]
              : reorderActions),
          ]),
          ...inlineSection("section:copy-project", [copyAction, ...projectSettingsAction]),
          ...inlineSection("section:destructive", [archiveAction, deleteAction]),
        ];

  return disableDisallowedActions(rawActions, state.canOperate, state.canTriage);
}
