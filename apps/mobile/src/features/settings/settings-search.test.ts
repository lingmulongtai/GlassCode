import { describe, expect, it } from "vite-plus/test";

import { filterSettingsSections } from "./settings-search";

const SECTIONS = [
  { rows: [{ id: "usage", label: "Usage" }] },
  {
    title: "Connections",
    rows: [
      { id: "account", label: "T3 Account" },
      { id: "SettingsEnvironments", label: "Environments" },
      {
        id: "SettingsMobileHost",
        label: "This device",
        description: "On-device AI, phone control, LAN sharing",
      },
    ],
  },
  {
    title: "Interface",
    rows: [
      { id: "SettingsAppearance", label: "Appearance" },
      { id: "SettingsFollowUp", label: "Chat" },
      { id: "SettingsKeyboard", label: "Keyboard" },
      { id: "SettingsVoice", label: "Voice" },
    ],
  },
  { title: "Code", rows: [{ id: "SettingsProjectOverview", label: "Projects" }] },
  {
    title: "Server settings",
    rows: [
      { id: "SettingsProviderAccounts", label: "Provider accounts" },
      { id: "SettingsEnvironmentSourceControl", label: "Source control & issues" },
    ],
  },
  {
    title: "System & advanced",
    rows: [
      {
        id: "SettingsDevGlass",
        label: "Dev glass tuning",
        description: "Shader refraction and blur sliders",
      },
      { id: "SettingsAbout", label: "About", description: "Version and release notes" },
    ],
  },
];

function visible(query: string) {
  return filterSettingsSections(SECTIONS, query).map((section) => [
    section.title ?? null,
    section.rows.map((row) => row.label),
  ]);
}

describe("filterSettingsSections", () => {
  it.each([
    {
      query: "",
      expected: SECTIONS.map((section) => [
        section.title ?? null,
        section.rows.map((row) => row.label),
      ]),
    },
    { query: "appear", expected: [["Interface", ["Appearance"]]] },
    { query: "dark mode", expected: [["Interface", ["Appearance"]]] },
    { query: "vibration", expected: [["Interface", ["Chat"]]] },
    { query: "suggestion model", expected: [["Interface", ["Chat"]]] },
    { query: "haptics", expected: [["Interface", ["Chat"]]] },
    { query: "opening threads", expected: [["Interface", ["Chat"]]] },
    { query: "composer defaults", expected: [["Interface", ["Chat"]]] },
    { query: "read aloud", expected: [["Interface", ["Voice"]]] },
    { query: "vpn", expected: [["Connections", ["Environments"]]] },
    { query: "tailscale prompt", expected: [["Connections", ["Environments"]]] },
    { query: "phone control", expected: [["Connections", ["This device"]]] },
    { query: "shared memory", expected: [["Connections", ["This device"]]] },
    { query: "power mode", expected: [["Connections", ["This device"]]] },
    { query: "openrouter", expected: [["Connections", ["This device"]]] },
    { query: "local projects", expected: [["Connections", ["This device"]]] },
    { query: "shader", expected: [["System & advanced", ["Dev glass tuning"]]] },
    { query: "testflight", expected: [["System & advanced", ["About"]]] },
    { query: "release notes", expected: [["System & advanced", ["About"]]] },
    {
      query: "server settings",
      expected: [["Server settings", ["Provider accounts", "Source control & issues"]]],
    },
  ])("$query", ({ query, expected }) => {
    expect(visible(query)).toEqual(expected);
  });
});
