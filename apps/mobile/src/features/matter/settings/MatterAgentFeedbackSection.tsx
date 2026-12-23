import { MATTER_ISSUES_URL } from "@t3tools/shared/matterLinks";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { SettingsRow } from "../../settings/components/SettingsRow";
import { SettingsSection } from "../../settings/components/SettingsSection";

/** Matter sends no feedback anywhere, so Settings says so instead of offering a choice. */
export function MatterAgentFeedbackSection() {
  const gt = useGT();
  return (
    <SettingsSection footer={gt`Kept on your computer. Report bugs on GitHub.`}>
      <View accessible className="bg-grouped-card">
        <ListRowLayout icon="text.bubble" label={gt`Agent feedback`} detail={gt`Off`} />
      </View>
      <SettingsRow
        icon="arrow.up.right"
        label={gt`Report a bug`}
        onPress={() => void tryOpenExternalUrl(MATTER_ISSUES_URL)}
      />
    </SettingsSection>
  );
}
