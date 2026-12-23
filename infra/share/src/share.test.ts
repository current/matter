import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";
import { SHARE_PAGE_KEY_HEADER, SHARE_PROOF_HEADER } from "@t3tools/shared/matterShareHost";
import { pageKey, type ShareService, startShareService } from "../testkit/shareService.ts";
import { LIMITS } from "./env.ts";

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

  // A publish that was still on its way when the page ended does not bring it back.
  for (const id of [ended, keyed])
    expect((await computer.publish(id, { version: 5 })).status).toBe(410);
  await service.restart();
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
    const sent = JSON.stringify({
      kind,
      content,
      title: `</title><script>alert("${kind}")</script>`,
      version: 1,
      name: null,
      expiresAt: null,
      key: pageKey(),
      html: "<script>alert(1)</script>",
      csp: "default-src *",
    });
    expect((await computer.send("PUT", `/v1/pages/${id}`, sent)).status).toBe(200);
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

it("refuses a publish that isn't signed for exactly this request, or was used before", async () => {
  const computer = service.computer("signing");
  const id = service.newId();
  const path = `/v1/pages/${id}`;
  const good = JSON.stringify({
    kind: "doc",
    title: "Report",
    content: "Signed",
    version: 1,
    name: null,
    expiresAt: null,
    key: pageKey(),
  });
  const past = Math.floor(service.fromNow(-3_600_000).getTime() / 1000);
  const stranger = service.computer("someone-else");
  const attempts: RequestInit[] = [
    { method: "PUT", body: good },
    { method: "PUT", body: good, headers: { authorization: `Bearer ${await computer.token()}` } },
    { ...(await computer.signed("PUT", path, good)), body: good.replace("Signed", "Forged") },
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
  const sent = LIMITS.requestsPerMinute + 10;
  const statuses = await Promise.all(
    Array.from({ length: sent }, async () => (await many.publish(service.newId())).status),
  );
  const count = (status: number) => statuses.filter((other) => other === status).length;
  expect(count(200)).toBe(LIMITS.pages);
  expect(count(507)).toBe(LIMITS.requestsPerMinute - LIMITS.pages);
  expect(count(429)).toBe(sent - LIMITS.requestsPerMinute);

  const heavy = service.computer("heavy");
  const file = `<p>Photo</p><img alt="" src="data:image/png;base64,${"A".repeat(2_900_000)}">`;
  const big = await Promise.all(
    Array.from(
      { length: 13 },
      async () => (await heavy.publish(service.newId(), { kind: "html", content: file })).status,
    ),
  );
  expect(big.filter((status) => status === 200)).toHaveLength(
    Math.floor(LIMITS.bytes / file.length),
  );
  const words = service.computer("words");
  expect((await words.publish(service.newId(), { content: "a".repeat(300_000) })).status).toBe(413);
  const flood = await words.send(
    "PUT",
    `/v1/pages/${service.newId()}`,
    "a".repeat(LIMITS.requestBytes + 1),
  );
  expect(flood.status).toBe(413);
});

it("lets the service owner read reports and turn off a page or an account at once", async () => {
  const computer = service.computer("reported");
  const [first, second] = [service.newId(), service.newId()];
  await computer.publish(first);
  await computer.publish(second);
  const form = await (await service.open(`/report/${first}`)).text();
  expect(form).toContain('method="post"');
  const sent = await fetch(`${service.origin}/report/${first}`, {
    method: "POST",
    body: new URLSearchParams({ reason: "scam", details: "Looks like my bank" }),
  });
  expect(await sent.text()).toContain("Your report is in");

  expect((await service.admin("GET", "reports", "guess")).status).toBe(404);
  const { reports } = (await (await service.admin("GET", "reports")).json()) as {
    reports: { page: string; account: string; details: string }[];
  };
  expect(reports).toMatchObject([
    { page: first, account: "reported", details: "Looks like my bank" },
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
