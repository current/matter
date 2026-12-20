import type {
  NativeStackHeaderItemMenu,
  NativeStackHeaderProps,
} from "@react-navigation/native-stack";
import { AppBar } from "../../../../components/ui/AppBar";
import type {
  AppBarMenuItem,
  AppBarMenu,
  AppBarConfirm,
} from "../../../../components/ui/AppBar.types";
import { isAppSymbolName } from "../../../../components/ui/AppSymbol.android";

function actions(items: NativeStackHeaderItemMenu["menu"]["items"], prefix = ""): AppBarMenuItem[] {
  return items.map((item, index) => {
    const id = prefix + index;
    return item.type === "submenu"
      ? { id, title: item.label, items: actions(item.items, id + "-") }
      : {
          id,
          title: item.label,
          selected: item.state === "on",
          disabled: !!item.disabled,
          onPress: item.onPress,
        };
  });
}

function ArtifactHeader({ options, navigation, back }: NativeStackHeaderProps) {
  const menus: AppBarMenu[] = [];
  let confirm: AppBarConfirm | undefined;
  for (const item of options.unstable_headerRightItems?.({}) ?? []) {
    if (item.type === "button")
      confirm = { label: item.label, disabled: !!item.disabled, onPress: item.onPress };
    if (item.type === "menu" && !item.disabled) {
      const name = item.icon?.type === "sfSymbol" ? item.icon.name : "";
      menus.push({
        title: item.label,
        icon:
          name === "list.bullet" ? "list.bullet.indent" : isAppSymbolName(name) ? name : "clock",
        items: actions(item.menu.items),
      });
    }
  }
  return (
    <AppBar
      embedded
      title={options.title ?? ""}
      {...(back
        ? { onBack: navigation.goBack }
        : { onClose: () => navigation.getParent()?.goBack() })}
      menus={menus}
      {...(confirm && { confirm })}
    />
  );
}
export const artifactScreenOptions = { header: ArtifactHeader };
