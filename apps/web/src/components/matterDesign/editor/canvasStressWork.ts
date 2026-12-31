/* oxlint-disable t3code/no-untranslated-copy -- test fixture: the sample UI copy of a page that only benchmarks render. */
// A large page for canvas performance tests: 48 frames of agent-style UI (dashboards, pricing,
// settings, landing heroes and phone screens) with about 10k layers, images, shader layers and
// animated frames, laid out in rows the way agents place screens. Deterministic; test-only.

import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";

/** Seeded numbers, so every copy of a template varies but every run builds the same page. */
function numbers(seed: number) {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** HTML to layers with IDs under `prefix`, as the server's importer makes them. */
function layersFromHtml(html: string, prefix: string): { roots: string[]; nodes: DesignLayer[] } {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const nodes: DesignLayer[] = [];
  let next = 0;
  const visit = (node: Node): string | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent?.trim()) return null;
      const id = `${prefix}-${++next}`;
      nodes.push({ id, type: "text", text: node.textContent });
      return id;
    }
    if (!(node instanceof Element)) return null;
    const id = `${prefix}-${++next}`;
    const children: string[] = [];
    nodes.push({
      id,
      type: "element",
      tag: node.localName,
      attributes: Object.fromEntries([...node.attributes].map((item) => [item.name, item.value])),
      children,
    });
    for (const child of node.childNodes) {
      const childId = visit(child);
      if (childId) children.push(childId);
    }
    return id;
  };
  const roots = [...parsed.body.childNodes].flatMap((node) => {
    const id = visit(node);
    return id ? [id] : [];
  });
  return { roots, nodes };
}

const ICON =
  '<svg width="16" height="16" viewBox="0 0 16 16" style="flex-shrink:0"><path d="M2 4h12M2 8h12M2 12h8" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>';
const CHECK =
  '<svg width="14" height="14" viewBox="0 0 14 14" style="flex-shrink:0"><path d="M3 7l3 3 5-6" stroke="#16a34a" stroke-width="1.6" fill="none"/></svg>';
const money = (value: number) => `$${Math.round(value).toLocaleString("en-US")}`;

