import type { EnvironmentId, ModelSelection, ProjectId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { randomUUID } from "../../../lib/utils";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import { useProjects } from "../../../state/entities";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Input } from "../../ui/input";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Textarea } from "../../ui/textarea";
import { toastManager } from "../../ui/toast";
import { MatterBotAvatarPicker, randomMatterBotAvatar } from "./MatterBotAvatarPicker";
import { MatterBotModelField, useMatterBotModelChoices } from "./MatterBotModelField";
import { bumpMatterBots, matterBotErrorMessage, matterBotsApi } from "./matterBotsApi";
import { setMatterNewBotOpen, useMatterNewBotOpen } from "./matterNewBotStore";

/** Mounted once in the chat layout; renders nothing while the add-on is off or the sheet is shut. */
export function MatterNewBotHost() {
  const enabled = useIsAddonEnabled("matter-bots");
  const isOpen = useMatterNewBotOpen();
  if (!enabled) return null;
  return (
    <Dialog open={isOpen} onOpenChange={setMatterNewBotOpen}>
      <DialogPopup className="max-w-lg" data-matter-new-bot="">
        {isOpen ? <NewBotForm onDone={() => setMatterNewBotOpen(false)} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

function NewBotForm({ onDone }: { onDone: () => void }) {
  const gt = useGT();
  const navigate = useNavigate();
  const primaryId = usePrimaryEnvironmentId();
  const connected = useConnectedEnvironmentIds();
  const { environments } = useEnvironments();
  const hosts = environments.filter((env) => connected.includes(env.environmentId));
  const [hostId, setHostId] = useState<EnvironmentId | null>(
    primaryId ?? hosts[0]?.environmentId ?? null,
  );
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [avatar, setAvatar] = useState(randomMatterBotAvatar);
  const [projectId, setProjectId] = useState<ProjectId | null>(null);
  const [model, setModel] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  const [identity] = useState(() => randomUUID());
  const config = useMatterApiConfig(hostId);
  const projects = useProjects().filter(
    (project) => project.environmentId === hostId && project.archivedAt == null,
  );
  const choices = useMatterBotModelChoices(hostId ?? ("" as EnvironmentId), projectId);
  const selection = model ?? choices.fallback;
  const canSave =
    !saving && config !== null && name.trim() !== "" && role.trim() !== "" && selection !== null;

  const save = async () => {
    if (!canSave || !config || !selection || !hostId) return;
    setSaving(true);
    try {
      const bot = await matterBotsApi.create(config, {
        name: name.trim(),
        rolePrompt: role.trim(),
        avatar,
        providerInstanceId: selection.instanceId,
        model: selection.model,
        ...(selection.options ? { options: selection.options } : {}),
        projectId,
      });
      bumpMatterBots();
      onDone();
      void navigate({
        to: "/bots/matter/$botId",
        params: { botId: bot.id },
        search: hostId === primaryId ? {} : { environmentId: hostId },
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not create the bot`,
        description: matterBotErrorMessage(error),
      });
      setSaving(false);
    }
  };

  const hostLabel = hosts.find((env) => env.environmentId === hostId)?.label ?? gt`This computer`;
  const projectLabel = projects.find((p) => p.id === projectId)?.title ?? gt`No project`;
  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>New bot</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            A teammate with its own chat, memory and routines, running on one of your computers.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-4">
          <MatterBotAvatarPicker value={avatar} identity={identity} onChange={setAvatar} />
          <div data-mns-form="" className="flex flex-col gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="matter-bot-name">
                <T>Name</T>
              </Label>
              <Input
                id="matter-bot-name"
                value={name}
                autoFocus
                maxLength={128}
                placeholder={gt`Scout`}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="grid gap-1.5" data-mns-form-stacked="">
              <Label htmlFor="matter-bot-role">
                <T>Role</T>
              </Label>
              {/* The bezelled field ends on the row's hairline, not the group's edge. */}
              <div className="pe-2">
                <Textarea
                  id="matter-bot-role"
                  value={role}
                  maxLength={8000}
                  className="min-h-20"
                  placeholder={gt`Watches CI and triages failing builds. Asks before pushing anything.`}
                  onChange={(event) => setRole(event.target.value)}
                />
              </div>
            </div>
            {hosts.length > 1 ? (
              <div className="grid gap-1.5">
                <Label>
                  <T>Runs on</T>
                </Label>
                <Select
                  value={hostId}
                  onValueChange={(value) => {
                    setHostId(value as EnvironmentId);
                    setProjectId(null);
                    setModel(null);
                  }}
                >
                  <SelectTrigger size="sm" aria-label={gt`Runs on`}>
                    <SelectValue>{hostLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    {hosts.map((env) => (
                      <SelectItem key={env.environmentId} value={env.environmentId}>
                        {env.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <Label>
                <T>Project</T>
              </Label>
              <Select
                value={projectId ?? ""}
                onValueChange={(value) => setProjectId(value ? (value as ProjectId) : null)}
              >
                <SelectTrigger size="sm" aria-label={gt`Project`}>
                  <SelectValue>{projectLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup alignItemWithTrigger={false}>
                  <SelectItem value="">{gt`No project`}</SelectItem>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.title}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {hostId ? (
              <div className="grid gap-1.5">
                <Label>
                  <T>Model</T>
                </Label>
                <MatterBotModelField
                  environmentId={hostId}
                  projectId={projectId}
                  value={selection}
                  disabled={saving}
                  onChange={setModel}
                />
              </div>
            ) : null}
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        <DialogClose data-mns-cancel="" render={<Button type="button" variant="outline" />}>
          <T>Cancel</T>
        </DialogClose>
        <Button type="submit" disabled={!canSave}>
          {saving ? gt`Creating…` : gt`Create bot`}
        </Button>
      </DialogFooter>
    </form>
  );
}
