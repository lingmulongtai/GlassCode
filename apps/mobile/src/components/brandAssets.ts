import Constants from "expo-constants";

const appVariant = Constants.expoConfig?.extra?.appVariant;

export const GLASSCODE_BRAND_MARK_SOURCE =
  appVariant === "development"
    ? require("../../assets/glasscode-icon-dev.png")
    : appVariant === "preview"
      ? require("../../assets/glasscode-icon-nightly.png")
      : require("../../assets/glasscode-icon-prod.png");

/** Compatibility alias for internal imports. */
export const T3_CODE_BRAND_MARK_SOURCE = GLASSCODE_BRAND_MARK_SOURCE;