function dashboard(random: () => number, image: string | null) {
  const nav = ["Overview", "Orders", "Products", "Customers", "Analytics", "Inventory"]
    .concat(["Discounts", "Payouts", "Reports", "Settings"])
    .map(
      (label, index) =>
        `<a style="display:flex;align-items:center;gap:10px;padding:7px 8px;border-radius:7px;font-size:13px;color:${index === 0 ? "#111" : "#57534e"};background:${index === 0 ? "#f5f5f4" : "transparent"}">${ICON}<span>${label}</span><span style="margin-left:auto;font-size:11px;color:#a8a29e;font-variant-numeric:tabular-nums">${Math.round(random() * 90)}</span></a>`,
    )
    .join("");
  const kpis = ["Revenue", "Orders", "Average order", "Conversion"]
    .map(
      (label) =>
        `<div style="background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:6px;box-shadow:0 1px 2px rgba(0,0,0,0.04)"><span style="font-size:12px;color:#78716c">${label}</span><strong style="font-size:24px;font-weight:650;letter-spacing:-0.01em;font-variant-numeric:tabular-nums">${money(random() * 200_000)}</strong><span style="font-size:12px;color:${random() > 0.3 ? "#15803d" : "#b91c1c"}">${(random() * 20 - 4).toFixed(1)}% vs last month</span></div>`,
    )
    .join("");
  const points = Array.from(
    { length: 30 },
    (_, index) => `${index * 30},${Math.round(160 - random() * 130)}`,
  ).join(" ");
  const grid = Array.from(
    { length: 5 },
    (_, index) =>
      `<line x1="0" x2="870" y1="${index * 40}" y2="${index * 40}" stroke="#e7e5e4" stroke-width="1"/>`,
  ).join("");
  const axis = ["Nov 1", "Nov 5", "Nov 10", "Nov 15", "Nov 20", "Nov 25", "Nov 30"]
    .map((label) => `<span style="font-size:11px;color:#a8a29e">${label}</span>`)
    .join("");
  const rows = Array.from({ length: 14 }, (_, index) => {
    const cells = [
      `#${1200 + index * 7}`,
      ["Mara Ellison", "Jun Park", "Ade Okafor", "Lena Fischer", "Tomás Ruiz"][index % 5]!,
      ["Paid", "Pending", "Refunded"][index % 3]!,
      money(random() * 900),
      `Nov ${index + 2}`,
    ];
    return `<div style="display:grid;grid-template-columns:90px 1fr 110px 110px 90px;gap:12px;align-items:center;padding:10px 16px;border-top:1px solid #f5f5f4;font-size:13px">${cells
      .map(
        (cell, at) =>
          `<span style="${at === 2 ? `justify-self:start;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:550;background:${cell === "Paid" ? "#dcfce7" : cell === "Pending" ? "#fef3c7" : "#fee2e2"};color:${cell === "Paid" ? "#166534" : cell === "Pending" ? "#92400e" : "#991b1b"}` : at === 3 ? "font-variant-numeric:tabular-nums;text-align:right" : "color:#292524"}">${cell}</span>`,
      )
      .join("")}</div>`;
  }).join("");
  const channels = ["Organic search", "Paid social", "Email", "Referral", "Direct", "Affiliates"]
    .map((label) => {
      const share = Math.round(10 + random() * 80);
      return `<div style="display:flex;flex-direction:column;gap:6px"><div style="display:flex;justify-content:space-between;font-size:12px"><span style="color:#44403c">${label}</span><span style="color:#78716c;font-variant-numeric:tabular-nums">${share}%</span></div><div style="height:6px;border-radius:3px;background:#f5f5f4"><div style="height:6px;border-radius:3px;width:${share}%;background:#c2410c"></div></div></div>`;
    })
    .join("");
  return `<div style="display:flex;width:100%;height:100%;font-family:Inter, ui-sans-serif, system-ui;background:#fafaf9;color:#1c1917"><aside style="width:232px;padding:20px 14px;border-right:1px solid #e7e5e4;display:flex;flex-direction:column;gap:2px;background:#fff"><div style="display:flex;align-items:center;gap:8px;padding:6px 8px;margin-bottom:12px"><div style="width:22px;height:22px;border-radius:6px;background:#1c1917"></div><span style="font-weight:650;font-size:14px">Parcel</span></div>${nav}</aside><main style="flex:1;min-width:0;padding:28px 32px;display:flex;flex-direction:column;gap:20px"><div style="display:flex;align-items:center;justify-content:space-between"><div><h1 style="margin:0;font-size:22px;font-weight:650;letter-spacing:-0.01em">Overview</h1><p style="margin:4px 0 0;font-size:13px;color:#78716c">Store performance for the last 30 days</p></div><div style="display:flex;gap:8px"><button style="height:34px;padding:0 14px;border-radius:8px;border:1px solid #e7e5e4;background:#fff;font-size:13px">Export</button><button style="height:34px;padding:0 14px;border-radius:8px;border:0;background:#1c1917;color:#fff;font-size:13px;font-weight:550">New report</button></div></div><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:14px">${kpis}</div><div style="display:grid;grid-template-columns:1fr 320px;gap:14px"><section style="background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:12px"><div style="display:flex;justify-content:space-between;align-items:baseline"><h2 style="margin:0;font-size:15px;font-weight:600">Daily revenue</h2><span style="font-size:12px;color:#78716c">Updated 4 min ago</span></div><svg viewBox="0 0 870 170" style="width:100%;height:170px;overflow:visible">${grid}<polyline points="${points}" fill="none" stroke="#c2410c" stroke-width="2"/></svg><div style="display:flex;justify-content:space-between">${axis}</div></section><section style="background:#fff;border:1px solid #e7e5e4;border-radius:12px;padding:18px;display:flex;flex-direction:column;gap:14px"><h2 style="margin:0;font-size:15px;font-weight:600">Sessions by channel</h2>${channels}${image ? `<img src="${image}" alt="" style="width:100%;height:120px;object-fit:cover;border-radius:10px"/>` : ""}</section></div><section style="background:#fff;border:1px solid #e7e5e4;border-radius:12px;overflow:hidden"><div style="display:flex;justify-content:space-between;align-items:center;padding:14px 16px"><h2 style="margin:0;font-size:15px;font-weight:600">Recent orders</h2><a style="font-size:12px;color:#c2410c">View all</a></div>${rows}</section></main></div>`;
}

