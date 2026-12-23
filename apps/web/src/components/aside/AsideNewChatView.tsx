import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import {
  ASIDE_DEFAULT_LAUNCH_CHOICES,
  ASIDE_DEFAULT_LAUNCH_OPTIONS,
  asideLaunchBody,
  type AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleAlertIcon, GlobeIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { fetchAsideLaunchOptions, launchAsideChat } from "../../addons/asideApi";
import { useMatterApiConfig } from "../../addons/matterApi";
import { isElectron } from "../../env";
import { randomUUID } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { cloudEchoMessage, type CloudEcho } from "../cloud/claudeCloudTranscript.logic";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { AsideComposer } from "./AsideComposer";
import { AsideCrumb } from "./AsideChatView";
import {
  AsideLaunchOptionsMenu,
  AsideModelPicker,
  AsidePermissionControl,
} from "./AsideLaunchControls";
import { asideErrorText, pollAsideTranscriptSoon, rememberAsideLaunchEcho } from "./asideStore";
import { AsideTimeline } from "./AsideTimeline";

const NO_ROWS: ReadonlyArray<never> = [];

/** A new Aside chat: the composer alone, with Aside's launch choices; sending launches the chat. */
export function AsideNewChatView() {
  const gt = useGT();
  const navigate = useNavigate();
  const config = useMatterApiConfig();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [options, setOptions] = useState<AsideLaunchOptions>(ASIDE_DEFAULT_LAUNCH_OPTIONS);
  const [choices, setChoices] = useState(ASIDE_DEFAULT_LAUNCH_CHOICES);
  // Folder access must show before a launch, so Send waits until Aside's options are read.
  const [optionsStatus, setOptionsStatus] = useState<"loading" | "ready" | "failed">("loading");
  const readOptions = (signal?: AbortSignal) => {
    if (config === null) return;
    void fetchAsideLaunchOptions(config, signal ? { signal } : {}).then(
      (read) => {
        setOptions(read);
        setOptionsStatus("ready");
      },
      () => {
        if (!signal?.aborted) setOptionsStatus("failed");
      },
    );
  };
  // The prompt being launched, shown as the chat's first message until the chat page takes over.
  const [launching, setLaunching] = useState<CloudEcho | null>(null);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the models, modes and profiles Aside offers on this Mac
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void fetchAsideLaunchOptions(config, { signal: controller.signal }).then(
      (read) => {
        setOptions(read);
        setOptionsStatus("ready");
      },
      () => {
        if (!controller.signal.aborted) setOptionsStatus("failed");
      },
    );
    return () => controller.abort();
  }, [config]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- puts the caret in the prompt when the page opens, as a new thread does
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  const launch = async (prompt: string) => {
    if (config === null) return;
    const echo: CloudEcho = {
      id: randomUUID(),
      text: prompt,
      createdAt: new Date().toISOString(),
      knownUserItemIds: new Set(),
    };
    setLaunching(echo);
    setError(null);
    const result = await launchAsideChat(config, asideLaunchBody(prompt, choices, options)).then(
      (response) => ({ ok: true as const, ...response }),
      (cause: unknown) => ({ ok: false as const, error: asideErrorText(cause) }),
    );
    if (!result.ok) {
      setLaunching(null);
      setError(result.error);
      setDraft((current) => (current.trim() === "" ? prompt : current));
      return;
    }
    const { sessionId } = result;
    rememberAsideLaunchEcho(sessionId, echo, result.session);
    pollAsideTranscriptSoon(sessionId);
    await navigate({ to: "/aside/$sessionId", params: { sessionId } });
  };

  const notices: Array<ComposerBannerStackItem> =
    error === null
      ? []
      : [
          {
            id: "launch-error",
            variant: "error",
            icon: <CircleAlertIcon />,
            title: gt`Couldn't start the chat`,
            description: error,
            dismissLabel: gt`Dismiss error`,
            onDismiss: () => setError(null),
          },
        ];

  const primaryEnvironment = usePrimaryEnvironment();
  const hostLabel = primaryEnvironment?.label ?? null;
  const offline = config === null && primaryEnvironment?.connection.phase !== "connecting";
  const controls = { options, choices, onChange: setChoices };
  const composer = (
    <AsideComposer
      notices={notices}
      draft={draft}
      onDraftChange={setDraft}
      textareaRef={textareaRef}
      placeholder={gt`Give Aside a task or ask anything`}
      disabledReason={
        config === null
          ? offline
            ? hostLabel
              ? gt`${{ label: hostLabel }} is offline`
              : gt`No computer connected`
            : gt`Connecting…`
          : null
      }
      running={false}
      stopping={false}
      sending={launching !== null}
      sendBlocked={optionsStatus !== "ready"}
      footerStart={<AsideLaunchOptionsMenu {...controls} />}
      footerEnd={<AsideModelPicker {...controls} />}
      tray={
        <>
          <span data-aside-host="">
            {hostLabel === null ? gt`Aside` : gt`Aside on ${{ host: shortHostLabel(hostLabel) }}`}
          </span>
          {offline ? (
            <span data-aside-permission-pending="">{gt`Offline`}</span>
          ) : optionsStatus === "ready" ? (
            <AsidePermissionControl {...controls} />
          ) : optionsStatus === "loading" ? (
            <span data-aside-permission-pending="">{gt`Reading folder access…`}</span>
          ) : (
            <button
              type="button"
              data-aside-permission-retry=""
              onClick={() => {
                setOptionsStatus("loading");
                readOptions();
              }}
            >
              {gt`Couldn't read folder access · Retry`}
            </button>
          )}
        </>
      }
      onSend={(text) => void launch(text)}
    />
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron}>
        <WorkspaceBreadcrumb ariaLabel={gt`Aside breadcrumb`} className="flex-1">
          <AsideCrumb />
          <WorkspaceBreadcrumbSeparator>
            <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
          </WorkspaceBreadcrumbSeparator>
          <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
            <h1 className="min-w-0">
              <WorkspaceBreadcrumbText>{gt`New chat`}</WorkspaceBreadcrumbText>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>

      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        <div data-chat-canvas className="flex h-full min-h-0 flex-col">
          {launching !== null ? (
            <AsideTimeline
              sessionId="new"
              rows={NO_ROWS}
              optimisticMessages={[cloudEchoMessage(launching)]}
              isWorking
              workStartedAt={launching.createdAt}
              awaitingUser={false}
            >
              {() => composer}
            </AsideTimeline>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <div className="my-auto flex flex-col gap-6 py-6">
                <Empty className="flex-none">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <GlobeIcon aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>{gt`Ask Aside`}</EmptyTitle>
                    <EmptyDescription>
                      {hostLabel === null
                        ? gt`Aside browses on your connected Mac. Follow along here, from any device.`
                        : gt`Aside browses on ${{ host: hostLabel }}. Follow along here, from any device.`}
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
                {composer}
              </div>
            </div>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
