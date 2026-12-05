import { Children, isValidElement } from "react";
import { StyleSheet, View } from "react-native";

import { AppTextInput as TextInput } from "../../../components/ui/AppText";
import type { FormFieldProps, FormSectionProps } from "../../../components/ui/FormSection.types";
import { ListSection } from "../../../components/ui/ListSection";

/**
 * A short form as a grouped inset list: footnote title above, each field a row on the group's
 * text edge, and anything else (the submitting action) in its own padded row, split by hairlines.
 */
export function MatterFormGroup(props: FormSectionProps) {
  return (
    <ListSection title={props.title}>
      {Children.toArray(props.children).map((child, index) => (
        <View key={isValidElement(child) && child.key !== null ? child.key : index}>
          {index > 0 ? (
            <View
              testID="matter-form-hairline"
              className="ml-4 bg-separator"
              style={{ height: StyleSheet.hairlineWidth }}
            />
          ) : null}
          {isValidElement(child) && child.type === MatterFormField ? (
            child
          ) : (
            <View testID="matter-form-action" className="p-3">
              {child}
            </View>
          )}
        </View>
      ))}
    </ListSection>
  );
}

/** A text-field row: borderless and unfilled, its text on the group's 16pt text edge. */
export function MatterFormField({ label: _label, ...props }: FormFieldProps) {
  return <TextInput {...props} className="min-h-14 rounded-none border-0 bg-transparent px-4" />;
}