function pricing(random: () => number, image: string | null) {
  const plans = ["Starter", "Team", "Scale"]
    .map((name, index) => {
      const features = Array.from(
        { length: 9 },
        (_, at) =>
          `<li style="display:flex;gap:8px;align-items:flex-start;font-size:13px;color:#44403c">${CHECK}<span>${["Unlimited projects", "Shared vaults", "SSO and SCIM", "Audit log", "Priority support", "Custom roles", "Usage analytics", "API access", "Data residency"][at]} ${at > 4 ? `up to ${Math.round(random() * 90) + 10}` : ""}</span></li>`,
      ).join("");
      return `<div style="display:flex;flex-direction:column;gap:16px;padding:24px;border-radius:16px;border:${index === 1 ? "2px solid #1d4ed8" : "1px solid #e5e7eb"};background:#fff;box-shadow:${index === 1 ? "0 8px 24px rgba(29,78,216,0.12)" : "none"}"><div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0;font-size:18px;font-weight:650">${name}</h3>${index === 1 ? '<span style="font-size:11px;font-weight:600;padding:3px 8px;border-radius:999px;background:#dbeafe;color:#1d4ed8">Most popular</span>' : ""}</div><div style="display:flex;align-items:baseline;gap:4px"><strong style="font-size:40px;font-weight:700;letter-spacing:-0.03em">$${[0, 24, 59][index]}</strong><span style="font-size:13px;color:#6b7280">per seat / month</span></div><p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280">For teams that keep shared credentials in one place and want a clean audit trail.</p><button style="height:40px;border-radius:10px;border:${index === 1 ? "0" : "1px solid #d1d5db"};background:${index === 1 ? "#1d4ed8" : "#fff"};color:${index === 1 ? "#fff" : "#111827"};font-size:14px;font-weight:600">Choose ${name}</button><ul style="margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px">${features}</ul></div>`;
    })
    .join("");
  const compare = Array.from(
    { length: 12 },
    (_, index) =>
      `<div style="display:grid;grid-template-columns:1.6fr 1fr 1fr 1fr;padding:12px 0;border-top:1px solid #f3f4f6;font-size:13px"><span style="color:#374151">${["Seats", "Vaults", "Item history", "Sharing links", "Password health", "Breach alerts", "Admin console", "Groups", "Policies", "Reporting", "Backups", "Support"][index]}</span><span>${Math.round(random() * 10)}</span><span>${Math.round(random() * 100)}</span><span>Unlimited</span></div>`,
  ).join("");
  const faq = Array.from(
    { length: 6 },
    (_, index) =>
      `<details style="border-bottom:1px solid #e5e7eb;padding:16px 0"><summary style="font-size:15px;font-weight:550;list-style:none">${["Can I change plans later?", "Do you offer discounts for nonprofits?", "How does billing work for new seats?", "Is there a free trial?", "Where is my data stored?", "Can I cancel anytime?"][index]}</summary><p style="margin:8px 0 0;font-size:14px;line-height:1.6;color:#4b5563">Yes. Changes apply at the next billing date and we prorate the difference for every seat you add in between.</p></details>`,
  ).join("");
  return `<div style="width:100%;font-family:'Chivo', ui-sans-serif, system-ui;background:#f9fafb;color:#111827"><nav style="display:flex;align-items:center;justify-content:space-between;padding:20px 64px"><div style="display:flex;align-items:center;gap:10px"><div style="width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#1d4ed8,#60a5fa)"></div><strong style="font-size:16px">Keyring</strong></div><div style="display:flex;gap:28px;font-size:14px;color:#4b5563"><a>Product</a><a>Security</a><a>Pricing</a><a>Customers</a><a>Docs</a></div><button style="height:36px;padding:0 16px;border-radius:9px;border:0;background:#111827;color:#fff;font-size:13px">Start free</button></nav><header style="padding:72px 64px 40px;display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center"><h1 style="margin:0;font-size:56px;line-height:1.05;font-weight:750;letter-spacing:-0.035em;max-width:760px">One keyring for every person on your team.</h1><p style="margin:0;font-size:18px;line-height:1.5;color:#4b5563;max-width:560px">Share access without sharing passwords. Pay per seat, cancel anytime.</p>${image ? `<img src="${image}" alt="" style="width:640px;height:220px;object-fit:cover;border-radius:16px;margin-top:12px"/>` : ""}</header><section style="display:grid;grid-template-columns:repeat(3,1fr);gap:20px;padding:0 64px">${plans}</section><section style="margin:56px 64px;padding:24px 28px;border-radius:16px;background:#fff;border:1px solid #e5e7eb"><h2 style="margin:0 0 12px;font-size:20px">Compare plans</h2>${compare}</section><section style="margin:0 64px 72px;max-width:760px"><h2 style="margin:0 0 8px;font-size:24px">Questions</h2>${faq}</section><footer style="padding:32px 64px;border-top:1px solid #e5e7eb;display:flex;justify-content:space-between;font-size:13px;color:#6b7280"><span>© 2026 Keyring</span><span>Privacy · Terms · Status</span></footer></div>`;
}

