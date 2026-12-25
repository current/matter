import { describe, expect, it } from "vite-plus/test";

import { makeGuestPaths } from "./guestPaths.ts";

const mac = makeGuestPaths({
  roots: ["/Users/ada/.matter/worktrees/app/fix-1", "/Users/ada/Code/My App"],
  homes: ["/Users/ada"],
});
const server = makeGuestPaths({ roots: ["/srv/app"], homes: ["/root"] });
const container = makeGuestPaths({ roots: ["/app"], homes: ["/root"] });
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
    ["\\u002fUsers\\u002fada\\u002fx &#x2F;Users&#47;ada&#x2F;x", "~\\u002fx ~&#x2F;x"],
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
    ["/srv/app-old/a.c /srv/app.old", "/srv/app-old/a.c /srv/app.old"],
    // Whatever stands right before it: a letter there can belong to an escape or a scheme.
    ['{"stdout":"2 files\\n/srv/app/a.c\\t/srv/app/b.c"}', '{"stdout":"2 files\\na.c\\tb.c"}'],
    [
      "\x1b[90m/srv/app\x1b[39m \x1b[1;32m/srv/app/a.c\x1b[0m",
      "\x1b[90m.\x1b[39m \x1b[1;32ma.c\x1b[0m",
    ],
    ["?cwd=x%3D%2Fsrv%2Fapp%2Fa.c", "?cwd=x%3Da.c"],
    ["/@fs/srv/app/a.c vscode://file/srv/app/a.c", "/@fsa.c vscode://filea.c"],
    ["\\u002fsrv\\u002fapp\\u002fa.c &#x2F;srv&#x2F;app&#x2F;a.c", "a.c a.c"],
    ["-srv-app /x/-srv-app/1.output", ". /x/1.output"],
    ["src/root/index.ts /root/.npmrc find -root", "src/root/index.ts ~/.npmrc find -root"],
  ])("%s", (text, shown) => {
    expect(server.text(text)).toBe(shown);
  });

  // A name of one word is common, so it only counts where a path can start.
  it.each([
    ["/app/a.c src/app/a.c", "a.c src/app/a.c"],
    ["\\n/app/a.c \x1b[90m/app/b.c x%3D%2Fapp%2Fc.c", "\\na.c \x1b[90mb.c x%3Dc.c"],
    ["/@fs/app/a.c vscode://file/app/a.c", "/@fsa.c vscode://filea.c"],
    ["\\n/root/.ssh/id \x1b[90m/root/x src/root", "\\n~/.ssh/id \x1b[90m~/x src/root"],
  ])("%s", (text, shown) => {
    expect(container.text(text)).toBe(shown);
  });

  // From every slash of the run on, this took minutes.
  it.each(["/", "\\", "\\/", "%2F", "%25", "\\u002f", "&#x2F;", "/srv", "[1m", "-"])(
    "reads a long run of %s in one pass",
    (part) => {
      const run = part.repeat(200_000);
      for (const paths of [server, container, windows]) expect(paths.text(run) === run).toBe(true);
    },
  );

  it.each([
    ["D:\\work\\a.ts nD:\\work\\b.ts", "a.ts nb.ts"],
    ["\x1b[90mD:/work/a.ts", "\x1b[90ma.ts"],
  ])("%s", (text, shown) => {
    expect(makeGuestPaths({ roots: ["D:\\work"], homes: [] }).text(text)).toBe(shown);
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
    expect(server.output()({ ...tail, text: "v/app/x\n" }).text).toBe("./x\n");
  });
});
