import { AppText as Text, AppTextInput as TextInput } from "./AppText";
import { GlassSurface } from "./GlassSurface";
import type { FormFieldProps, FormSectionProps } from "./FormSection.types";
export type { FormFieldProps, FormSectionProps } from "./FormSection.types";

export function FormSection(props: FormSectionProps) {
  return (
    <GlassSurface cornerRadius={20} blurRadius={16} className="gap-3 p-4">
      <Text className="text-base font-t3-medium text-foreground">{props.title}</Text>
      {props.children}
    </GlassSurface>
  );
}

export function FormField({ label, ...props }: FormFieldProps) {
  return (
    <>
      {label ? <Text className="text-sm text-foreground-secondary">{label}</Text> : null}
      <TextInput {...props} className="rounded-xl border border-input-border bg-subtle" />
    </>
  );
}
