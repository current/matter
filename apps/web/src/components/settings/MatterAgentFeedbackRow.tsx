import { MATTER_ISSUES_URL } from "@t3tools/shared/matterLinks";
import { T } from "gt-react";

import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";

/** Matter sends no feedback anywhere, so the row says so instead of offering a choice. */
export function MatterAgentFeedbackRow() {
  const searchableSetting = useSearchableSetting();
  const { scope } = useSettingsScope();
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  return (
    <SettingsRow
      {...searchableSetting("agent-feedback")}
      description={
        <T>
          Kept on this computer. Report bugs on{" "}
          <a
            href={MATTER_ISSUES_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="underline underline-offset-2"
          >
            GitHub
          </a>
          .
        </T>
      }
      control={
        <span className="text-sm text-muted-foreground">
          <T>Off</T>
        </span>
      }
    />
  );
}
