import {
  createFileRoute,
  redirect,
  useCanGoBack,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { NoProjectsHero } from "../components/NoProjectsHero";
import { SidebarInset } from "../components/ui/sidebar";
import { MatterOnboarding } from "../components/onboarding/MatterOnboarding.matter";
import { openFromPreview } from "../components/onboarding/onboardingMotion.matter";
import { WelcomePage } from "../components/onboarding/WelcomePage";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { takeSetupReturn } from "../onboarding/setupReturn.matter";
import { useProjects } from "../state/entities";
import {
  useEnvironmentCatalogReady,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../state/environments";

const decodeEnvironmentId = Schema.decodeOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

export const Route = createFileRoute("/welcome")({
  beforeLoad: ({ context }) => {
    const { authGateState } = context;
    if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
      throw redirect({ to: "/pair", replace: true });
    }
  },
  // `setup` names an agent to start setting up, as a chat banner's Set up button asks.
  validateSearch: (raw: Record<string, unknown>): { setup?: ProviderInstanceId | undefined } => ({
    setup: Option.getOrUndefined(decodeProviderInstanceId(raw.setup)),
  }),
  component: WelcomeRouteView,
});

function WelcomeRouteView() {
  const navigate = useNavigate();
  const router = useRouter();
  // False after a browser sign-in returns here: the entry before it is the sign-in site.
  const canGoBack = useCanGoBack();
  const hash = useLocation({ select: (location) => location.hash });
  const { setup: setupInstanceId } = Route.useSearch();
  const reviewProjects = hash.startsWith("projects:");
  const resumeAgents = hash.startsWith("agents:");
  // Sign-in and project import shortcuts carry the computer they were opened for.
  const resumeEnvironmentId =
    resumeAgents || reviewProjects
      ? Option.getOrUndefined(decodeEnvironmentId(hash.slice(hash.indexOf(":") + 1)))
      : undefined;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environments = useEnvironmentIdentities();
  const isReady = useEnvironmentCatalogReady();
  // Trust the id only once the catalog has it.
  const waitingForCatalog =
    !isReady && (resumeEnvironmentId !== undefined || primaryEnvironmentId === null);
  const resumeKnown =
    resumeEnvironmentId !== undefined &&
    environments.some((environment) => environment.environmentId === resumeEnvironmentId);
  // An import shortcut must never silently switch to a different computer.
  const environmentId =
    (resumeKnown ? resumeEnvironmentId : undefined) ??
    (reviewProjects ? null : primaryEnvironmentId);
  // A Set up asked for one computer never starts on another.
  const setupForEnvironment = resumeAgents && !resumeKnown ? undefined : setupInstanceId;
  // The root can remount this pending outlet after navigation; do not reopen setup.
  const isWelcomeRoute = useLocation({ select: ({ pathname }) => /^\/welcome\/?$/.test(pathname) });
  const [dismissed, setDismissed] = useState(false);
  const openNewThread = useNewThreadHandler();
  const hasProjects = useProjects().length > 0;
  if (waitingForCatalog) return null;
  if (environmentId === null) return <NoProjectsHero />;
  if (!isWelcomeRoute || dismissed) {
    // With a project a new chat is on its way, so this is its page before the chat is drawn.
    return hasProjects ? (
      <SidebarInset className="h-dvh min-h-0 overflow-hidden" />
    ) : (
      <NoProjectsHero />
    );
  }
  const onDone = async (projectRef?: ScopedProjectRef, prompt?: string) => {
    setDismissed(true);
    // A refused send opened setup: its message is still in that chat, so end there.
    const returnTo = resumeAgents ? takeSetupReturn() : null;
    if (returnTo !== null) {
      await navigate({ href: returnTo, replace: true });
      return;
    }
    if (projectRef !== undefined) {
      await openNewThread(projectRef, {
        replace: true,
        ...(prompt === undefined ? {} : { prompt }),
      }).catch(() => navigate({ to: "/", replace: true }));
      return;
    }
    await navigate({ to: "/", replace: true });
  };
  // A shortcut into one part of setup keeps the single page: a project import, or one agent.
  if (!reviewProjects && setupInstanceId === undefined) {
    return (
      <MatterOnboarding
        key={environmentId}
        environmentId={environmentId}
        onDone={async (projectRef, firstPrompt) => {
          const showApp = await openFromPreview();
          await onDone(projectRef, firstPrompt);
          showApp();
        }}
      />
    );
  }
  return (
    <WelcomePage
      key={environmentId}
      environmentId={environmentId}
      reviewProjects={reviewProjects}
      setupInstanceId={setupForEnvironment}
      onCancel={
        reviewProjects
          ? () => void navigate({ to: "/settings/projects", replace: true })
          : resumeAgents && canGoBack
            ? () => router.history.back()
            : undefined
      }
      onDone={onDone}
    />
  );
}
