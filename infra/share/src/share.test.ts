import * as NodeNet from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";
import { prepareReaderPage } from "@t3tools/shared/matterArtifactReader";
import type { ReaderView } from "@t3tools/shared/matterArtifactReaderPage";
import { encodeHostedPage } from "@t3tools/shared/matterHostedPage";
import { SHARE_PAGE_KEY_HEADER, SHARE_PROOF_HEADER } from "@t3tools/shared/matterShareHost";
import {
  pageKey,
  type ShareService,
  startShareService,
  uploadOf,
} from "../testkit/shareService.ts";
import { LIMITS } from "./env.ts";
import { readBody } from "./http.ts";

let service: ShareService;
beforeAll(async () => {
  service = await startShareService();
});
afterAll(() => service.close());

const refusal = async (response: Response) => ({
  status: response.status,
  ...((await response.json()) as object),
});
const listed = async (computer: ReturnType<ShareService["computer"]>) =>
  (
    (await (await computer.send("GET", "/v1/pages")).json()) as { pages: { id: string }[] }
  ).pages.map(({ id }) => id);
const gone = async (path: string) => {
  const response = await service.open(path);
  return { status: response.status, body: await response.text() };
};

it("lets nobody but its own account change, list or end a page", async () => {
  const owner = service.computer("owner");
  const stranger = service.computer("stranger");
  const id = service.newId();
  expect((await owner.publish(id)).status).toBe(200);

  expect(await refusal(await stranger.publish(id, { version: 9, content: "Mine" }))).toEqual({
    status: 403,
    error: "not_yours",
  });
  expect(await refusal(await stranger.send("DELETE", `/v1/pages/${id}`))).toEqual({
    status: 403,
    error: "not_yours",
  });
  expect((await stranger.send("DELETE", "/v1/pages")).status).toBe(200);
  expect(await listed(stranger)).toEqual([]);
  const guessed = { method: "DELETE", headers: { [SHARE_PAGE_KEY_HEADER]: pageKey() } };
  expect((await fetch(`${service.origin}/v1/pages/${id}`, guessed)).status).toBe(403);
  // Saying the owner's name is not enough: the computer's own key signs each request.
  const impostor = service.computer("owner");
  const stolen = await owner.token();
  expect((await impostor.send("DELETE", `/v1/pages/${id}`, "", { token: stolen })).status).toBe(
    401,
  );
  expect(await (await service.open(`/${id}`)).text()).toContain("First words");
  expect(await listed(owner)).toEqual([id]);

  // The owner's other computer can end the page, not write to it.
  const laptop = service.computer("owner", "laptop");
  expect((await laptop.publish(id, { version: 2 })).status).toBe(403);
  expect(await listed(laptop)).toEqual([id]);
  expect((await laptop.send("DELETE", `/v1/pages/${id}`)).status).toBe(200);
  expect((await service.open(`/${id}`)).status).toBe(404);
});

