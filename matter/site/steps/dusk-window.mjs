/** The front page `dusk` shows one calm window: the crops chat beside a short thread list, with one
 * thread waiting. Parts of the sidebar and the usage meters are left out of the picture, and every
 * colour but amber goes grey. */
const HIDE = [
  ".mts-nav .mts-ni:not([data-primary])",
  ".mts-nav hr",
  ".mts-act",
  ".mfs-crew",
  'button[aria-label^="Needs you"]',
  "footer[data-matter-statusbar] .msb-end",
  "[data-matter-ribbon-item]",
  ".mfs-notices",
];

export default async (page) => {
  await page.addStyleTag({
    content: `${HIDE.join(",")}{display:none!important}
      [data-sidebar-control]{translate:80px 0}
      .mts-nav{padding-bottom:3px!important}.mts-ni[data-primary]{margin-bottom:0!important}
      .mts-ni[data-primary]::after{display:none!important}
      .mts-list{mask:none!important}
      [data-slot="sidebar-wrapper"]::before{content:"";position:absolute;z-index:60;left:13px;top:13px;width:52px;height:12px;
      background:radial-gradient(circle at 6px 6px,#4a4a4a 5.6px,transparent 6.1px),radial-gradient(circle at 26px 6px,#4a4a4a 5.6px,transparent 6.1px),radial-gradient(circle at 46px 6px,#4a4a4a 5.6px,transparent 6.1px)}`,
  });
  await page.evaluate(() => {
    document.querySelector(".mts-list").scrollTop = 0;
    // One thread waits in this picture; the approval beside it has its own part of the page.
    for (const row of document.querySelectorAll('[data-kind="needs"] li'))
      if (row.textContent.includes("Deploy")) row.remove();
    // The replayed chat took two seconds.
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode())
      walk.currentNode.data = walk.currentNode.data.replace(/\b\d+(\.\d+)?s\b/, "3m 40s");
  });
  await page.mouse.move(700, 5);
  await page.waitForTimeout(500);
};
