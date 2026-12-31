import { EnvironmentId, GuestShareId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGuestShare } from "@t3tools/contracts/guestShare";
import * as DateTime from "effect/DateTime";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { Slot, sharing, created } = vi.hoisted(() => ({
  Slot: ({ children }: { children?: ReactNode }) => children,
  created: {
    share: undefined as ThreadGuestShare | null | undefined,
    updatedAt: "1970-01-01T00:00:00.000Z",
    command: vi.fn(),
  },
  sharing: { messages: [] as Array<{ status: "pending" | "dismissed" }> },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  ScrollView: Slot,
  View: Slot,
  Share: {},
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {} }),
  usePreventRemove: () => {},
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: { value: unknown }, select?: (value: unknown) => unknown) =>
    select
      ? select(atom.value)
      : atom.value === "thread"
        ? { projection: { thread: { updatedAt: DateTime.makeUnsafe(created.updatedAt) } } }
        : atom.value,
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { createGuestShare: { permissionAtom: () => ({ value: true }) } },
  environmentServerConfigsAtom: {},
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    threadAtom: () => ({ value: "thread" }),
    statusAtom: () => ({ value: "ready" }),
    errorAtom: () => ({ value: null }),
  },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => created.command }));
vi.mock("./ThreadGuestShareBar", () => ({
  useThreadGuestShare: () =>
    created.share !== undefined
      ? created.share
      : {
          guestName: null,
          expiresAt: "1970-01-01T00:00:01.000Z",
          messages: sharing.messages,
        },
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Slot }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress?: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Slot }));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    selected,
    onSelect,
  }: {
    selected: string;
    onSelect: (v: string) => void;
  }) => <button data-access={selected} onClick={() => onSelect("view")} />,
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: () => null }));
vi.mock("../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ choose: () => {} }));
vi.mock("../../native/StackHeader", () => ({ NativeStackScreenOptions: () => null }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: () => true }));

import { type GuestLinkLastsPickerProps, ThreadGuestShareSheet } from "./ThreadGuestShareSheet";

const Lasts = (props: GuestLinkLastsPickerProps) => `${props.title}: ${props.value}`;

it.each(["expired", "stopped", "redeemed"] as const)(
  "handles created link visibility when %s, while keeping reusable links visible after guests join",
  async (change) => {
    created.share = undefined;
    created.updatedAt = "1970-01-01T00:00:00.000Z";
    sharing.messages = [];
    const share: ThreadGuestShare = {
      id: GuestShareId.make("created"),
      host: "env.t3.test",
      createdAt: "1970-01-01T00:00:00.100Z",
      expiresAt: change === "expired" ? "1970-01-01T00:00:01.000Z" : null,
      guestName: null,
      messages: [],
    };
    const url = "https://env.t3.test/guest#invite";
    created.command.mockResolvedValue({ _tag: "Success", value: { url, share } });
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    const root = createRoot(container);
    const renderSheet = () =>
      root.render(
        <ThreadGuestShareSheet
          route={{
            params: {
              environmentId: EnvironmentId.make("test"),
              threadId: ThreadId.make("thread"),
            },
          }}
        />,
      );
    try {
      await act(renderSheet);
      await act(async () =>
        [...container.querySelectorAll("button")]
          .find((b) => b.textContent?.startsWith("Create"))!
          .click(),
      );
      expect(container.textContent).toContain(url);
      created.share = share;
      created.updatedAt = share.createdAt;
      await act(renderSheet);
      expect(container.textContent).toContain(url);
      expect(container.textContent).toContain("Copy");
      if (change === "expired") {
        await act(() => vi.advanceTimersByTimeAsync(1000));
      } else {
        created.updatedAt = "1970-01-01T00:00:00.200Z";
        created.share =
          change === "redeemed" ? { ...share, guestName: "Sam", guestNames: ["Sam"] } : null;
        await act(renderSheet);
      }
      if (change === "redeemed") {
        expect(container.textContent).toContain(url);
        expect(container.textContent).toContain("Copy");
      } else {
        expect(container.textContent).not.toContain(url);
        expect(container.textContent).not.toContain("Copy");
        expect(container.textContent).not.toContain("Share");
      }
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
      created.command.mockReset();
      created.share = undefined;
    }
  },
);

it("starts the access picker on the live link's, once that has loaded, and keeps what is picked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  created.share = null;
  const container = document.createElement("div");
  const sheet = createRoot(container);
  const render = () =>
    act(() =>
      sheet.render(
        <ThreadGuestShareSheet
          route={{
            params: {
              environmentId: EnvironmentId.make("test"),
              threadId: ThreadId.make("thread"),
            },
          }}
        />,
      ),
    );
  const picker = () => container.querySelector<HTMLButtonElement>("[data-access]")!;
  try {
    await render();
    expect(picker().dataset.access).toBe("view");
    created.share = {
      id: GuestShareId.make("live"),
      host: "env.t3.test",
      access: "full",
      createdAt: "1970-01-01T00:00:00.100Z",
      expiresAt: null,
      guestName: "Sam",
      messages: [],
    };
    await render();
    expect(picker().dataset.access).toBe("full");
    await act(() => picker().click());
    expect(picker().dataset.access).toBe("view");
  } finally {
    act(() => sheet.unmount());
    vi.unstubAllGlobals();
    created.share = undefined;
  }
});

it("pins the button under the form where the choice of how long is drawn for it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  created.share = null;
  const container = document.createElement("div");
  const sheet = createRoot(container);
  try {
    await act(() =>
      sheet.render(
        <ThreadGuestShareSheet
          route={{
            params: {
              environmentId: EnvironmentId.make("test"),
              threadId: ThreadId.make("thread"),
            },
          }}
          LastsPicker={Lasts}
        />,
      ),
    );
    expect(container.textContent).toContain("Link lasts: 7");
    // Nothing between the last choice and the button says the form's sentence again.
    expect(container.textContent).toMatch(/Link lastsLink lasts: 7Create link$/);
  } finally {
    act(() => sheet.unmount());
    vi.unstubAllGlobals();
    created.share = undefined;
  }
});
