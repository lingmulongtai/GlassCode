import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SecretTextInput } from "../../components/ui/SecretTextInput";

export function FilePasswordPrompt(props: {
  readonly incorrect: boolean;
  readonly onSubmit: (password: string) => void;
}) {
  const gt = useGT();
  const [password, setPassword] = useState("");
  const submit = (value: string) => {
    if (value.length === 0) return;
    setPassword("");
    Keyboard.dismiss();
    props.onSubmit(value);
  };
  const body = (
    <>
      <Text accessibilityLiveRegion="polite" className="text-center text-foreground">
        {props.incorrect ? gt`Incorrect password. Try again.` : gt`This file requires a password.`}
      </Text>
      <SecretTextInput
        accessibilityLabel={gt`File password`}
        placeholder={gt`File password`}
        value={password}
        editable
        onChangeText={setPassword}
        onSubmitEditing={submit}
      />
      <Button
        label={gt`Unlock`}
        disabled={password.length === 0}
        onPress={() => submit(password)}
      />
    </>
  );
  return (
    <View className="flex-1 items-center justify-center px-6">
      {Platform.OS === "android" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={24}
          blurRadius={18}
          refraction={0.18}
          className="w-full max-w-sm gap-3 p-5"
        >
          {body}
        </GlassSurface>
      ) : (
        <View className="w-full max-w-sm gap-3">{body}</View>
      )}
    </View>
  );
}
