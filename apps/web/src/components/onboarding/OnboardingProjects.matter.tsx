/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*` classes come from the fork stylesheet matter/onboarding.css, which loads outside Tailwind. */
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  findProjectByPath,
  inferProjectTitleFromPath,
} from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { CheckIcon, FolderPlusIcon } from "lucide-react";
import { useState } from "react";

import { newProjectId } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { T3_CODE_NAME, type T3CodeImportOffer } from "../../onboarding/t3CodeImport.matter";
import { readProjects } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { RowIcon } from "./WelcomeAgentSetup";

/** Offers to copy what T3 Code has on this computer. Null means the user has not answered. */
export function T3CodeImportCard({
  offer,
  choice,
  onChoose,
}: {
  readonly offer: T3CodeImportOffer;
  readonly choice: "copy" | "fresh" | null;
  readonly onChoose: (choice: "copy" | "fresh" | null) => void;
}) {
  const gt = useGT();
  const app = T3_CODE_NAME;
  const projects = gt`${plural(
    { count: offer.projectCount },
    {
      one: part`${{ count: offer.projectCount }} project`,
      other: part`${{ count: offer.projectCount }} projects`,
    },
  )}`;
  const chats = gt`${plural(
    { count: offer.chatCount },
    {
      one: part`${{ count: offer.chatCount }} chat`,
      other: part`${{ count: offer.chatCount }} chats`,
    },
  )}`;
  return (
    <div className="mob-group mob-offer" role="group" aria-label={gt`Coming from ${{ app }}?`}>
      {choice !== null ? (
        <>
          <p role="status">
            {choice === "copy"
              ? gt`${{ projects }} and ${{ chats }} will be copied when you finish.`
              : gt`Starting fresh. ${{ app }} stays as it is.`}
          </p>
          <Button size="sm" variant="outline" onClick={() => onChoose(null)}>
            <T>Undo</T>
          </Button>
        </>
      ) : (
        <>
          <div>
            <h2>{gt`Coming from ${{ app }}?`}</h2>
            <p>{gt`Bring over ${{ projects }} and ${{ chats }}. ${{ app }} keeps its own copy.`}</p>
          </div>
          <div className="mob-offer-actions">
            <Button size="sm" variant="outline" onClick={() => onChoose("fresh")}>
              <T>Start fresh</T>
            </Button>
            <Button size="sm" onClick={() => onChoose("copy")}>
              <T>Copy them</T>
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** Adds one folder as a project and stays on the page, unlike the command palette's flow. */
export function OpenFolderRow({
  environmentId,
  disabled,
  onAdded,
}: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly onAdded: (ref: ScopedProjectRef) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canAdd = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const [typing, setTyping] = useState(false);
  const [path, setPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<ReadonlyArray<string>>([]);

  const add = async (folder: string) => {
    const workspaceRoot = folder.trim();
    if (workspaceRoot === "") return;
    const known = findProjectByPath(
      readProjects().filter((project) => project.environmentId === environmentId),
      workspaceRoot,
    );
    const title = known?.title ?? inferProjectTitleFromPath(workspaceRoot);
    const projectId = known?.id ?? newProjectId();
    if (known === undefined) {
      setBusy(true);
      const result = await createProject({
        environmentId,
        input: {
          projectId,
          title,
          workspaceRoot,
          // A typed path that does not exist is a typo here, not a folder to make.
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
        },
      });
      setBusy(false);
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return;
        setError(
          thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
            gt`Could not open that folder.`,
        );
        return;
      }
    }
    setError(null);
    setTyping(false);
    setPath("");
    setAdded((current) => (current.includes(title) ? current : [...current, title]));
    onAdded(scopeProjectRef(environmentId, projectId));
  };

  // Only the desktop app has a folder picker; a browser types the path instead.
  const choose = async () => {
    if (window.desktopBridge === undefined) {
      setTyping(true);
      return;
    }
    const picked = await ensureLocalApi()
      .dialogs.pickFolder()
      .catch(() => null);
    if (picked !== null) await add(picked);
  };

  return (
    <div className="mob-folder">
      <div className="mob-folder-row">
        <RowIcon>
          <FolderPlusIcon className="size-4" />
        </RowIcon>
        <div>
          <p>
            <T>Open a folder</T>
          </p>
          <p>
            <T>Any folder with code in it. You can add more later.</T>
          </p>
        </div>
        {typing ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy || !canAdd}
            onClick={() => void choose()}
          >
            <T>Choose…</T>
          </Button>
        )}
      </div>
      {typing ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void add(path);
          }}
        >
          <Input
            autoFocus
            value={path}
            placeholder="~/code/storefront"
            aria-label={gt`Folder path`}
            aria-invalid={error !== null || undefined}
            spellCheck={false}
            onChange={(event) => {
              setPath(event.currentTarget.value);
              setError(null);
            }}
          />
          <Button type="submit" size="sm" disabled={busy || path.trim() === ""}>
            <T>Open</T>
          </Button>
        </form>
      ) : null}
      {error === null ? null : (
        <p role="alert" className="mob-error">
          {error}
        </p>
      )}
      {added.map((title) => (
        <p key={title} role="status" className="mob-added">
          <CheckIcon aria-hidden />
          {gt`${{ title }} is open in Matter.`}
        </p>
      ))}
    </div>
  );
}