function settings(random: () => number) {
  const sections = ["Profile", "Notifications", "Billing", "Security"]
    .map((title) => {
      const rows = Array.from(
        { length: 6 },
        (_, index) =>
          `<div style="display:grid;grid-template-columns:240px 1fr auto;gap:24px;align-items:center;padding:14px 0;border-top:1px solid #f1f5f9"><div style="display:flex;flex-direction:column;gap:2px"><span style="font-size:13px;font-weight:550">${["Display name", "Email", "Weekly summary", "Currency", "Two-factor", "Sessions"][index]}</span><span style="font-size:12px;color:#64748b">Shown on shared budgets</span></div><input style="height:34px;padding:0 10px;border-radius:8px;border:1px solid #cbd5e1;font-size:13px" value="${["Mara Ellison", "mara@example.com", "Mondays", "USD", "Authenticator app", `${Math.round(random() * 5) + 1} active`][index]}"/><div style="width:36px;height:20px;border-radius:999px;background:${random() > 0.5 ? "#0f766e" : "#cbd5e1"};position:relative"><div style="position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff"></div></div></div>`,
      ).join("");
      return `<section style="background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:20px 24px"><h2 style="margin:0 0 6px;font-size:16px;font-weight:650">${title}</h2>${rows}</section>`;
    })
    .join("");
  return `<div style="display:flex;width:100%;font-family:'Schibsted Grotesk', ui-sans-serif, system-ui;background:#f8fafc;color:#0f172a"><aside style="width:220px;padding:24px 16px;display:flex;flex-direction:column;gap:4px">${[
    "General",
    "Budgets",
    "Accounts",
    "Categories",
    "Rules",
    "Members",
    "Integrations",
    "Billing",
  ]
    .map(
      (label, index) =>
        `<a style="padding:8px 10px;border-radius:8px;font-size:13px;background:${index === 0 ? "#e2e8f0" : "transparent"}">${label}</a>`,
    )
    .join(
      "",
    )}</aside><main style="flex:1;padding:32px 40px;display:flex;flex-direction:column;gap:18px"><h1 style="margin:0;font-size:24px;font-weight:700">Settings</h1>${sections}</main></div>`;
}

function hero(random: () => number, image: string | null) {
  const logos = Array.from(
    { length: 6 },
    (_, index) =>
      `<span style="font-size:15px;font-weight:700;letter-spacing:0.02em;color:#a1a1aa">${["NORTHWIND", "Halcyon", "ORBIT", "Lumen", "Basecamp", "Tidal"][index]}</span>`,
  ).join("");
  return `<div style="width:100%;height:100%;position:relative;overflow:hidden;font-family:'Hanken Grotesk', ui-sans-serif, system-ui;background:#0b0b0c;color:#fafafa"><nav style="display:flex;align-items:center;justify-content:space-between;padding:22px 56px"><strong style="font-size:17px">Ostra</strong><div style="display:flex;gap:26px;font-size:14px;color:#a1a1aa"><a>Features</a><a>Studio</a><a>Pricing</a><a>Learn</a></div><button style="height:36px;padding:0 16px;border-radius:999px;border:1px solid #3f3f46;background:transparent;color:#fafafa;font-size:13px">Sign in</button></nav><div style="display:grid;grid-template-columns:1.1fr 1fr;gap:40px;padding:72px 56px 40px;align-items:center"><div style="display:flex;flex-direction:column;gap:20px"><h1 style="margin:0;font-size:64px;line-height:1;font-weight:800;letter-spacing:-0.04em">See every sound you shape.</h1><p style="margin:0;font-size:18px;line-height:1.55;color:#a1a1aa;max-width:480px">A music studio with a scope on every track. Turn a filter, nudge a sample and watch the waveform answer.</p><div style="display:flex;gap:12px"><button style="height:44px;padding:0 20px;border-radius:999px;border:0;background:#a3e635;color:#0b0b0c;font-size:15px;font-weight:650">Start your 30-day free trial</button><button style="height:44px;padding:0 20px;border-radius:999px;border:1px solid #3f3f46;background:transparent;color:#fafafa;font-size:15px">Watch the 2-minute tour</button></div></div>${image ? `<img src="${image}" alt="" style="width:100%;height:340px;object-fit:cover;border-radius:20px"/>` : `<div style="height:340px;border-radius:20px;background:linear-gradient(135deg,#1e3a8a,#a3e635)"></div>`}</div><svg viewBox="0 0 1440 120" style="width:100%;height:120px"><path d="${Array.from({ length: 49 }, (_, index) => `${index === 0 ? "M" : "L"}${index * 30} ${Math.round(60 + Math.sin(index / 2 + random()) * 40)}`).join(" ")}" stroke="#a3e635" stroke-width="2" fill="none"/></svg><div style="display:flex;justify-content:space-between;padding:24px 56px;border-top:1px solid #27272a">${logos}</div></div>`;
}

function phone(random: () => number, kind: number, image: string | null) {
  const rows = Array.from(
    { length: 5 + (kind % 4) },
    (_, index) =>
      `<div style="display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;background:#fff;border:1px solid #ece7df"><div style="width:36px;height:36px;border-radius:10px;background:hsl(${Math.round(random() * 360)} 60% 85%)"></div><div style="display:flex;flex-direction:column;gap:2px;flex:1"><span style="font-size:14px;font-weight:600">${["Monstera", "Fiddle leaf fig", "Snake plant", "Pothos", "Calathea", "Peace lily", "ZZ plant", "Rubber plant"][index]}</span><span style="font-size:12px;color:#7c7368">Water in ${Math.round(random() * 6) + 1} days</span></div><span style="font-size:12px;font-weight:600;color:#3f6212">${Math.round(random() * 40) + 60}%</span></div>`,
  ).join("");
  return `<div style="display:flex;flex-direction:column;height:100%;font-family:'Familjen Grotesk', ui-sans-serif, system-ui;background:#f6f3ee;color:#1f1d1a"><div style="display:flex;justify-content:space-between;align-items:center;padding:14px 24px 0;font-size:14px;font-weight:600"><span>9:41</span><span>●●● ▮</span></div><div style="display:flex;justify-content:space-between;align-items:center;padding:18px 24px"><strong style="font-size:17px">Sprout</strong><span style="font-size:14px;color:#7c7368">Skip</span></div><div style="padding:0 24px;display:flex;flex-direction:column;gap:14px;flex:1">${image ? `<img src="${image}" alt="" style="width:100%;height:180px;object-fit:cover;border-radius:20px"/>` : `<svg viewBox="0 0 342 180" style="width:100%;height:180px"><circle cx="171" cy="90" r="80" fill="#d9f99d"/><circle cx="171" cy="90" r="52" fill="#84cc16"/><circle cx="171" cy="90" r="24" fill="#3f6212"/></svg>`}<h1 style="margin:0;font-size:28px;line-height:1.1;font-weight:700;letter-spacing:-0.02em">Every plant, on its own schedule.</h1><p style="margin:0;font-size:15px;line-height:1.5;color:#57534e">We learn the light in each room and remind you before leaves droop.</p>${rows}</div><div style="padding:16px 24px 28px;display:flex;flex-direction:column;gap:12px"><div style="display:flex;justify-content:center;gap:6px"><span style="width:18px;height:6px;border-radius:3px;background:#3f6212"></span><span style="width:6px;height:6px;border-radius:3px;background:#d6d3d1"></span><span style="width:6px;height:6px;border-radius:3px;background:#d6d3d1"></span></div><button style="height:52px;border-radius:16px;border:0;background:#1f1d1a;color:#fff;font-size:16px;font-weight:600">Continue</button></div></div>`;
}

/** One of four photo-like images as a PNG data URL (gradients with soft blobs). */
function stressImage(index: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 320;
  const context = canvas.getContext("2d")!;
  const gradient = context.createLinearGradient(0, 0, 480, 320);
  gradient.addColorStop(0, `hsl(${index * 80} 70% 55%)`);
  gradient.addColorStop(1, `hsl(${index * 80 + 140} 60% 30%)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 480, 320);
  for (let dot = 0; dot < 120; dot++) {
    context.fillStyle = `hsl(${(dot * 37) % 360} 60% ${30 + (dot % 50)}% / 0.35)`;
    context.beginPath();
    context.arc((dot * 131) % 480, (dot * 71) % 320, 4 + (dot % 24), 0, Math.PI * 2);
    context.fill();
  }
  return canvas.toDataURL("image/png");
}

