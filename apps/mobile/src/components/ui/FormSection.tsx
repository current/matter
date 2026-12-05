import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "./AppText";
import type { FormFieldProps, FormSectionProps } from "./FormSection.types";
export type { FormFieldProps, FormSectionProps } from "./FormSection.types";
import { MatterFormField, MatterFormGroup } from "../../features/matter/kit/MatterFormGroup.matter";

export function FormSection(props: FormSectionProps) {
  return <MatterFormGroup {...props} />;
}

// oxlint-disable-next-line no-unused-vars -- retained upstream body to minimize merge conflicts
function UpstreamFormSection(props: FormSectionProps) {
  return (
    <View className="gap-2 rounded-[18px] border border-border bg-card p-4">
      <Text className="text-2xs font-t3-bold tracking-[1px] uppercase text-foreground-secondary">
        {props.title}
      </Text>
      {props.children}
    </View>
  );
}

// The group lays its fields out as rows, so it must see the field type itself.
export const FormField = MatterFormField;

// oxlint-disable-next-line no-unused-vars -- retained upstream body to minimize merge conflicts
function UpstreamFormField({ label: _label, ...props }: FormFieldProps) {
  return <TextInput {...props} className="rounded-[18px]" />;
}
