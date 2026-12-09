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
import { AsideLaunchControls } from "./AsideLaunchControls";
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
  // The prompt being launched, shown as the chat's first message until the chat page takes over.
  const [launching, setLaunching] = useState<CloudEcho | null>(null);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the models, modes and profiles Aside offers on this Mac
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    // Without options the controls keep Aside's defaults, so a failed read needs no notice.
    void fetchAsideLaunchOptions(config, { signal: controller.signal }).then(setOptions, () => {});
    return () => controller.abort();
  }, [config]);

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
      (response) => ({ ok: true as const, sessionId: response.sessionId }),
      (cause: unknown) => ({ ok: false as const, error: asideErrorText(cause) }),
    );
    if (!result.ok) {
      setLaunching(null);
      setError(result.error);
      setDraft((current) => (current.trim() === "" ? prompt : current));
      return;
    }
    const { sessionId } = result;
    rememberAsideLaunchEcho(sessionId, echo);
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
              {() => (
                <AsideComposer
                  notices={notices}
                  draft={draft}
                  onDraftChange={setDraft}
                  textareaRef={textareaRef}
                  placeholder={gt`Ask Aside to find, compare or do something on the web`}
                  disabledReason={config === null ? gt`Connecting…` : null}
                  running={false}
                  stopping={false}
                  sending={launching !== null}
                  footerStart={
                    <AsideLaunchControls
                      options={options}
                      choices={choices}
                      onChange={setChoices}
                    />
                  }
                  onSend={(text) => void launch(text)}
                />
              )}
            </AsideTimeline>
          ) : (
            <>
              <Empty className="flex-1">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <GlobeIcon aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>{gt`Ask Aside`}</EmptyTitle>
                  <EmptyDescription>
                    {gt`Aside browses for you on this Mac. Follow along here, from any device.`}
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
              <AsideComposer
                notices={notices}
                draft={draft}
                onDraftChange={setDraft}
                textareaRef={textareaRef}
                placeholder={gt`Ask Aside to find, compare or do something on the web`}
                disabledReason={config === null ? gt`Connecting…` : null}
                running={false}
                stopping={false}
                sending={launching !== null}
                footerStart={
                  <AsideLaunchControls options={options} choices={choices} onChange={setChoices} />
                }
                onSend={(text) => void launch(text)}
              />
            </>
          )}
        </div>
      </div>
    </SidebarInset>
  );
}
