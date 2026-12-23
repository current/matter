import {
  MATTER_HOMEBREW_INSTALL_COMMAND,
  MATTER_LINUX_INSTALL_GUIDE_URL,
} from "@t3tools/shared/matterLinks";
import { T } from "gt-react";
import { cn } from "~/lib/utils";

import { CommandBlock } from "./CommandBlock";

/**
 * Setup steps for another computer: install Matter, then run `command`.
 */
export function InstallT3Commands({
  command,
  className,
}: {
  readonly command: string;
  readonly className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- OS and package manager proper nouns */}
      <p className="text-xs text-muted-foreground">macOS (Homebrew)</p>
      <CommandBlock command={MATTER_HOMEBREW_INSTALL_COMMAND} />
      <p className="text-xs text-muted-foreground">
        <T>
          Linux and server installs:{" "}
          <a
            className="underline underline-offset-2 hover:text-foreground"
            href={MATTER_LINUX_INSTALL_GUIDE_URL}
            target="_blank"
            rel="noreferrer noopener"
          >
            see the Matter server guide
          </a>
          .
        </T>
      </p>
      <p className="text-xs text-muted-foreground">
        <T>Then</T>
      </p>
      <CommandBlock command={command} />
      <p className="text-xs text-muted-foreground">
        <T>
          Skip the install if you already have <code className="font-mono">t3</code>. If{" "}
          <code className="font-mono">t3</code> is not found after installing, add the folder the
          installer names to your PATH.
        </T>
      </p>
    </div>
  );
}