it("stops serving a page once it is ended or its time is up, and says no more than for a wrong address", async () => {
  const computer = service.computer("ending");
  const [ended, keyed, timed, live] = Array.from({ length: 4 }, service.newId) as [
    string,
    string,
    string,
    string,
  ];
  const key = pageKey();
  await computer.publish(ended);
  await computer.publish(keyed, { key });
  await computer.publish(live, { name: "report" });
  await computer.publish(timed, { expiresAt: service.fromNow(2_500).toISOString() });
  for (const id of [ended, keyed, live, timed]) {
    const response = await service.open(`/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  }
  expect((await computer.send("DELETE", `/v1/pages/${ended}`)).status).toBe(200);
  const withKey = { method: "DELETE", headers: { [SHARE_PAGE_KEY_HEADER]: key } };
  for (let time = 0; time < 2; time++)
    expect((await fetch(`${service.origin}/v1/pages/${keyed}`, withKey)).status).toBe(200);
  await vi.waitFor(async () => expect((await service.open(`/${timed}`)).status).toBe(404), 5_000);

  const never = await gone(`/${service.newId()}`);
  expect(never.status).toBe(404);
  for (const path of [`/${ended}`, `/${keyed}`, `/${timed}`, `/other-${live}`, `/${live}x`, "/v2"])
    expect(await gone(path)).toEqual(never);
  expect((await service.open(`/report-${live}`)).status).toBe(200);
  await vi.waitFor(async () => expect(await listed(computer)).toEqual([live]), 5_000);

  // Neither its own account, with an edit made since, nor anyone else who had the link.
  const other = service.computer("had-the-link");
  const refuseAll = async () => {
    for (const id of [ended, keyed, timed])
      for (const from of [computer, other])
        expect((await from.publish(id, { version: 5 })).status).toBe(410);
  };
  await refuseAll();
  await service.restart();
  await refuseAll();
  expect((await service.open(`/${ended}`)).status).toBe(404);
  expect((await service.open(`/${live}`)).status).toBe(200);
});

it("renders what it is sent under its own rules, whatever the page tries", async () => {
  const computer = service.computer("hostile");
  const remote = "https://evil.example.test";
  const markup = `<h1>Hello</h1><script>alert(1)</script><img src="${remote}/a.png" alt="photo"><img src=x onerror=alert(1)>
    <iframe src="${remote}"></iframe><object data="${remote}"></object><embed src="${remote}"><base href="${remote}">
    <meta http-equiv="refresh" content="0;url=${remote}"><meta http-equiv="Content-Security-Policy" content="script-src *">
    <link rel="stylesheet" href="${remote}/a.css"><form action="${remote}"><input name="q"><input type="password"><button formaction="${remote}">Go</button></form>
    <a href="${remote}">link</a><svg><a href="javascript:alert(1)"><text>x</text></a></svg></iframe></div></main></body>`;
  const pages = {
    html: markup,
    react: `export default function App(){return <div><h1>Hello</h1><iframe src="${remote}"/><a href="${remote}">link</a><img src="${remote}/a.png" alt="photo"/></div>}`,
    doc: `# Hello\n\n${markup}\n\n[link](${remote}) ![photo](${remote}/a.png)`,
    ui: JSON.stringify({
      root: "page",
      elements: {
        page: {
          type: "Page",
          props: { title: "Hello </script><script>alert(1)</script>" },
          children: ["link"],
        },
        link: { type: "Link", props: { label: "Site", href: remote }, children: [] },
      },
    }),
  } as const;
  for (const [kind, content] of Object.entries(pages)) {
    const id = service.newId();
    const title = `</title><script>alert("${kind}")</script>`;
    const page = { kind: kind as keyof typeof pages, content, title };
    expect((await computer.publish(id, page)).status).toBe(200);
    const response = await service.open(`/${id}`);
    const policy = Object.fromEntries(
      response.headers
        .get("content-security-policy")!
        .split(";")
        .map((directive) => {
          const [name, ...values] = directive.trim().split(" ");
          return [name, values];
        }),
    ) as Record<string, string[]>;
    expect(policy).toMatchObject({
      "default-src": ["'none'"],
      "base-uri": ["'none'"],
      "form-action": ["'none'"],
      "frame-ancestors": ["'none'"],
      sandbox: ["allow-scripts", "allow-downloads"],
    });
    for (const directive of ["script-src", "style-src"])
      for (const source of policy[directive]!) expect(source).toMatch(/^'sha256-[\w+/]{43}='$/);
    expect(Object.keys(policy).filter((name) => /connect|frame-src|child/.test(name))).toEqual([]);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-robots-tag")).toContain("noindex");
    const body = await response.text();
    expect(body).not.toContain("<script>alert");
    expect(body).toContain(`href="/report/${id}">Report</a>`);
    // The framed page itself: whatever could load, send or leave is gone, not only blocked.
    const framed = /srcdoc="([^"]*)"/
      .exec(body)?.[1]
      ?.replaceAll("&lt;", "<")
      .replaceAll("&quot;", '"');
    if (kind === "html" || kind === "react") {
      expect(framed).toContain("Hello");
      expect(framed).not.toMatch(
        /evil\.example|onerror|onclick|javascript:|<(?:iframe|object|embed|base|link)\b|href=|type="password"/i,
      );
    }
  }
});

