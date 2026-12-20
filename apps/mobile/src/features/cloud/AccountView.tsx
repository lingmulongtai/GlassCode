import { useAuth } from "@clerk/expo";
import {
  AuthView,
  type UserProfileCustomPage,
  UserProfileView,
} from "@clerk/expo/native-components";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useSoftKeyboardShowing } from "../keyboard/useSoftKeyboardShowing";
import { T3ConnectProfilePage } from "./T3ConnectProfilePage";

const USER_PROFILE_CUSTOM_PAGES = [
  {
    path: "t3-connect",
    label: "T3 Connect",
    icon: "globe",
    content: <T3ConnectProfilePage />,
  },
] satisfies UserProfileCustomPage[];

function isUnofficialForkBuild(): boolean {
  const extra = Constants.expoConfig?.extra as
    | { readonly glasscode?: { readonly unofficialFork?: boolean } }
    | undefined;
  return extra?.glasscode?.unofficialFork === true;
}

/** Sign-in or the profile. Signing in or out finishes its job, so it closes. */
export function AccountView(props: { readonly onClose: () => void }) {
  const gt = useGT();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const insets = useSafeAreaInsets();
  const keyboardVisible = useSoftKeyboardShowing();
  const showForkEmailNotice =
    Platform.OS === "android" && isUnofficialForkBuild() && !keyboardVisible;
  // Fixed once Clerk loads, so signing out closes the profile instead of flashing the
  // sign-in form, and signing in closes before onboarding presents its own sheet.
  const [shownSignedIn, setShownSignedIn] = useState<boolean | null>(null);
  if (isLoaded && shownSignedIn === null) setShownSignedIn(isSignedIn === true);
  const { onClose } = props;

  // Clerk reports sign-in and sign-out only through its auth store (the native views and the
  // T3 Connect page can each change it), so this follows that store.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the sheet when Clerk's auth store reports a sign-in or sign-out
  useEffect(() => {
    if (shownSignedIn !== null && isLoaded && (isSignedIn === true) !== shownSignedIn) onClose();
  }, [isLoaded, isSignedIn, onClose, shownSignedIn]);

  return (
    <View collapsable={false} className="flex-1 overflow-hidden bg-sheet android:bg-transparent">
      {shownSignedIn === null ? null : shownSignedIn ? (
        <UserProfileView
          customPages={USER_PROFILE_CUSTOM_PAGES}
          isDismissible={false}
          onHostBack={onClose}
        />
      ) : (
        <View className="flex-1">
          <View className="flex-1">
            <AuthView isDismissible={false} onHostBack={onClose} />
          </View>
          {showForkEmailNotice ? (
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="wallpaper"
              allowAsymmetricCorners
              topLeftRadius={24}
              topRightRadius={24}
              bottomLeftRadius={0}
              bottomRightRadius={0}
              blurRadius={22}
              refraction={0.2}
              className="px-5 pt-3"
              style={{ paddingBottom: Math.max(insets.bottom, 12) + 6 }}
            >
              <AppText className="text-xs font-t3-semibold text-foreground">
                {gt`Sign in with email on ${{ product: "GlassCode" }}`}
              </AppText>
              <AppText className="mt-1 text-xs leading-relaxed text-foreground-muted">
                {gt`OAuth (Google, GitHub, Apple, Microsoft) and passkeys are restricted to the official ${{ official: "T3 Code" }} package on ${{ host: "clerk.t3.codes" }}. Enter your T3 account email above to sign in with an email verification code or password.`}
              </AppText>
            </GlassSurface>
          ) : null}
        </View>
      )}
    </View>
  );
}
