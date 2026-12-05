import { describe, expect, it } from "vite-plus/test";

import { withJoinedWordInk } from "./commandInk.ts";

const FG = "#0A0A0A";
const ARG = "#8f4e17";
const CMD = "#693acf";
const OP = "#08c0ef";
const PUNCT = "#636363";

const colors = (line: ReadonlyArray<{ content: string; color?: string | null }>) =>
  withJoinedWordInk(line, FG).map((token) => [token.content, token.color]);

describe("withJoinedWordInk", () => {
  it("gives a scope's @ its package name's colour", () => {
    expect(
      colors([
        { content: "pnpm ", color: CMD },
        { content: "--filter ", color: ARG },
        { content: "@", color: "#0a0a0a" },
        { content: "t3tools/web build", color: ARG },
      ]),
    ).toEqual([
      ["pnpm ", CMD],
      ["--filter ", ARG],
      ["@", ARG],
      ["t3tools/web build", ARG],
    ]);
  });

  it("joins every unscoped piece of one word, leading runs included", () => {
    expect(
      colors([
        { content: "scp ", color: CMD },
        { content: "user", color: ARG },
        { content: "@", color: FG },
        { content: "host", color: ARG },
        { content: ":", color: FG },
        { content: "/tmp ", color: ARG },
        { content: "*", color: FG },
        { content: "@", color: FG },
        { content: ".ts", color: ARG },
      ]),
    ).toEqual([
      ["scp ", CMD],
      ["user", ARG],
      ["@", ARG],
      ["host", ARG],
      [":", ARG],
      ["/tmp ", ARG],
      ["*", ARG],
      ["@", ARG],
      [".ts", ARG],
    ]);
  });

  it("leaves unscoped text that stands alone or spans a space", () => {
    expect(
      colors([
        { content: "echo ", color: CMD },
        { content: "@", color: FG },
        { content: " ", color: FG },
        { content: "a b", color: FG },
        { content: "x", color: ARG },
      ]),
    ).toEqual([
      ["echo ", CMD],
      ["@", FG],
      [" ", FG],
      ["a b", FG],
      ["x", ARG],
    ]);
  });

  it("takes a word's colour over an operator's", () => {
    expect(
      colors([
        { content: "curl ", color: CMD },
        { content: "--data", color: ARG },
        { content: "=", color: OP },
        { content: "@", color: FG },
        { content: "body.json", color: ARG },
      ]),
    ).toEqual([
      ["curl ", CMD],
      ["--data", ARG],
      ["=", OP],
      ["@", ARG],
      ["body.json", ARG],
    ]);
  });

  it("leaves an @ between brackets alone", () => {
    expect(
      colors([
        { content: "echo ", color: CMD },
        { content: "(", color: PUNCT },
        { content: "@", color: FG },
        { content: ") [", color: PUNCT },
      ]),
    ).toEqual([
      ["echo ", CMD],
      ["(", PUNCT],
      ["@", FG],
      [") [", PUNCT],
    ]);
  });

  it("keeps unscoped words, such as a PowerShell path, in the foreground", () => {
    expect(
      colors([
        { content: "cd ", color: CMD },
        { content: "C:\\Users\\me", color: FG },
        { content: ";", color: PUNCT },
        { content: " ls", color: CMD },
      ]),
    ).toEqual([
      ["cd ", CMD],
      ["C:\\Users\\me", FG],
      [";", PUNCT],
      [" ls", CMD],
    ]);
  });

  it("changes nothing without a theme foreground", () => {
    const line = [{ content: "@" }, { content: "x", color: ARG }];
    expect(withJoinedWordInk(line, undefined)).toEqual(line);
  });
});