it("takes nothing that could leave the place it is put in", async () => {
  const computer = service.computer("forger");
  const honest = {
    kind: "html" as const,
    title: "Report",
    content: `<style>p{color:red}</style><p title="1 < 2">Hello</p><img alt="1 <b 2" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`,
    version: 1,
    followLatest: true,
  };
  const meta = { name: null, expiresAt: null, key: pageKey() };
  const send = async (parts: ReturnType<typeof prepareReaderPage>) =>
    (await computer.send("PUT", `/v1/pages/${service.newId()}`, encodeHostedPage(parts, meta)))
      .status;
  const page = prepareReaderPage(honest);
  const frame = page.view as Extract<ReaderView<string>, { type: "frame" }>;
  expect(frame.type).toBe("frame");
  expect(await send(page)).toBe(200);

  const doc = (body: string) => ({ ...page, view: { type: "doc" as const, body } });
  const framed = (change: Partial<typeof frame>) => ({ ...page, view: { ...frame, ...change } });
  // Written over a sent page's bytes, since encoding one makes its markup safe.
  const sendMarkup = async (markup: string) => {
    const blank = "x".repeat(markup.length);
    const sent = new TextDecoder().decode(encodeHostedPage(framed({ markup: blank }), meta));
    const body = sent.replace(blank, markup);
    return (await computer.send("PUT", `/v1/pages/${service.newId()}`, body)).status;
  };
  const remote = "https://evil.example.test";
  const forged = [
    doc("<script>alert(1)</script>"),
    doc(`<p onclick="alert(1)">x</p>`),
    doc(`<a href="${remote}">x</a>`),
    doc(`<meta http-equiv="refresh" content="0;url=${remote}">`),
    doc("<!-- "),
    doc("</main><p>x</p>"),
    doc("<details open>"),
    doc("<select>"),
    doc("<svg>"),
    doc(`<p style="position:fixed">x</p>`),
    doc(`<div class="ribbon">`),
    framed({ css: "&lt;/style&gt;" }),
    framed({ styleHash: "'unsafe-inline' https:" }),
    framed({ styleHash: null }),
    framed({ scripts: ["toString" as "page"] }),
    { ...page, view: { type: "ui" as const, source: "x", spec: "</script><script>" } },
    { ...page, data: `"><script>` },
    // More than Matter would have saved.
    { ...page, data: btoa("x".repeat(300_000)) },
  ];
  expect(await Promise.all(forged.map(send))).toEqual(forged.map(() => 400));
  const markups = [
    `"></iframe><script>alert(1)</script>`,
    `&lt;link rel=preconnect href=${remote}&gt;`,
    "&lt;meta http-equiv=refresh content=0&gt;",
    "&lt;script&gt;alert(1)&lt;/script&gt;",
    "&lt;p&gt;&lt;!-- &lt;/p&gt;",
    "&#60;script&#62;",
  ];
  expect(await sendMarkup("&lt;p&gt;Hello&lt;/p&gt;")).toBe(200);
  expect(await Promise.all(markups.map(sendMarkup))).toEqual(markups.map(() => 400));
  for (const body of ["", "{}\n", `${JSON.stringify({ parts: [4] })}\nabc`, "null\n"])
    expect((await computer.send("PUT", `/v1/pages/${service.newId()}`, body)).status).toBe(400);

  // What Copy and Download hold is what the source view shows, whatever the computer says it is.
  const id = service.newId();
  const lie = framed({ source: "Something else" });
  await computer.send("PUT", `/v1/pages/${id}`, encodeHostedPage(lie, meta));
  const shown = await (await service.open(`/${id}`)).text();
  expect(shown).not.toContain("Something else");
  expect(shown).toContain("&lt;p title=&quot;1 &lt; 2&quot;&gt;Hello&lt;/p&gt;");
  // Tags left open swallow what follows them, so the footer is there first.
  const open = service.newId();
  const unclosed = doc(`<div class="scroll"><table><tbody><tr>${"<td>word</td>".repeat(300)}<td>`);
  await computer.send("PUT", `/v1/pages/${open}`, encodeHostedPage(unclosed, meta));
  const [before] = (await (await service.open(`/${open}`)).text()).split("<main");
  const reportLink = `<a href="/report/${open}">Report</a>`;
  expect(before).toContain(`${reportLink}</nav>`);
  expect(before).toContain(`${reportLink}</footer>`);
});

