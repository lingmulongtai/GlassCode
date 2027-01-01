import Constants from "expo-constants";

const appVariant = Constants.expoConfig?.extra?.appVariant;

export const TRINE_LIGHT_ICON_SOURCE =
  appVariant === "development"
    ? require("../../assets/glasscode-icon-dev.png")
    : appVariant === "preview"
      ? require("../../assets/glasscode-icon-nightly.png")
      : require("../../assets/glasscode-icon-prod.png");

export const TRINE_DARK_ICON_SOURCE = require("../../assets/trine-icon-dark.png");

export const GLASSCODE_BRAND_MARK_SOURCE = TRINE_LIGHT_ICON_SOURCE;

/** Compatibility alias for internal imports. */
export const T3_CODE_BRAND_MARK_SOURCE = TRINE_LIGHT_ICON_SOURCE;
