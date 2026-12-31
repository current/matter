import { AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useMessages } from "gt-react";
import { CloudDownloadIcon, CloudUploadIcon, GitCommitIcon } from "lucide-react";
import type { RefObject } from "react";

import { getSourceControlPresentation } from "../../sourceControlPresentation";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useSourceControlActionRunning } from "../../state/sourceControlActions";
import { vcsEnvironment } from "../../state/vcs";
import { MenuItem, MenuItemLabel } from "../ui/menu";
import {
  buildMatterCommitMenuItems,
  type MatterCommitMenuHandle,
  resolveMatterCommitAction,
} from "./matterCommitMenu.matter";

const COMMIT_ACTIONS = ["runStackedAction", "pull", "publishRepository"] as const;

/** The Commit button's menu inside More, for a header too narrow for the button. */
export function MatterCommitMoreItems(props: {
  readonly environmentId: EnvironmentId;
  readonly gitCwd: string;
  readonly control: RefObject<MatterCommitMenuHandle | null>;
}) {
  const messages = useMessages();
  const scope = { environmentId: props.environmentId, cwd: props.gitCwd };
  // The subscription the hidden button already holds.
  const { data: status } = useEnvironmentQuery(
    vcsEnvironment.status({ environmentId: props.environmentId, input: { cwd: props.gitCwd } }),
  );
  const isBusy = useSourceControlActionRunning(scope, COMMIT_ACTIONS);
  const canWrite = useEnvironmentScope(props.environmentId, AuthSourceControlWriteScope);
  if (status === null || !status.isRepo) return null;
  const items = buildMatterCommitMenuItems(status, isBusy, status.hasPrimaryRemote, messages);
  const primary = resolveMatterCommitAction(
    status,
    isBusy,
    status.isDefaultRef,
    status.hasPrimaryRemote,
    messages,
  );
  const ready = canWrite ? items.filter((item) => !item.disabled) : [];
  // One quiet row says where Commit lives; three disabled ones would only be noise.
  const shown = ready.length > 0 ? ready : items.slice(0, 1);
  const { Icon } = getSourceControlPresentation(status.sourceControlProvider);
  return (
    <>
      {shown.map((item) => (
        <MenuItem
          key={item.id}
          disabled={!canWrite || item.disabled}
          onClick={() => props.control.current?.run(item)}
        >
          {item.icon === "commit" ? (
            <GitCommitIcon aria-hidden />
          ) : item.icon === "push" ? (
            <CloudUploadIcon aria-hidden />
          ) : (
            <Icon aria-hidden />
          )}
          <MenuItemLabel>{item.label}</MenuItemLabel>
        </MenuItem>
      ))}
      {canWrite && primary.kind === "run_pull" ? (
        <MenuItem onClick={() => props.control.current?.runPrimary()}>
          <CloudDownloadIcon aria-hidden />
          <MenuItemLabel>{primary.label}</MenuItemLabel>
        </MenuItem>
      ) : null}
      {canWrite && !status.hasPrimaryRemote ? (
        <MenuItem disabled={isBusy} onClick={() => props.control.current?.publish()}>
          <CloudUploadIcon aria-hidden />
          <MenuItemLabel>
            <T>Publish repository...</T>
          </MenuItemLabel>
        </MenuItem>
      ) : null}
    </>
  );
}
