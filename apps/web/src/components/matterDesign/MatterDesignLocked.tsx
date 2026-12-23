import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { PaletteIcon } from "lucide-react";

import { ComputerUnavailable } from "../matter/ComputerUnavailable";
import { MatterInsetPage } from "../MatterInsetPage";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";

/** /design while the add-on is off (or before an environment is known): no canvas is read. */
export function MatterDesignLocked({ locked }: { locked: boolean }) {
  const gt = useGT();
  const title = gt({ context: "sidebar link to Matter Design, the design canvas" })`Design`;
  return (
    <MatterInsetPage
      label={title}
      breadcrumb={
        <WorkspaceBreadcrumbText className="font-medium">{title}</WorkspaceBreadcrumbText>
      }
    >
      <div
        className="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center"
        role="status"
        data-matter-design-locked={locked ? "" : undefined}
      >
        <PaletteIcon className="mb-1 size-8 text-muted-foreground/50" />
        {locked ? (
          <p className="text-sm text-muted-foreground">
            <T>
              Matter Design is off. Turn it on in{" "}
              <Link to="/settings/addons" className="text-foreground underline underline-offset-2">
                Settings → Bots and add-ons
              </Link>
              .
            </T>
          </p>
        ) : (
          <ComputerUnavailable
            environment={null}
            none={gt`Connect a computer to open Matter Design.`}
            loading={<p className="text-sm text-muted-foreground">{gt`Loading canvas…`}</p>}
          />
        )}
      </div>
    </MatterInsetPage>
  );
}
