import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_MAX_ARTIFACT_VERSIONS,
  MatterBotArtifact,
} from "@t3tools/contracts/matterBotArtifacts";
import {
  MATTER_ROUTINE_INPUT_LIMIT,
  type MatterRoutineInput,
  type ScheduledTask,
} from "@t3tools/contracts/scheduledTask";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { PlusIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { matterApiConfigFor } from "../../../addons/matterApi";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { readEnvironment } from "../../../state/environments";
import { serverEnvironment } from "../../../state/server";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { Button } from "../../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../../ui/combobox";
import { Label } from "../../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { useMatterBotsQuery } from "./matterBotsApi";

const isLibrary = Schema.is(Schema.Array(MatterBotArtifact));
type InputArtifact = Pick<MatterBotArtifact, "id" | "title" | "kind" | "version">;

export function useMatterRoutineInputs({
  environmentId,
  task,
  botId,
  supported,
  available,
  stale,
  saving,
}: {
  environmentId: EnvironmentId;
  task: ScheduledTask | null;
  botId: string | undefined;
  supported: boolean;
  available: boolean;
  stale: boolean;
  saving: boolean;
}) {
  const gt = useGT();
  const initial = task?.matterInputs;
  // An unreadable binding is distinct from an operator explicitly clearing it.
  const [files, setFiles] = useState<readonly MatterRoutineInput[] | null>(
    initial?.invalid ? null : (initial?.files ?? []),
  );
  const required = !!(initial?.invalid || initial?.files.length || files?.length);
  const hostId = botId || required ? environmentId : null;
  const session = useEnvironmentSessionId(hostId);
  const prepared = Option.getOrNull(usePreparedConnection(hostId));
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const canWrite = useAtomValue(
    serverEnvironment.upsertScheduledTaskWithInputs.permissionAtom(hostId),
  );
  const config =
    prepared?.environmentId === environmentId && prepared.httpBaseUrl.trim()
      ? matterApiConfigFor(prepared)
      : null;
  const owner =
    config && session && botId
      ? JSON.stringify([environmentId, session, config.baseUrl, botId])
      : null;
  const [openedFor, setOpenedFor] = useState(owner);
  if (!openedFor && owner) setOpenedFor(owner);
  const ready = !!(
    available &&
    !stale &&
    supported &&
    owner &&
    owner === openedFor &&
    canRead &&
    canWrite
  );
  const current = useStableCallback((forOwner: string | null) => {
    const host = readEnvironment(environmentId);
    return !!(
      owner &&
      owner === forOwner &&
      host?.connection.phase === "connected" &&
      host.serverConfig?.environment.capabilities.matterRoutineInputs === true &&
      prepared &&
      readPreparedConnection(environmentId) === prepared &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope) &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
    );
  });
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const load = ready && !initial?.invalid && (adding || !!files?.length);
  const query = useMatterBotsQuery(
    load ? JSON.stringify([owner, attempt]) : null,
    async (signal) => {
      if (!config || !botId || !current(owner)) return null;
      const list = await matterBotArtifactsApi.list(config, botId, signal);
      if (!isLibrary(list) || !current(owner)) return null;
      return list
        .filter((item) => item.botId === botId && item.version <= MATTER_BOT_MAX_ARTIFACT_VERSIONS)
        .map(({ id, title, kind, version }) => ({ id, title, kind, version }));
    },
  );
  const library = load && !query.loading && !query.error ? query.data : null;
  const missing = files?.some(
    (file) => !library?.some((item) => item.id === file.artifactId && item.version >= file.version),
  );
  const disabled = saving || !ready;
  const canSave = !required || (ready && files !== null && !missing);
  const update = useStableCallback((before: typeof files, next: readonly MatterRoutineInput[]) => {
    if (!disabled && files === before && current(owner)) setFiles(next);
  });
  const change = (next: readonly MatterRoutineInput[]) => update(files, next);
  const message = !supported
    ? gt`Update this machine to edit saved inputs.`
    : stale
      ? gt`This routine changed. Reopen it to edit the latest settings.`
      : !ready
        ? gt`Reopen this routine with access to the bot’s main chat to edit saved inputs.`
        : initial?.invalid
          ? files === null
            ? gt`These inputs can’t be read. Clear them and save before adding new ones.`
            : null
          : load && !query.loading && !library
            ? gt`Couldn’t load saved inputs.`
            : library && missing
              ? gt`Replace or remove unavailable inputs before saving.`
              : null;
  const choices =
    library?.filter((item) => !files?.some((file) => file.artifactId === item.id)) ?? [];
  const count = files?.length ?? 0;
  const limit = MATTER_ROUTINE_INPUT_LIMIT;
  const field =
    required || (botId && supported) ? (
      <div data-mns-form-check="" role="group" aria-label={gt`Saved inputs`}>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>
              {count ? gt`Saved inputs · ${{ count }} of ${{ limit }}` : gt`Saved inputs`}
            </Label>
            {files === null ? (
              <Button variant="outline" size="xs" disabled={disabled} onClick={() => change([])}>
                <T>Clear inputs</T>
              </Button>
            ) : initial?.invalid || files.length >= limit ? null : (
              <InputPicker
                disabled={disabled}
                choices={choices}
                loading={query.loading}
                failed={load && !query.loading && !library}
                onOpenChange={(open) => {
                  setAdding(open);
                  if (open && !files.length) setAttempt(attempt + 1);
                }}
                onPick={(file) => {
                  setAdding(false);
                  change([...files, file]);
                }}
              />
            )}
          </div>
          {files?.map((file, index) => {
            const item = library?.find((entry) => entry.id === file.artifactId);
            const unavailable = !!library && (!item || item.version < file.version);
            const name = item?.title ?? gt`Input ${{ number: index + 1 }}`;
            const replace = (next: MatterRoutineInput) =>
              change(files.map((entry) => (entry === file ? next : entry)));
            return (
              <div key={file.artifactId} className="flex flex-wrap items-center gap-1.5 text-sm">
                <div className="min-w-0 flex-1 basis-32">
                  <div className="line-clamp-2 wrap-anywhere">{name}</div>
                  <div className="text-xs text-muted-foreground">
                    {item && item.version >= file.version ? (
                      <FileKind kind={item.kind} />
                    ) : library ? (
                      <span className="inline-flex items-center gap-1 text-warning-foreground">
                        <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                        <T>Unavailable</T>
                      </span>
                    ) : (
                      gt`Version ${{ version: file.version }}`
                    )}
                    {item && item.version > file.version
                      ? gt` · Version ${{ version: item.version }} available`
                      : null}
                  </div>
                </div>
                {item && item.version >= file.version ? (
                  <InputVersion
                    item={item}
                    version={file.version}
                    disabled={disabled}
                    onChange={(version) => replace({ ...file, version })}
                  />
                ) : library ? (
                  <span className="text-xs">{gt`Version ${{ version: file.version }}`}</span>
                ) : null}
                {choices.length > 0 ? (
                  <InputPicker
                    disabled={disabled}
                    choices={choices}
                    replace={name}
                    unavailable={unavailable}
                    onPick={replace}
                  />
                ) : null}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        disabled={disabled}
                        aria-label={gt`Remove ${{ name }}`}
                        onClick={() => change(files.filter((entry) => entry !== file))}
                      />
                    }
                  >
                    <XIcon aria-hidden />
                  </TooltipTrigger>
                  <TooltipPopup>
                    <T>Remove input</T>
                  </TooltipPopup>
                </Tooltip>
              </div>
            );
          })}
          {message || query.loading ? (
            <div
              role="status"
              className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
            >
              {library && missing ? (
                <span className="text-warning-foreground">{message}</span>
              ) : (
                (message ?? gt`Loading saved inputs…`)
              )}
              {load && !query.loading && (!library || missing) ? (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => setAttempt(attempt + 1)}
                >
                  <T>Retry</T>
                </Button>
              ) : null}
            </div>
          ) : null}
          {required && files?.length === 0 ? (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Save to remove the inputs. Copies already in the chat will stay there.</T>
            </p>
          ) : files?.length ? (
            <p className="text-xs text-muted-foreground">
              <T>
                Each run copies these versions into the bot’s main chat. Anyone who can read the
                chat can read the copies.
              </T>
            </p>
          ) : null}
        </div>
      </div>
    ) : null;
  return { files: files ?? [], required, field, canSave, isCurrent: () => current(owner) };
}

