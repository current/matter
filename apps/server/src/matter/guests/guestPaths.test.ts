import { describe, expect, it } from "vite-plus/test";

import { makeGuestPaths } from "./guestPaths.ts";

const mac = makeGuestPaths({
  roots: ["/Users/ada/.matter/worktrees/app/fix-1", "/Users/ada/Code/My App"],
  homes: ["/Users/ada"],
});
const server = makeGuestPaths({ roots: ["/srv/app"], homes: ["/root"] });
const windows = makeGuestPaths({ roots: ["C:\\Users\\Ada\\app"], homes: ["C:\\Users\\Ada"] });

describe("what a guest reads in place of host paths", () => {
  it.each([
    // The worktree and the project it was cut from are both the project.
    ["Read /Users/ada/.matter/worktrees/app/fix-1/src/a.ts:12", "Read src/a.ts:12"],
    ["Read `/Users/ada/Code/My App/src/a.ts`.", "Read `src/a.ts`."],
    ["cd /Users/ada/Code/My\\ App && ls", "cd . && ls"],
    ["![a](file:///Users/ada/Code/My%20App/shot.png)", "![a](shot.png)"],
    ["The folder is `/Users/ada/Code/My App/`.", "The folder is `./`."],
    // Another folder of the owner's, and a name that only starts the same way.
    ["/Users/ada/.ssh/config and /Users/ada", "~/.ssh/config and ~"],
    ["/Users/ada/Code/My App-2/x", "~/Code/My App-2/x"],
    ["/Users/adam/x", "/Users/adam/x"],
    ["/host/Users/ada/x", "/host~/x"],
    ['{\\"path\\":\\"\\/Users\\/ada\\/x\\"}', '{\\"path\\":\\"~\\/x\\"}'],
    ["%2FUsers%2Fada%2Fx", "~%2Fx"],
    // Claude's own folders are named after the project's path.
    [
      "/tmp/claude-501/-Users-ada-Code-Other/tasks/1.output",
      "/tmp/claude-501/~-Code-Other/tasks/1.output",
    ],
    ["/tmp/claude-501/-Users-ada-Code-My-App/tasks/1.output", "/tmp/claude-501/tasks/1.output"],
  ])("%s", (text, shown) => {
    expect(mac.text(text)).toBe(shown);
  });

  it.each([
    ["gcc -I/srv/app/include /srv/app/a.c", "gcc -Iinclude a.c"],
    ["/backup/srv/app/a.c /srv/app-old/a.c", "/backup/srv/app/a.c /srv/app-old/a.c"],
    ["src/root/index.ts /root/.npmrc find -root", "src/root/index.ts ~/.npmrc find -root"],
  ])("%s", (text, shown) => {
    expect(server.text(text)).toBe(shown);
  });

  it.each([
    ["C:\\Users\\Ada\\app\\src\\a.ts", "src\\a.ts"],
    ['{"cwd":"c:\\\\Users\\\\ada\\\\app\\\\src"}', '{"cwd":"src"}'],
    ["C:/Users/Ada/notes.txt", "~/notes.txt"],
    ["/c/Users/Ada/notes.txt /mnt/c/Users/Ada", "~/notes.txt ~"],
    ["file:///C:/Users/Ada/app/a.png", "a.png"],
  ])("%s", (text, shown) => {
    expect(windows.text(text)).toBe(shown);
  });

  it("covers every string of a record and keeps what did not change", () => {
    const untouched = { list: ["src/a.ts"] };
    const record = {
      title: "Read /srv/app/a.c",
      input: { file_path: "/srv/app/a.c", edits: [{ old: "x /root/y" }] },
      untouched,
    };
    const shown = server.record(record);
    expect(shown).toEqual({
      title: "Read a.c",
      input: { file_path: "a.c", edits: [{ old: "x ~/y" }] },
      untouched,
    });
    expect(shown.untouched).toBe(untouched);
  });

  it("never lets out the start of a path that is still being written", () => {
    const reply = "It is in /Users/ada/Code/My App/src/a.ts, and /Users/ada/notes.";
    const seen = Array.from(
      { length: reply.length },
      (_, end) => mac.record({ streaming: true, text: reply.slice(0, end) }).text,
    );
    expect(seen.filter((text) => /\/U|ada|Code/.test(text))).toEqual([]);
    expect(mac.record({ streaming: false, text: reply }).text).toBe(
      "It is in src/a.ts, and ~/notes.",
    );
  });

  it("joins a command's output across frames, wherever a path is cut", () => {
    const output = "a /Users/ada/x\nb /Users/ada/Code/My App/y\n";
    for (let cut = 1; cut < output.length; cut += 1) {
      const show = mac.output();
      const frame = { truncated: false, running: true };
      const first = show({ ...frame, kind: "replace" as const, text: output.slice(0, cut) });
      const second = show({ ...frame, kind: "append" as const, text: output.slice(cut) });
      expect(first.text + second.text).not.toMatch(/Users|ada/);
      expect(second.text.endsWith("y\n") || cut > output.length - 3).toBe(true);
    }
    const tail = {
      kind: "replace",
      text: "sers/ada/x\n",
      truncated: true,
      running: false,
    } as const;
    expect(mac.output()(tail).text).toBe("~/x\n");
  });
});
