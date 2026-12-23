import { MATTER_MOBILE_GUIDE_URL } from "@t3tools/shared/matterLinks";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function MobileAppSettingsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  return (
    <SettingsRow
      {...searchableSetting("mobile-app")}
      description={gt`Connect to your server from your phone or tablet.`}
      control={
        <Button
          size="sm"
          variant="outline"
          render={<a href={MATTER_MOBILE_GUIDE_URL} target="_blank" rel="noreferrer noopener" />}
        >
          <T>Install guide</T>
        </Button>
      }
    />
  );
}
