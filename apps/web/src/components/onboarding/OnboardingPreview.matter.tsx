/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*`, `mts-*` and `mfs-*` classes come from fork stylesheets (matter/onboarding.css, matter/timeline-sidebar.css), which load outside Tailwind. */
import type { MatterBotAvatar as MatterBotAvatarValue } from "@t3tools/contracts/matterNativeBots";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import { T, useGT } from "gt-react";
import { ArrowUpIcon, ChevronRightIcon, PlusIcon } from "lucide-react";

import { observeResize } from "../../lib/observeResize";
import { MatterBotAvatar } from "../bots/matter/MatterBotAvatar";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProjectMonogram } from "../ProjectMonogram";
import {
  ChecklistGlyph,
  ComposeGlyph,
  PullRequestOpenGlyph,
  SpinnerGlyph,
} from "../sidebar/matter/MatterTimelineIcons";
import { T3Wordmark } from "../T3Wordmark";

interface PreviewAgent {
  readonly driver: ServerProvider["driver"];
  readonly name: string;
  readonly ready: boolean;
}

const EXAMPLE_PROJECTS = ["storefront", "api", "docs"];
const EXAMPLE_AGENTS: ReadonlyArray<PreviewAgent> = [
  { driver: ProviderDriverKind.make("claudeAgent"), name: "Claude", ready: false },
  { driver: ProviderDriverKind.make("codex"), name: "Codex", ready: false },
];
const PROJECT_COLORS = ["orange", "green", "violet"] as const;
const PREVIEW_BOTS: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
}> = [
  { id: "preview-ada", name: "Ada", avatar: { kind: "mascot", shape: 1, color: "violet" } },
  { id: "preview-otto", name: "Otto", avatar: { kind: "mascot", shape: 4, color: "orange" } },
];

/** The width the preview is drawn at, before it is scaled into the stage. */
const DRAWN_WIDTH = 880;

/** Gives the preview the window's own shape, so it can grow into it, and the scale that fits. */
function fitPreview(screen: HTMLElement | null) {
  if (screen === null) return;
  const fit = () => {
    const shape = window.innerHeight / window.innerWidth;
    const height = Math.min(660, Math.max(540, DRAWN_WIDTH * shape));
    const scale = Math.min(
      1.1,
      (screen.clientWidth - 72) / DRAWN_WIDTH,
      (screen.clientHeight - 112) / height,
    );
    screen.style.setProperty("--mob-h", `${height}px`);
    screen.style.setProperty("--mob-fit", String(Math.max(0.3, scale)));
  };
  fit();
  return observeResize(screen, fit);
}

/**
 * A still of the app beside the setup steps. It reads the app's own theme and font tokens and the
 * sidebar's own stylesheet, so each choice shows here as it will look.
 */
export function OnboardingPreview({
  readyAgents,
  projectNames,
  bots,
  suggestions,
  island,
}: {
  readonly readyAgents: ReadonlyArray<ServerProvider>;
  readonly projectNames: ReadonlyArray<string>;
  readonly bots: boolean;
  readonly suggestions: boolean;
  readonly island: boolean;
}) {
  const gt = useGT();
  const agents: ReadonlyArray<PreviewAgent> =
    readyAgents.length === 0
      ? EXAMPLE_AGENTS
      : readyAgents.map((provider) => ({
          driver: provider.driver,
          name: agentName(provider),
          ready: true,
        }));
  const projects = projectNames.length === 0 ? EXAMPLE_PROJECTS : projectNames;
  const agentAt = (index: number) => agents[index % agents.length]!;
  const projectAt = (index: number) => {
    const position = index % projects.length;
    return { name: projects[position]!, color: PROJECT_COLORS[position % PROJECT_COLORS.length]! };
  };
  const lead = agentAt(0);
  const row = (
    index: number,
    title: string,
    status: string,
    tone?: "needs" | "running" | "open",
  ) => (
    <PreviewRow
      title={title}
      project={projectAt(index)}
      agent={agentAt(index)}
      status={status}
      tone={tone}
    />
  );

  return (
    <div
      className="mob-stage"
      role="img"
      aria-label={gt`Preview of Matter with example chats. It follows your choices.`}
    >
      <div ref={fitPreview} className="mob-screen" inert>
        <div className="mob-island" data-on={island || undefined}>
          <span className="mob-island-dot" />
          <span>
            <T>1 needs you</T>
          </span>
          <SpinnerGlyph className="mob-island-glyph" />
        </div>
        <div className="mob-window">
          <div className="mob-lights">
            <i />
            <i />
            <i />
          </div>
          <div className="mfs mts mlf mob-sidebar">
            <div className="mts-brand">
              <span className="mfs-wn">
                <T3Wordmark aria-hidden className="mfs-logo" />
                <span>{"Matter"}</span>
              </span>
            </div>
            <div className="mts-nav">
              <span className="mts-ni" data-primary="">
                <ComposeGlyph />
                <span>
                  <T>New thread</T>
                </span>
              </span>
              <span className="mts-ni">
                <ChecklistGlyph />
                <span>
                  <T>Tasks</T>
                </span>
              </span>
              <span className="mts-ni">
                <PullRequestOpenGlyph />
                <span>
                  <T>Pull requests</T>
                </span>
              </span>
            </div>
            <div className="mob-bots" data-on={bots || undefined}>
              <p className="mts-sec mlf-sec">
                <T>Bots</T>
              </p>
              {PREVIEW_BOTS.map((bot) => (
                <div key={bot.id} className="mob-bot">
                  <MatterBotAvatar avatar={bot.avatar} identity={bot.id} size={22} still />
                  <span>{bot.name}</span>
                </div>
              ))}
            </div>
            <div className="mob-rows">
              <p className="mts-sec mlf-sec" data-kind="needs">
                <T>Needs you</T>
              </p>
              {row(1, gt`Add search to orders`, gt`Needs you`, "needs")}
              <p className="mts-sec mlf-sec">
                <T>Active</T>
              </p>
              {row(2, gt`Speed up the test run`, gt`Working`, "running")}
              <p className="mts-sec mlf-sec">
                <T>Today</T>
              </p>
              {row(0, gt`Fix the checkout total`, gt`2m`, "open")}
              {row(1, gt`Rewrite the setup guide`, gt`3h`)}
            </div>
          </div>
          <div className="mob-page">
            <p className="mob-page-title">
              <span key={projectAt(0).name} className="mob-new">
                {projectAt(0).name}
              </span>
              <span>
                <T>Fix the checkout total</T>
              </span>
            </p>
            <div className="mob-card">
              <div className="mob-chat">
                <p className="mob-bubble">
                  <T>The checkout total is a cent off for some carts. Find out why and fix it.</T>
                </p>
                <p className="mob-work">
                  <T>Worked for 1m 12s</T>
                  <ChevronRightIcon />
                </p>
                <p className="mob-reply">
                  <T>
                    Each line item was rounded before the total was added up. I moved the rounding
                    to the end, so the total now matches the receipt.
                  </T>
                </p>
                <p className="mob-bubble">
                  <T>Do refunds have the same problem?</T>
                </p>
                <p className="mob-work">
                  <T>Worked for 38s</T>
                  <ChevronRightIcon />
                </p>
                <p className="mob-reply">
                  <T>
                    Yes, in one place. I fixed it the same way and added a test for each case. Both
                    pass.
                  </T>
                </p>
              </div>
              <div className="mob-composer">
                <p className="mob-draft" data-suggested={suggestions || undefined}>
                  <span>
                    <T>Ask for changes</T>
                  </span>
                  <span>
                    <T>Open a pull request with this fix</T> <kbd>{"Tab"}</kbd>
                  </span>
                </p>
                <div className="mob-tools">
                  <PlusIcon />
                  <span className="mob-model" data-ready={lead.ready || undefined}>
                    <ProviderInstanceIcon
                      driverKind={lead.driver}
                      displayName={lead.name}
                      iconClassName="size-3.5"
                    />
                    {lead.name}
                  </span>
                  <span className="mob-send">
                    <ArrowUpIcon />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PreviewRow({
  title,
  project,
  agent,
  status,
  tone,
}: {
  readonly title: string;
  readonly project: { readonly name: string; readonly color: (typeof PROJECT_COLORS)[number] };
  readonly agent: PreviewAgent;
  readonly status: string;
  readonly tone: "needs" | "running" | "open" | undefined;
}) {
  return (
    <div className="mts-row mlf-row mob-row" data-active={tone === "open" || undefined}>
      <span className="mts-l1">
        <span key={project.name} className="mts-pi mob-new">
          <ProjectMonogram
            text={project.name.slice(0, 1).toUpperCase()}
            color={project.color}
            className="size-3.5"
          />
        </span>
        <span className="mts-t">{title}</span>
        {tone === "needs" ? <span className="mts-need" /> : null}
        {tone === "running" ? <SpinnerGlyph className="mts-spin" /> : null}
      </span>
      <span className="mts-l2">
        <span className="mts-pi mlf-l2-provider mob-agent" data-ready={agent.ready || undefined}>
          <ProviderInstanceIcon
            driverKind={agent.driver}
            displayName={agent.name}
            iconClassName="size-3"
          />
        </span>
        <span key={project.name} className="mts-proj mob-new">
          {project.name}
        </span>
        <span className="mob-status" data-tone={tone}>
          {status}
        </span>
      </span>
    </div>
  );
}
