// The service owner's commands. The token is read from the environment, so it never lands in a shell history.
const usage = `Usage: MATTER_SHARE_ADMIN_TOKEN=... pnpm --filter @t3tools/share admin <command>

  reports                     the pages people reported, the last reported first
  clear-reports <page>        drop a page's reports once they are dealt with
  page <page>                 who shared a page and when it ends
  disable-page <page>         turn a page off now (enable-page turns it on again)
  account <account>           what an account shares
  space [percent]             how much of the service's space is given out, and who has the most
                              (fails when it is more than that percentage)
  disable-account <account>   turn off all its pages, end them after 30 days and refuse new ones
                              (enable-account undoes it until then)
  delete-account <account>    delete everything an account shared, for good (one that is off stays off)

<page> is the page's address or its ID.`;

const [command = "", target = ""] = process.argv.slice(2);
const token = process.env.MATTER_SHARE_ADMIN_TOKEN?.trim();
const origin = (process.env.MATTER_SHARE_ORIGIN?.trim() || "https://share.matter.pm").replace(
  /\/$/,
  "",
);
const page = () => /([a-z2-7]{26})$/.exec(target.replace(/[/?#]+$/, ""))?.[1];
const account = () => (/^[\w-]+$/.test(target) ? target : undefined);
const commands = {
  reports: () => ["GET", "reports"],
  "clear-reports": () => page() && ["DELETE", `reports/${page()}`],
  page: () => page() && ["GET", `pages/${page()}`],
  "disable-page": () => page() && ["POST", `pages/${page()}/disable`],
  "enable-page": () => page() && ["POST", `pages/${page()}/enable`],
  space: () => ["GET", "space"],
  account: () => account() && ["GET", `accounts/${account()}`],
  "disable-account": () => account() && ["POST", `accounts/${account()}/disable`],
  "enable-account": () => account() && ["POST", `accounts/${account()}/enable`],
  "delete-account": () => account() && ["DELETE", `accounts/${account()}`],
};
const request = Object.hasOwn(commands, command) && commands[command]();
if (!request || !token) {
  console.error(request ? "Set MATTER_SHARE_ADMIN_TOKEN first." : usage);
  process.exit(1);
}
const response = await fetch(`${origin}/admin/${request[1]}`, {
  method: request[0],
  headers: { authorization: `Bearer ${token}` },
  redirect: "error",
});
if (!response.headers.get("content-type")?.startsWith("application/json")) {
  console.error(`${origin} did not accept the token (${response.status}).`);
  process.exit(1);
}
const answer = await response.json();
console.log(JSON.stringify(answer, null, 2));
const isOver =
  command === "space" && target !== "" && !(answer.used <= (answer.of * Number(target)) / 100);
if (isOver) console.error(`More than ${target}% of the space for shared pages is given out.`);
process.exit(response.ok && !isOver ? 0 : 1);