it("counts an upload by what is here, and waits only so long for the rest", async () => {
  const arriving = (sent: number, announced: number) => {
    const body = new ReadableStream({
      type: "bytes",
      start: (controller) => (sent ? controller.enqueue(new Uint8Array(sent)) : undefined),
    });
    return new Request("https://share.example.test", {
      method: "POST",
      headers: { "content-length": String(announced) },
      body,
      duplex: "half",
    } as RequestInit);
  };
  const max = 12 * 1024 * 1024;
  const waiting = { max, milliseconds: 400, silence: 200 };
  const upload = (sent: number, account: string) =>
    readBody(arriving(sent, sent + 1), { ...waiting, account }).catch((error: Error) => error);
  const late = expect.objectContaining({ message: expect.stringContaining("too long") });
  // Senders who only say that a lot will come take nothing from anyone.
  const silent = Array.from({ length: 30 }, (_, at) =>
    readBody(arriving(0, max), { ...waiting, account: `silent-${at % 3}` }).catch(
      (error: Error) => error,
    ),
  );
  const greedy = [upload(max - 1, "greedy"), upload(max - 1, "greedy")];
  expect(await readBody(arriving(1, max + 1), waiting)).toBe("too_large");
  expect(await Promise.all(greedy)).toEqual(expect.arrayContaining(["too_often", late]));
  expect(await Promise.all(silent)).toEqual(silent.map(() => late));
  expect(await upload(1, "greedy")).toEqual(late);
});

it("lets others publish and report while accounts hold uploads open", async () => {
  const id = service.newId();
  const honest = service.computer("honest");
  await honest.publish(id);
  const { port } = new URL(service.origin);
  const held = await Promise.all(
    Array.from({ length: 6 }, async (_, at) => {
      const path = `/v1/pages/${service.newId()}`;
      const { headers } = await service.computer(`holder-${at % 3}`).signed("PUT", path);
      const socket = NodeNet.connect(Number(port), "127.0.0.1").on("error", () => undefined);
      const lines = Object.entries({
        host: `127.0.0.1:${port}`,
        // Together as much as one account, and all of them, may hold.
        "content-length": (at < 3 ? 12 : 4) * 1024 * 1024,
        ...headers,
      }).map(([name, value]) => `${name}: ${value}\r\n`);
      await new Promise((resolve) =>
        socket.write(`PUT ${path} HTTP/1.1\r\n${lines.join("")}\r\n`, resolve),
      );
      return socket;
    }),
  );
  expect((await honest.publish(id, { version: 2 })).status).toBe(200);
  expect((await report(id, { reason: "other" })).status).toBe(200);
  for (const socket of held) socket.destroy();
  await honest.send("DELETE", `/v1/pages/${id}`);

  // Turning an account off refuses its uploads before they are read.
  await service.admin("POST", "accounts/holder-0/disable");
  const upload = await service.computer("holder-0").signed("PUT", `/v1/pages/${id}`);
  const refused = await fetch(`${service.origin}/v1/pages/${id}`, { ...upload, body: "x" });
  expect(await refusal(refused)).toEqual({ status: 403, error: "disabled" });
});

it("takes no new pages once its space is given out, and still ends the ones it has", async () => {
  const full = await startShareService({ spaceBytes: 4 * 64 * 1024 });
  try {
    const accounts = ["a", "b", "c", "d", "late"].map((name) => full.computer(name));
    const ids = accounts.map(full.newId);
    const publish = async (at: number, version = 1) =>
      (await accounts[at]!.publish(ids[at]!, { version })).status;
    expect(await Promise.all(accounts.slice(0, 4).map((_, at) => publish(at)))).toEqual(
      Array.from({ length: 4 }, () => 200),
    );
    await full.restart();
    expect(await refusal(await accounts[4]!.publish(ids[4]!))).toEqual({
      status: 507,
      error: "full",
    });
    expect(await publish(0, 2)).toBe(200);
    expect((await accounts[0]!.send("DELETE", `/v1/pages/${ids[0]}`)).status).toBe(200);
    expect((await full.open(`/${ids[0]}`)).status).toBe(404);
    // An account that goes leaves only its marker behind.
    expect((await full.erase("b")).status).toBe(200);
    const space = async () => await (await full.admin("GET", "space")).json();
    const accounts64 = (...names: string[]) =>
      names.map((account) => ({ account, bytes: 64 * 1024 }));
    expect(await space()).toEqual({
      used: 3 * 64 * 1024 + LIMITS.markerBytes,
      of: 4 * 64 * 1024,
      accounts: accounts64("a", "c", "d"),
    });
    expect((await full.erase("c")).status).toBe(200);
    expect(await publish(4)).toBe(200);

    // An account that was turned off gives its space back once its pages end.
    const grown = { version: 2, content: "word ".repeat(200_000 / 5) };
    expect((await accounts[3]!.publish(ids[3]!, grown)).status).toBe(507);
    await full.admin("POST", "accounts/late/disable");
    const off = (await (await full.admin("GET", "accounts/late")).json()) as { pagesEndAt: string };
    expect(off.pagesEndAt).toBeTruthy();
    await full.restart({ alarmsDue: true });
    await vi.waitFor(
      async () =>
        expect(await (await full.admin("GET", "accounts/late")).json()).toEqual({
          disabled: true,
          pagesEndAt: null,
          pages: [],
        }),
      5_000,
    );
  } finally {
    await full.close();
  }
});