type Template = { kind: "dashboard" | "pricing" | "settings" | "hero" | "phone"; copies: number };

/** 48 frames: a dozen dashboards, pricing and settings pages, heroes, then twenty phone screens. */
const PLAN: readonly Template[] = [
  { kind: "dashboard", copies: 12 },
  { kind: "pricing", copies: 8 },
  { kind: "settings", copies: 3 },
  { kind: "hero", copies: 5 },
  { kind: "phone", copies: 20 },
];

const SIZES: Readonly<Record<Template["kind"], { width: number; height: number }>> = {
  dashboard: { width: 1440, height: 1100 },
  pricing: { width: 1440, height: 2760 },
  settings: { width: 1440, height: 1460 },
  hero: { width: 1440, height: 880 },
  phone: { width: 390, height: 844 },
};

const FADE_IN = [
  { offsets: "0%", style: "opacity:0;translate:0 12px" },
  { offsets: "100%", style: "opacity:1;translate:0 0" },
];

/**
 * The page: wide frames six to a row and phones twelve to a row, every third frame with an
 * image, a shader layer on every tenth and a looping entrance on three phones. `frames` caps it
 * (default 48, the store's limit for a page).
 */
export function stressFrames({ frames: count = 48 }: { frames?: number } = {}): DesignFrame[] {
  const images = [0, 1, 2, 3].map(stressImage);
  const random = numbers(7);
  const frames: DesignFrame[] = [];
  for (const { kind, copies } of PLAN)
    for (let copy = 0; copy < copies && frames.length < count; copy++) {
      const index = frames.length;
      const image = index % 3 === 0 ? images[index % images.length]! : null;
      const html =
        kind === "dashboard"
          ? dashboard(random, image)
          : kind === "pricing"
            ? pricing(random, image)
            : kind === "settings"
              ? settings(random)
              : kind === "hero"
                ? hero(random, image)
                : phone(random, copy, image);
      const id = `s${index + 1}`;
      const layers = layersFromHtml(html, id);
      if (index % 10 === 5) {
        const shaderId = `${id}-shader`;
        layers.nodes.push({
          id: shaderId,
          type: "element",
          tag: "matter-shader",
          attributes: {
            type: "mesh-gradient",
            style:
              "position:absolute;left:24px;bottom:24px;width:240px;height:150px;border-radius:14px;z-index:4",
          },
          children: [],
        });
        layers.roots.push(shaderId);
      }
      const animated = kind === "phone" && copy % 7 === 1;
      const nodes = animated
        ? layers.nodes.map((node) =>
            node.id === layers.roots[0] && node.type === "element"
              ? {
                  ...node,
                  attributes: {
                    ...node.attributes,
                    style: `${node.attributes.style ?? ""};animation:fade-in 900ms ease-out infinite alternate`,
                  },
                }
              : node,
          )
        : layers.nodes;
      frames.push({
        id,
        title: `${kind[0]!.toUpperCase()}${kind.slice(1)} ${copy + 1}`,
        x: 0,
        y: 0,
        ...SIZES[kind],
        revision: 1,
        style: "background:#ffffff",
        layers: { roots: layers.roots, nodes },
        ...(animated ? { keyframes: [{ name: "fade-in", steps: FADE_IN }] } : {}),
      });
    }
  // Rows like an agent places screens: wide frames six to a row, phones twelve.
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let inRow = 0;
  let wide: boolean | null = null;
  return frames.map((frame) => {
    const isWide = frame.width > 800;
    if (wide !== null && (wide !== isWide || inRow >= (isWide ? 6 : 12))) {
      x = 0;
      y += rowHeight + 200;
      rowHeight = 0;
      inRow = 0;
    }
    wide = isWide;
    const placed = { ...frame, x, y };
    x += frame.width + 120;
    rowHeight = Math.max(rowHeight, frame.height);
    inRow++;
    return placed;
  });
}
