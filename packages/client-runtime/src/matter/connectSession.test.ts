import { describe, expect, it, vi } from "vite-plus/test";

import { endDeadConnectSession } from "./connectSession.ts";

const clerkAnswering = (error: unknown) => ({
  session: { getToken: () => Promise.reject(error) },
  signOut: vi.fn(() => Promise.resolve()),
});

describe("endDeadConnectSession", () => {
  it("signs out once Clerk says the session is gone", async () => {
    const clerk = clerkAnswering(Object.assign(new Error("No session was found"), { status: 404 }));
    await expect(endDeadConnectSession(clerk)).resolves.toBe(true);
    expect(clerk.signOut).toHaveBeenCalledOnce();
  });

  it("stays signed in while Clerk can't be reached or fails", async () => {
    for (const error of [new TypeError("Failed to fetch"), { status: 503 }]) {
      const clerk = clerkAnswering(error);
      await expect(endDeadConnectSession(clerk)).resolves.toBe(false);
      expect(clerk.signOut).not.toHaveBeenCalled();
    }
  });
});
