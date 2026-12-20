import {
  ModelRowContent,
  SelectedCheckmark,
  type ModelRowProps,
} from "./ThreadSettingsRows.shared";

export function ModelRow(props: ModelRowProps) {
  return (
    <ModelRowContent
      {...props}
      labelNumberOfLines={2}
      minimumHeight={56}
      trailingSelection={<SelectedCheckmark selected={props.selected} />}
    />
  );
}