it("refuses a publish that isn't signed for exactly this request, or was used before", async () => {
  const computer = service.computer("signing");
  const id = service.newId();
  const path = `/v1/pages/${id}`;
  const good = uploadOf({ content: "Signed" });
  const past = Math.floor(service.fromNow(-3_600_000).getTime() / 1000);
  const stranger = service.computer("someone-else");
  const attempts: RequestInit[] = [
    { method: "PUT", body: good },
    { method: "PUT", body: good, headers: { authorization: `Bearer ${await computer.token()}` } },
    { ...(await computer.signed("PUT", path, good)), body: uploadOf({ content: "Forged" }) },
    await computer.signed("PUT", `/v1/pages/${service.newId()}`, good),
    await computer.signed("PUT", path, good, { proof: { htm: "DELETE" } }),
    await computer.signed("PUT", path, good, { proof: { aud: "https://other.example.test" } }),
    await computer.signed("PUT", path, good, { proof: { iat: past, exp: past + 60 } }),
    await computer.signed("PUT", path, good, { proof: { jti: undefined } }),
    await computer.signed("PUT", path, good, { token: await stranger.token() }),
    await computer.signed("PUT", path, good, { token: await computer.token({ aud: "other" }) }),
    await computer.signed("PUT", path, good, { token: await computer.token({ exp: past }) }),
  ];
  for (const attempt of attempts) {
    const response = await fetch(service.origin + path, attempt);
    expect(await refusal(response)).toEqual({ status: 401, error: "sign_in" });
  }
  const { headers } = await computer.signed("PUT", path, good);
  const request = { method: "PUT", body: good, headers };
  const together = await Promise.all(
    Array.from({ length: 5 }, () => fetch(service.origin + path, request)),
  );
  expect(together.map(({ status }) => status).toSorted()).toEqual([200, 401, 401, 401, 401]);
  await service.restart();
  expect((await fetch(service.origin + path, request)).status).toBe(401);
  expect(headers[SHARE_PROOF_HEADER]).toBeTruthy();
});

it("keeps the newest version and takes the same one twice", async () => {
  const computer = service.computer("versions");
  const id = service.newId();
  expect((await computer.publish(id, { version: 3, content: "Third" })).status).toBe(200);
  expect((await computer.publish(id, { version: 3, content: "Third" })).status).toBe(200);
  for (const page of [
    { version: 2, content: "Second" },
    { version: 3, content: "Another third" },
  ])
    expect(await refusal(await computer.publish(id, page))).toEqual({
      status: 409,
      error: "stale",
    });
  expect(await (await service.open(`/${id}`)).text()).toContain("Third");
  expect(
    (await computer.publish(id, { version: 4, content: "Fourth", name: "new-name" })).status,
  ).toBe(200);
  expect(await (await service.open(`/new-name-${id}`)).text()).toContain("Fourth");
});

