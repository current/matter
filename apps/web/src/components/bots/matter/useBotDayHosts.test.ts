import {
  BearerConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentId,
  type AuthSessionState,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AtomRegistry, AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { environmentPresentations } from "../../../state/presentation";
import { environmentSession } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { botDayHost, currentBotDayHost } from "./useBotDayHosts";

it("retires a brief on session or machine replacement, even when the Crew roster stays cached", () => {
  const id = EnvironmentId.make("host");
  const target = new BearerConnectionTarget({ environmentId: id, label: "Work", connectionId: id });
  const prepared: PreparedConnection = {
    environmentId: id,
    label: "Work",
    target,
    httpAuthorization: null,
    httpBaseUrl: "https://host.test",
    socketUrl: "wss://host.test/ws",
  };
  const grant = (name: string, read = true) =>
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      sessionId: AuthSessionId.make(name),
      permissions: read ? [AuthOrchestrationReadScope] : [],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test",
      },
    });
  const session = Atom.make(grant("original"));
  const connection = Atom.make(Option.some(prepared));
  using _session = vi.spyOn(environmentSession, "sessionStateAtom").mockReturnValue(session);
  using _connection = vi
    .spyOn(environmentSession, "preparedConnectionValueAtom")
    .mockReturnValue(connection);
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentPresentations.presentationAtom(id),
        {
          entry: { enabled: true, target, profile: Option.none() },
          connection: { phase: "connected", traceId: null, error: null },
          serverConfig: null,
          refusedRouteIds: [],
        },
      ],
      [environmentShell.statusAtom(id), "live"],
    ],
  });
  try {
    const access = botDayHost(id);
    registry.mount(access);
    const first = registry.get(access)!;
    expect(first?.environmentId).toBe(id);
    registry.set(session, grant("original"));
    expect(currentBotDayHost(registry, first)).toBe(true);
    registry.set(session, grant("replacement"));
    expect(currentBotDayHost(registry, first)).toBe(false);
    expect(registry.get(access)?.sessionId).toBe("replacement");
    registry.set(session, grant("replacement", false));
    expect(registry.get(access)).toBeNull();
    registry.set(session, grant("replacement"));
    registry.set(
      connection,
      Option.some({ ...prepared, environmentId: EnvironmentId.make("other") }),
    );
    expect(registry.get(access)).toBeNull();
  } finally {
    registry.dispose();
  }
});
