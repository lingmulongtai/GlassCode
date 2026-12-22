import { describe, expect, it } from "vite-plus/test";

import {
  projectAndroidSettingsStackRoutes,
  usesStationaryCompactWorkspaceHeader,
} from "./android-settings-stack-context";

describe("projectAndroidSettingsStackRoutes", () => {
  it("projects all non-overlay compact workspace push routes after Home into the slide stage", () => {
    const home = { key: "home", name: "Home" };

    expect(projectAndroidSettingsStackRoutes([home], false)).toEqual({
      stackRoutes: [home],
      settingsRoutes: [],
    });

    const threadStack = [home, { key: "thread-1", name: "Thread" }];
    expect(projectAndroidSettingsStackRoutes(threadStack, false)).toEqual({
      stackRoutes: [home],
      settingsRoutes: [{ key: "thread-1", name: "Thread" }],
    });

    const deepDetailStack = [
      home,
      { key: "thread-1", name: "Thread" },
      { key: "files-1", name: "ThreadFiles" },
      { key: "file-1", name: "ThreadFile" },
    ];
    expect(projectAndroidSettingsStackRoutes(deepDetailStack, false)).toEqual({
      stackRoutes: [home],
      settingsRoutes: deepDetailStack.slice(1),
    });

    for (const routeName of [
      "NewTaskProject",
      "PullRequest",
      "PullRequestFile",
      "PullRequestGuideStop",
      "PullRequestDiscussion",
      "Issue",
      "ActionsRun",
      "WorkflowRun",
      "ThreadReview",
      "ThreadTerminal",
      "SettingsAppearance",
    ]) {
      const stack = [home, { key: `k:${routeName}`, name: routeName }];
      expect(projectAndroidSettingsStackRoutes(stack, false)).toEqual({
        stackRoutes: [home],
        settingsRoutes: [{ key: `k:${routeName}`, name: routeName }],
      });
    }

    // Cold deep links without Home at index 0 stay in NativeStackView.
    const coldDeepLink = [{ key: "thread-cold", name: "Thread" }];
    expect(projectAndroidSettingsStackRoutes(coldDeepLink, false)).toEqual({
      stackRoutes: coldDeepLink,
      settingsRoutes: [],
    });
  });

  it("preserves split-view tablet behavior by projecting only Settings overlay stacks", () => {
    const home = { key: "home", name: "Home" };

    const splitThread = [home, { key: "thread-1", name: "Thread" }];
    expect(projectAndroidSettingsStackRoutes(splitThread, true)).toEqual({
      stackRoutes: splitThread,
      settingsRoutes: [],
    });

    const splitPullRequest = [home, { key: "pr-1", name: "PullRequest" }];
    expect(projectAndroidSettingsStackRoutes(splitPullRequest, true)).toEqual({
      stackRoutes: splitPullRequest,
      settingsRoutes: [],
    });

    const splitSettings = [
      home,
      { key: "settings", name: "Settings" },
      { key: "appearance", name: "SettingsAppearance" },
      { key: "dev-glass", name: "SettingsDevGlass" },
    ];
    expect(projectAndroidSettingsStackRoutes(splitSettings, true)).toEqual({
      stackRoutes: [home],
      settingsRoutes: splitSettings.slice(1),
    });

    const splitStandaloneUsageAccount = [
      home,
      { key: "usage-account", name: "SettingsUsageAccount" },
    ];
    expect(projectAndroidSettingsStackRoutes(splitStandaloneUsageAccount, true)).toEqual({
      stackRoutes: splitStandaloneUsageAccount,
      settingsRoutes: [],
    });
  });
});

describe("usesStationaryCompactWorkspaceHeader", () => {
  it("enables the stationary compact Liquid Glass header for Home, primary detail routes, and standard Settings pages", () => {
    for (const routeName of [
      "Home",
      "Thread",
      "NewTaskProject",
      "PullRequest",
      "PullRequestGuideStop",
      "Issue",
      "ActionsRun",
      "WorkflowRun",
      "ThreadFiles",
      "ThreadMediaGallery",
      "ThreadFile",
      "NewTaskFiles",
      "NewTaskFile",
      "Settings",
      "SettingsAppearance",
      "SettingsAbout",
      "SettingsEnvironments",
      "SettingsOpenSourceLicenses",
    ]) {
      expect(usesStationaryCompactWorkspaceHeader(routeName), routeName).toBe(true);
    }
  });

  it("excludes modals, headerless sheets, inline search pickers, and solid/diff chrome screens", () => {
    for (const routeName of [
      "SettingsLegal",
      "SettingsAuth",
      "SettingsWaitlist",
      "SettingsVoiceModels",
      "SettingsDeviceVoiceModels",
      "SettingsVoiceCleanupModel",
      "SettingsPromptSuggestionModel",
      "SettingsPromptSuggestionLanguage",
      "SettingsChatDefaultModel",
      "SettingsScheduledTaskModel",
      "ThreadSettingsSheet",
      "NewTaskThreadSettings",
      "ThreadTerminal",
      "ThreadReview",
      "ThreadAttachment",
      "PullRequestFile",
      "PullRequestDiscussion",
      "ThreadDevicePreview",
      "ThreadBrowserPreview",
    ]) {
      expect(usesStationaryCompactWorkspaceHeader(routeName), routeName).toBe(false);
    }
  });
});