it("holds an account to its limits when everything arrives at once", async () => {
  const many = service.computer("many");
  const token = await many.token();
  const requests = await Promise.all(
    Array.from({ length: LIMITS.requestsPerMinute + 10 }, async () => {
      const path = `/v1/pages/${service.newId()}`;
      return [
        service.origin + path,
        await many.signed("PUT", path, uploadOf(), { token }),
      ] as const;
    }),
  );
  const statuses = await Promise.all(
    requests.map(async ([url, request]) => (await fetch(url, request)).status),
  );
  const count = (status: number) => statuses.filter((other) => other === status).length;
  expect(count(200)).toBe(LIMITS.pages);
  expect(count(507)).toBe(LIMITS.requestsPerMinute - LIMITS.pages);
  expect(count(429)).toBe(10);
});

it("counts what it stores against a new account's space, and gives out little more", async () => {
  const heavy = service.computer("heavy");
  const image = "A".repeat(2_900_000);
  const content = `<p>Фото</p><img alt="" src="data:image/png;base64,${image}">`;
  const id = service.newId();
  expect((await heavy.publish(id, { kind: "html", content })).status).toBe(200);
  // More than fits in one stored value, and all there again.
  const opened = await (await service.open(`/${id}`)).text();
  expect(opened).toContain(image);
  expect(opened).toContain("Фото");
  expect(opened.endsWith("</html>")).toBe(true);
  const size = new TextEncoder().encode(opened).length;
  const room = Math.floor(LIMITS.newBytes / size);
  const space = (await (await service.admin("GET", "space")).json()) as {
    accounts: { account: string; bytes: number }[];
  };
  const own = space.accounts.find(({ account }) => account === "heavy")!.bytes;
  expect(own - size).toBeGreaterThan(0);
  expect(own - size).toBeLessThan(1024 * 1024 + LIMITS.markerBytes);
  const upload = uploadOf({ kind: "html", content });
  const others: number[] = [];
  for (let time = 0; time <= room; time++)
    others.push((await heavy.send("PUT", `/v1/pages/${service.newId()}`, upload)).status);
  expect(others.filter((status) => status === 200)).toHaveLength(room - 1);
  expect(others.filter((status) => status === 507)).toHaveLength(2);
  // Only an upload has anything to send.
  expect((await heavy.send("DELETE", `/v1/pages/${id}`, "x")).status).toBe(413);
});

it("writes nothing for reading, or for what it refuses", async () => {
  const computer = service.computer("quiet");
  const stranger = service.computer("noisy");
  const id = service.newId();
  await computer.publish(id, { version: 2 });
  await stranger.publish(service.newId());
  const before = service.written();
  for (let time = 0; time < 5; time++) {
    expect(await listed(computer)).toEqual([id]);
    expect((await service.open(`/${id}`)).status).toBe(200);
    expect((await service.open(`/${service.newId()}`)).status).toBe(404);
    expect((await stranger.publish(id)).status).toBe(403);
    expect((await stranger.send("DELETE", `/v1/pages/${id}`)).status).toBe(403);
    expect((await computer.publish(id)).status).toBe(409);
  }
  expect(service.written()).toEqual(before);
});

it("ends every page only when asked for exactly that", async () => {
  const computer = service.computer("exact");
  const id = service.newId();
  await computer.publish(id);
  for (const path of ["/v1/pages/", "/v1/pages/x", `/v1/pages/${id}x`, `/v1/pages/${id}/`])
    expect(await refusal(await computer.send("DELETE", path))).toEqual({
      status: 400,
      error: "invalid",
    });
  expect(await listed(computer)).toEqual([id]);
  expect((await computer.send("DELETE", "/v1/pages")).status).toBe(200);
  expect(await listed(computer)).toEqual([]);
});

const report = (id: string, fields: Record<string, string>) =>
  fetch(`${service.origin}/report/${id}`, { method: "POST", body: new URLSearchParams(fields) });
const reported = async () =>
  (
    (await (await service.admin("GET", "reports")).json()) as {
      pages: { page: string; account: string; count: number; reports: { details: string }[] }[];
    }
  ).pages;