function FileKind({ kind }: { kind: InputArtifact["kind"] }) {
  const gt = useGT();
  return kind === "doc"
    ? gt`Markdown`
    : kind === "html"
      ? gt`HTML as text`
      : kind === "ui"
        ? gt`Interactive UI JSON`
        : gt`React as text`;
}

function InputPicker({
  disabled,
  choices,
  loading,
  failed,
  replace,
  unavailable,
  onOpenChange,
  onPick,
}: {
  disabled: boolean;
  choices: readonly InputArtifact[];
  loading?: boolean;
  failed?: boolean;
  replace?: string;
  unavailable?: boolean;
  onOpenChange?: (open: boolean) => void;
  onPick: (file: MatterRoutineInput) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const items = open
    ? choices.filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase()))
    : [];
  return (
    <Combobox<InputArtifact>
      open={open && !disabled}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
        if (!next) setSearch("");
      }}
      items={items}
      itemToStringLabel={(item) => item.title}
      filter={null}
      autoHighlight
      value={null}
      onValueChange={(item) => {
        if (item && items.includes(item)) onPick({ artifactId: item.id, version: item.version });
      }}
    >
      <ComboboxTrigger
        render={
          <Button
            size="xs"
            variant={unavailable ? "warning-outline" : replace ? "ghost" : "outline"}
          />
        }
        aria-label={replace ? gt`Replace ${{ name: replace }}` : gt`Add input`}
        disabled={disabled}
      >
        {replace ? (
          gt`Replace`
        ) : (
          <>
            <PlusIcon aria-hidden />
            <T>Add input</T>
          </>
        )}
      </ComboboxTrigger>
      <ComboboxPopup align="end" className="w-80">
        <ComboboxSearchInput
          aria-label={gt`Search artifacts`}
          placeholder={gt`Search artifacts`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <ComboboxEmpty>
          {loading
            ? gt`Loading saved inputs…`
            : failed
              ? gt`Couldn’t load saved inputs.`
              : search.trim()
                ? gt`No matching artifacts`
                : gt`No other saved artifacts`}
        </ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-60">
          {items.map((item, index) => (
            <ComboboxItem key={item.id} index={index} value={item}>
              <div className="min-w-0">
                <div className="truncate">{item.title}</div>
                <div className="text-xs text-muted-foreground">
                  <FileKind kind={item.kind} /> · {gt`Version ${{ version: item.version }}`}
                </div>
              </div>
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

function InputVersion({
  item,
  version,
  disabled,
  onChange,
}: {
  item: InputArtifact;
  version: number;
  disabled: boolean;
  onChange: (version: number) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const label = gt`Version ${{ version }}`;
  if (item.version === 1) return <span className="text-xs">{label}</span>;
  return (
    <Select
      value={version}
      disabled={disabled}
      open={open && !disabled}
      onOpenChange={setOpen}
      onValueChange={(next) => {
        if (next !== null) onChange(next);
      }}
    >
      <SelectTrigger
        variant="ghost"
        size="xs"
        aria-label={gt`Version ${{ version }} of ${{ title: item.title }}`}
      >
        <SelectValue>{label}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end">
        {open
          ? Array.from({ length: item.version }, (_, index) => {
              const value = item.version - index;
              return (
                <SelectItem key={value} value={value}>
                  {index === 0
                    ? gt`Version ${{ version: value }} · Latest`
                    : gt`Version ${{ version: value }}`}
                </SelectItem>
              );
            })
          : null}
      </SelectPopup>
    </Select>
  );
}
