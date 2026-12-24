import { useMessages } from "gt-react-native";

import { useMatterNavigation, type SettingsStackParamList } from "../navigation/matterRoutes";
import { MRow, MSection } from "../ui/MList";
import { settingsPage, type SettingsPageRoute } from "./settingsPages";

/** Opens a page by its route; the route-by-route overloads can't see a union has no params. */
export function useOpenSettingsPage() {
  const navigation = useMatterNavigation<SettingsStackParamList>();
  return navigation.navigate as (route: SettingsPageRoute) => void;
}

/** One page's row: its glyph on a quiet tile and its name. */
export function SettingsDestination(props: {
  readonly page: SettingsPageRoute;
  readonly value?: string | null;
}) {
  const m = useMessages();
  const open = useOpenSettingsPage();
  const page = settingsPage(props.page);
  return (
    <MRow
      icon={page.icon}
      title={m(page.label)}
      value={props.value}
      onPress={() => open(page.route)}
    />
  );
}

/** The pages a page opens, as one group of rows. */
export function SettingsDestinations(props: { readonly pages: readonly SettingsPageRoute[] }) {
  return (
    <MSection iconInset>
      {props.pages.map((page) => (
        <SettingsDestination key={page} page={page} />
      ))}
    </MSection>
  );
}
