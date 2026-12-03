import { useAuth } from "@clerk/expo";
import {
  AuthView,
  type UserProfileCustomPage,
  UserProfileView,
} from "@clerk/expo/native-components";
import { useNavigation } from "@react-navigation/native";
import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { T3ConnectProfilePage } from "../cloud/T3ConnectProfilePage";
import { useSoftKeyboardShowing } from "../keyboard/useSoftKeyboardShowing";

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

// Without cloud config the app has no entry point here and appLinking drops the deep link.
export function SettingsAuthRouteScreen() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsAuthRouteScreen /> : null;
}

function ConfiguredSettingsAuthRouteScreen() {
  const gt = useGT();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const keyboardVisible = useSoftKeyboardShowing();
  const showForkEmailNotice =
    Platform.OS === "android" && isUnofficialForkBuild() && !keyboardVisible;
  const handleHostBack = () => navigation.goBack();
  // Once signed in, stay on the profile view so signing out pops back instead of
  // flashing the sign-in form.
  const [hasBeenSignedIn, setHasBeenSignedIn] = useState(isSignedIn === true);
  if (isSignedIn && !hasBeenSignedIn) setHasBeenSignedIn(true);

  // Clerk reports sign-out only through its auth store (the native profile view
  // and the T3 Connect page can both sign out), so this follows that store.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the navigator when Clerk's auth store reports a sign-out from the profile view or Connect page
  useEffect(() => {
    if (hasBeenSignedIn && isLoaded && isSignedIn === false) {
      navigation.goBack();
    }
  }, [hasBeenSignedIn, isLoaded, isSignedIn, navigation]);

  return (
    <View collapsable={false} className="flex-1 overflow-hidden bg-sheet">
      {isLoaded ? (
        hasBeenSignedIn ? (
          <UserProfileView
            customPages={USER_PROFILE_CUSTOM_PAGES}
            isDismissible={false}
            onHostBack={handleHostBack}
          />
        ) : (
          <View className="flex-1">
            <View className="flex-1">
              <AuthView isDismissible={false} onHostBack={handleHostBack} />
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
                  {gt("Sign in with email on {product}", { product: "GlassCode" })}
                </AppText>
                <AppText className="mt-1 text-xs leading-relaxed text-foreground-muted">
                  {gt(
                    "OAuth (Google, GitHub, Apple, Microsoft) and passkeys are restricted to the official {official} package on {host}. Enter your T3 account email above to sign in with an email verification code or password.",
                    { official: "T3 Code", host: "clerk.t3.codes" },
                  )}
                </AppText>
              </GlassSurface>
            ) : null}
          </View>
        )
      ) : (
        <View className="flex-1 items-center justify-center">
          <AppActivityIndicator size="large" />
        </View>
      )}
    </View>
  );
}
