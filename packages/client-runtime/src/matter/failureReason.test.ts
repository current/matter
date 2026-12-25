import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  failureReason,
  failureRemedy,
  launchRefusalText,
  type RunFailure,
} from "./failureReason.ts";

const why = (lastError: string | null, more: Partial<RunFailure> = {}) =>
  failureReason({ lastError, ...more }, mSource);

describe("failureReason", () => {
  it("leads with the reason in place of the server's opening", () => {
    expect(
      why(
        'The agent did not accept the model "gpt-9". Choose another model for this provider, then retry.',
      ),
    ).toBe("Can't use the model gpt-9");
    expect(
      why(
        "The provider could not start this turn: the previous turn is still running. Retry the turn.",
      ),
    ).toBe("The last turn is still running");
    // The guidance mentions being signed in; the reason is that it never opened.
    expect(
      why(
        "The provider session could not be opened. Check that the provider is installed and signed in, then retry the turn.",
      ),
    ).toBe("The agent couldn't start");
  });

  it("goes by the code or class when the words say less", () => {
    expect(why("Something", { lastErrorCode: "t3_workspace_missing" })).toBe(
      "The project folder is missing",
    );
    expect(why("exit 1", { lastErrorCode: "process_exited_nonzero" })).toBe(
      "The agent quit unexpectedly",
    );
    expect(why("socket hang up", { lastErrorClass: "transport_error" })).toBe(
      "Lost the connection to the agent",
    );
  });

  it("keeps another error's first sentence, without its wrapping", () => {
    expect(why("\n  Provider exited (code 1)\nstack…")).toBe("Provider exited (code 1)");
    expect(why('API Error: 500 Internal server error {"type":"error"}')).toBe(
      "500 Internal server error",
    );
    expect(why("Claude Code 2.1.3 is too old. Update it, then retry.")).toBe(
      "Claude Code 2.1.3 is too old",
    );
    expect(why("x".repeat(300))?.length).toBe(140);
  });

  it("names what sending again wouldn't fix", () => {
    const remedy = (lastError: string, more: Partial<RunFailure> = {}) =>
      failureRemedy({ lastError, ...more });
    expect(remedy('The agent did not accept the model "gpt-9".')).toBe("model");
    expect(remedy("Limit reached", { lastErrorClass: "usage_limit" })).toBe("model");
    expect(remedy("Authentication failed.")).toBe("sign-in");
    expect(
      remedy(
        "The provider session could not be opened. Check that the provider is installed and signed in, then retry the turn.",
      ),
    ).toBeNull();
  });

  it("says nothing when the error doesn't", () => {
    expect(why(null)).toBeNull();
    expect(why("Provider turn failed.")).toBeNull();
  });
});

it("says why a chat was refused without the folder it was for", () => {
  expect(
    launchRefusalText(
      'Base ref "main" does not resolve to a commit in project "Aurora" (/Users/ada/work (old)/aurora).',
      mSource,
    ),
  ).toBe("Can't find the branch main in Aurora. Choose another branch and send again.");
  expect(launchRefusalText('Branch "fix" already exists in project "Aurora".', mSource)).toBe(
    'Branch "fix" already exists in project "Aurora".',
  );
  expect(launchRefusalText("Could not read it (/srv/aurora).", mSource)).toBe("Could not read it.");
});
