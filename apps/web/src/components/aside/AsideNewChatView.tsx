import { AsideEffort, type AsideEffort as AsideEffortValue } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, type Msg, useGT, useMessages } from "gt-react";
import { CircleAlertIcon, GlobeIcon } from "lucide-react";
import { useRef, useState } from "react";

import { launchAsideChat } from "../../addons/asideApi";
import { useMatterApiConfig } from "../../addons/matterApi";
import { isElectron } from "../../env";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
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
import { asideErrorText, pollAsideTranscriptSoon, rememberAsideLaunchEcho } from "./asideStore";

const DEFAULT_EFFORT = "default";

const EFFORT_LABELS: Readonly<Record<AsideEffortValue | typeof DEFAULT_EFFORT, string | Msg>> = {
  default: msg({ context: "Aside reasoning effort: Aside's own default" })`Default effort`,
  off: msg({ context: "Aside reasoning effort" })`Off`,
  minimal: msg({ context: "Aside reasoning effort" })`Minimal`,
  low: msg({ context: "Aside reasoning effort" })`Low`,
  medium: msg({ context: "Aside reasoning effort" })`Medium`,
  high: msg({ context: "Aside reasoning effort" })`High`,
  xhigh: msg({ context: "Aside reasoning effort" })`Extra high`,
  max: msg({ context: "Aside reasoning effort" })`Max`,
  ultrabrowse: msg({ context: "Aside reasoning effort, its deepest browsing mode" })`Ultrabrowse`,
};

const EFFORT_ORDER: ReadonlyArray<AsideEffortValue | typeof DEFAULT_EFFORT> = [
  DEFAULT_EFFORT,
  ...AsideEffort.literals,
];

/** A new Aside chat: the composer alone, with the reasoning effort; sending launches the chat. */
export function AsideNewChatView() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const config = useMatterApiConfig();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [effort, setEffort] = useState<AsideEffortValue | typeof DEFAULT_EFFORT>(DEFAULT_EFFORT);
  const [launching, setLaunching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const launch = async (prompt: string) => {
    if (config === null) return;
    setLaunching(true);
    setError(null);
    const result = await launchAsideChat(config, {
      prompt,
      ...(effort === DEFAULT_EFFORT ? {} : { effort }),
    }).then(
      (response) => ({ ok: true as const, sessionId: response.sessionId }),
      (cause: unknown) => ({ ok: false as const, error: asideErrorText(cause) }),
    );
    setLaunching(false);
    if (!result.ok) {
      setError(result.error);
      setDraft((current) => (current.trim() === "" ? prompt : current));
      return;
    }
    const { sessionId } = result;
    rememberAsideLaunchEcho(sessionId, prompt);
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
            sending={launching}
            footerStart={
              <Select
                value={effort}
                onValueChange={(value) => {
                  if (EFFORT_ORDER.includes(value as AsideEffortValue)) {
                    setEffort(value as AsideEffortValue);
                  }
                }}
              >
                <SelectTrigger
                  size="compact"
                  variant="ghost"
                  className="w-auto min-w-0"
                  aria-label={gt`Reasoning effort`}
                  data-aside-effort=""
                >
                  <SelectValue>{m(EFFORT_LABELS[effort])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {EFFORT_ORDER.map((value) => (
                    <SelectItem key={value} value={value}>
                      {m(EFFORT_LABELS[value])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
            onSend={(text) => void launch(text)}
          />
        </div>
      </div>
    </SidebarInset>
  );
}