it("keeps every reported page in sight however many reports others get", async () => {
  const victim = service.computer("victim");
  const real = service.newId();
  await victim.publish(real);
  await report(real, { reason: "scam", details: "The real one" });
  const spammer = service.computer("spammer");
  const junk = Array.from({ length: 13 }, service.newId);
  for (const id of junk) await spammer.publish(id);
  const perPage = LIMITS.reportsPerPage;
  await Promise.all(
    junk.map(async (id) => {
      for (let time = 0; time < perPage; time++) {
        const answer = await report(id, { reason: "other", details: "junk" });
        expect(answer.status).toBe(200);
      }
    }),
  );
  const pages = await reported();
  expect(pages.find(({ page }) => page === real)).toMatchObject({
    account: "victim",
    count: 1,
    reports: [{ details: "The real one" }],
  });
  const spam = pages.filter(({ account }) => account === "spammer");
  expect(spam.map(({ page }) => page).toSorted()).toEqual(junk.toSorted());
  expect(spam.reduce((sum, { count }) => sum + count, 0)).toBe(LIMITS.reportsPerAccount);

  // With the pages even and the account full, more of the same changes nothing.
  const before = service.written();
  for (const id of [...junk, ...junk])
    expect((await report(id, { reason: "other", details: "more" })).status).toBe(200);
  expect(service.written()).toEqual(before);

  // What was said about a page goes with it.
  await spammer.send("DELETE", "/v1/pages");
  expect((await reported()).map(({ page }) => page)).toEqual([real]);
  expect((await report(junk[0]!, { reason: "other" })).status).toBe(410);
  await victim.send("DELETE", `/v1/pages/${real}`);
  expect(await reported()).toEqual([]);
});

it("lets the service owner read reports and turn off a page or an account at once", async () => {
  const computer = service.computer("reported");
  const [first, second] = [service.newId(), service.newId()];
  await computer.publish(first);
  await computer.publish(second);
  const form = await (await service.open(`/report/${first}`)).text();
  expect(form).toContain('method="post"');
  const sent = await report(first, { reason: "scam", details: "Looks like my bank" });
  expect(await sent.text()).toContain("Your report is in");

  expect((await service.admin("GET", "reports", "guess")).status).toBe(404);
  expect(await reported()).toMatchObject([
    { page: first, account: "reported", reports: [{ details: "Looks like my bank" }] },
  ]);

  await service.admin("POST", `pages/${first}/disable`);
  expect((await service.open(`/${first}`)).status).toBe(404);
  expect((await computer.publish(first, { version: 2 })).status).toBe(403);
  expect((await service.open(`/${second}`)).status).toBe(200);
  await service.admin("POST", "accounts/reported/disable");
  expect((await service.open(`/${second}`)).status).toBe(404);
  expect((await computer.publish(service.newId())).status).toBe(403);
  // Turning the account back on leaves the page that was turned off by itself alone.
  await service.admin("POST", "accounts/reported/enable");
  expect((await service.open(`/${second}`)).status).toBe(200);
  expect((await service.open(`/${first}`)).status).toBe(404);
});

it("deletes everything when the relay says the account is gone", async () => {
  const computer = service.computer("leaving");
  const id = service.newId();
  await computer.publish(id);
  const unsigned = {
    method: "DELETE",
    headers: { authorization: `Bearer ${await computer.token()}` },
  };
  expect((await fetch(`${service.origin}/v1/account`, unsigned)).status).toBe(401);
  expect((await service.open(`/${id}`)).status).toBe(200);
  expect((await service.erase("leaving")).status).toBe(200);
  expect((await service.open(`/${id}`)).status).toBe(404);
  // A token handed out just before that can't start again.
  expect((await computer.publish(service.newId())).status).toBe(401);
});

it("keeps an account that was turned off out, also once everything of it is deleted", async () => {
  const banned = service.computer("banned");
  const left = service.computer("left");
  const id = service.newId();
  for (const computer of [banned, left]) await computer.publish(service.newId());
  await banned.publish(id);
  await service.admin("POST", "accounts/banned/disable");
  for (const account of ["banned", "left"])
    expect((await service.admin("DELETE", `accounts/${account}`)).status).toBe(200);
  await service.restart({ alarmsDue: true });
  // Deleted accounts answer again once their time is up. This one still says no.
  await vi.waitFor(async () => expect((await left.publish(service.newId())).status).toBe(200));
  await vi.waitFor(async () =>
    expect(await refusal(await banned.publish(service.newId()))).toEqual({
      status: 403,
      error: "disabled",
    }),
  );
  expect((await service.open(`/${id}`)).status).toBe(404);
  // Nor does another account get the address of a page that was turned off.
  expect((await left.publish(id, { version: 9 })).status).toBe(410);
});
