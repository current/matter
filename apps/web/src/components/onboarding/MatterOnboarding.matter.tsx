/* oxlint-disable shadcn/no-unknown-classes -- the `mob-*` classes come from the fork stylesheet matter/onboarding.css, which loads outside Tailwind. */
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useRouter } from "@tanstack/react-router";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { t3CodeImportOffer } from "../../onboarding/t3CodeImport.matter";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { useProjects } from "../../state/entities";
import { useEnvironmentIdentities } from "../../state/environments";
import { T3Wordmark } from "../T3Wordmark";
import { Button, InlineButton } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { OnboardingExtras, useOnboardingExtras } from "./OnboardingExtras.matter";
import { OnboardingLook } from "./OnboardingLook.matter";
import { OnboardingPreview } from "./OnboardingPreview.matter";
import { OnboardingScene } from "./onboardingMotion.matter";
import { OpenFolderRow, T3CodeImportCard } from "./OnboardingProjects.matter";
import {
  AgentsSection,
  FindProjectsSection,
  ProjectsSection,
  useWelcomeAgents,
  useWelcomeImport,
} from "./WelcomePage";

const STEPS = ["agents", "projects", "look", "extras"] as const;
type Step = (typeof STEPS)[number];

/**
 * First run: agents, projects, look and extras beside a preview of the app that follows each
 * choice. Every choice applies as it is made, so leaving at any step loses nothing but an import
 * that has not started.
 */
export function MatterOnboarding({
  environmentId,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  /** `firstPrompt` goes in the new chat's composer, unsent. */
  readonly onDone: (projectRef?: ScopedProjectRef, firstPrompt?: string) => void | Promise<void>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const completedAt = useClientSettings((settings) => settings.onboardingCompletedAt);
  // Read once: finishing sets it, and the labels must not change on the way out.
  const [reopened] = useState(completedAt !== null);
  const [step, setStep] = useState<Step>("agents");
  const [scene] = useState(() => new OnboardingScene());
  const stackRef = useRef<HTMLDivElement | null>(null);
  const [addedProject, setAddedProject] = useState<ScopedProjectRef | null>(null);
  const [t3Choice, setT3Choice] = useState<"copy" | "fresh" | null>(null);
  const t3Offer = t3CodeImportOffer();

  const label =
    useEnvironmentIdentities().find((environment) => environment.environmentId === environmentId)
      ?.label ?? gt`this computer`;
  const { serverConfig, readyCount, firstClass, found } = useWelcomeAgents(environmentId);
  const readyAgents = [...firstClass, ...found].filter(
    (provider) => welcomeAgentState(provider, serverConfig?.settings) === "ready",
  );
  const extras = useOnboardingExtras(environmentId, readyAgents);
  const welcomeImport = useWelcomeImport({
    environmentId,
    projectsOpen: true,
    onDone: (projectRef) =>
      onDone(
        projectRef ?? addedProject ?? undefined,
        reopened || readyCount === 0
          ? undefined
          : gt`What does this project do, and how do I run it?`,
      ),
  });
  const { isImporting, newCount, selected } = welcomeImport;
  const router = useRouter();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fills the router's chunk cache with the chat page, so the preview turns into the app without waiting for its code
  useEffect(() => {
    void router.loadRouteChunk(router.routesById["/_chat"])?.catch(() => undefined);
  }, [router]);
  const openProjects = useProjects().filter(
    (project) => project.environmentId === environmentId && !isScratchProject(project, null),
  );
  const projectNames = [
    ...new Set([
      ...openProjects.map((project) => project.title),
      ...selected.map((candidate) => candidate.title),
      ...(t3Choice === "copy" ? (t3Offer?.projectNames ?? []) : []),
    ]),
  ];

  const index = STEPS.indexOf(step);
  const go = (next: Step) => {
    if (next === step) return;
    const panel = stackRef.current?.querySelector<HTMLElement>(`[data-step="${next}"]`);
    scene.change(() => {
      panel?.scrollTo({ top: 0 });
      flushSync(() => setStep(next));
    });
    panel?.querySelector("h1")?.focus({ preventScroll: true });
  };
  const previous = STEPS[index - 1];
  const next = STEPS[index + 1];
  const stepNames: Record<Step, string> = {
    agents: gt`Agents`,
    projects: gt`Projects`,
    look: gt`Look`,
    extras: gt`Extras`,
  };
  // Several accounts of one agent share its name.
  const readyNames = [...new Set(readyAgents.map((provider) => agentName(provider)))];
  const readyList = new Intl.ListFormat(locale, { type: "conjunction" }).format(readyNames);
  const finishLabel =
    isImporting && selected.length > 0
      ? gt`Importing…`
      : newCount > 0
        ? gt`${plural(
            { count: newCount },
            {
              one: part`Import ${{ count: newCount }} project and open`,
              other: part`Import ${{ count: newCount }} projects and open`,
            },
          )}`
        : selected.length > 0
          ? gt`Import threads and open`
          : reopened
            ? gt`Done`
            : gt`Open Matter`;

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      data-mob-page=""
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <div ref={(root) => scene.attach(root)} className="mob" data-step={step}>
        <div className="mob-column">
          <div className="mob-top">
            <nav aria-label={gt`Setup steps`}>
              {STEPS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-current={id === step ? "step" : undefined}
                  disabled={isImporting}
                  onClick={() => go(id)}
                >
                  {id === step ? <i className="mob-pill" /> : null}
                  <span>{stepNames[id]}</span>
                </button>
              ))}
            </nav>
            <InlineButton
              tone="muted"
              disabled={isImporting}
              onClick={() => void welcomeImport.finish()}
            >
              {reopened ? gt`Close` : gt`Skip setup`}
            </InlineButton>
          </div>
          <div ref={stackRef} className="mob-stack">
            <div className="mob-plates" aria-hidden />
            {/* Every step stays mounted: leaving Agents would stop an install or a sign-in. */}
            <StepPanel id="agents" current={step}>
              <AgentsSection
                environmentId={environmentId}
                label={label}
                isPrimary={false}
                setupInstanceId={undefined}
                onImportSourceEnabled={() => welcomeImport.scan?.refresh()}
                renderHeadline={(action) => (
                  <>
                    <T3Wordmark aria-hidden className="mob-mark" />
                    <h1 tabIndex={-1}>
                      <T>Welcome to Matter</T>
                    </h1>
                    <p className="mob-lead">
                      {gt`Matter runs the coding agents you already use, side by side.`}{" "}
                      {readyCount > 0
                        ? gt`${plural(
                            { count: readyNames.length },
                            {
                              one: part`${{ agents: readyList }} is ready.`,
                              other: part`${{ agents: readyList }} are ready.`,
                            },
                          )}`
                        : gt`Set up one to start.`}
                    </p>
                    {action === null ? null : <div className="mob-headline-action">{action}</div>}
                  </>
                )}
              />
              <p className="mob-note">
                <T>Matter collects no usage data.</T>
              </p>
            </StepPanel>
            <StepPanel
              id="projects"
              current={step}
              title={gt`Open a project`}
              lead={gt`A project is a folder your agents work in. Matter keeps its chats together, and any that need you move to the top of the sidebar.`}
            >
              {t3Offer === null ? null : (
                <T3CodeImportCard
                  offer={t3Offer}
                  choice={t3Choice}
                  onChoose={(choice) => scene.change(() => flushSync(() => setT3Choice(choice)))}
                />
              )}
              <div className="mob-group mob-sources">
                <OpenFolderRow
                  environmentId={environmentId}
                  disabled={isImporting}
                  onAdded={setAddedProject}
                />
                {welcomeImport.scanRequested ? (
                  <ProjectsSection
                    environmentId={environmentId}
                    scan={welcomeImport.scan}
                    projectImport={welcomeImport.projectImport}
                    isImporting={isImporting}
                    initiallyReviewing={false}
                  />
                ) : (
                  <FindProjectsSection
                    environmentId={environmentId}
                    disabled={isImporting}
                    onFind={welcomeImport.requestScan}
                  />
                )}
              </div>
            </StepPanel>
            <StepPanel
              id="look"
              current={step}
              title={gt`Choose a look`}
              lead={gt`You can change any of this later in Settings.`}
            >
              <OnboardingLook />
            </StepPanel>
            <StepPanel
              id="extras"
              current={step}
              title={gt`Off until you want them`}
              lead={gt`Matter works without any of these. You can switch them later in Settings, too.`}
            >
              <OnboardingExtras
                extras={extras}
                hasAgent={readyAgents.length > 0}
                change={(apply) => scene.change(() => flushSync(apply))}
              />
            </StepPanel>
          </div>
          <div className="mob-foot">
            <div className="mob-back" data-on={previous !== undefined || undefined}>
              <Button
                variant="outline"
                disabled={isImporting}
                onClick={() => go(previous ?? "agents")}
              >
                <T context="verb, goes to the previous step">Back</T>
              </Button>
            </div>
            {next === undefined ? (
              <Button disabled={isImporting} onClick={welcomeImport.start}>
                {finishLabel}
              </Button>
            ) : step === "agents" && readyCount === 0 ? (
              <Button variant="outline" onClick={() => go(next)}>
                <T>Continue without an agent</T>
              </Button>
            ) : (
              <Button onClick={() => go(next)}>
                <T>Continue</T>
              </Button>
            )}
          </div>
        </div>
        <OnboardingPreview
          readyAgents={readyAgents}
          projectNames={projectNames}
          bots={extras.bots.on}
          suggestions={extras.suggestions?.on ?? false}
          island={extras.island?.on ?? false}
        />
        <T3Wordmark aria-hidden className="mob-flyer" />
      </div>
    </SidebarInset>
  );
}

function StepPanel({
  id,
  current,
  title,
  lead,
  children,
}: {
  readonly id: Step;
  readonly current: Step;
  // The first step draws its own headline.
  readonly title?: string;
  readonly lead?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className="mob-step"
      data-step={id}
      data-current={id === current || undefined}
      inert={id !== current}
    >
      {title === undefined ? null : <h1 tabIndex={-1}>{title}</h1>}
      {lead === undefined ? null : <p className="mob-lead">{lead}</p>}
      {children}
    </div>
  );
}
