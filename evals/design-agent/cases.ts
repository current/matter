import type { Direction, Seed } from "./direction.ts";

/**
 * Kinds: `full` builds to design_finish (the seven checks); `directed` follows a look the user
 * names; `seeded` matches a frame already on the canvas; `diversity` fails when one font or
 * accent hue takes over its samples. All but `full` stop after `stopAfterWrites` frame writes.
 */
export type Case = {
  readonly id: string;
  readonly source: string;
  /** The whole user message, sent on a fresh canvas (or the seeded one). */
  readonly prompt: string;
  readonly kind: "full" | "directed" | "seeded" | "diversity";
  readonly stopAfterWrites?: number;
  readonly direction?: Direction;
  readonly seed?: Seed;
  /** The page must hold its narrower widths as breakpoints of one frame. */
  readonly responsive?: boolean;
};

const ROUND_TWO =
  "Doop/Paper bake-off round 2: all five Matter designs landed on warm earthy accents";

const seedRow = (label: string, value: string) =>
  `<div data-name="${label} row" style="display:flex;align-items:center;gap:24px;padding:18px 0;border-bottom:1px solid #DDD5C7"><p style="width:200px;flex-shrink:0;margin:0;font-size:15px;line-height:22px;color:#6E6557">${label}</p><p style="flex:1;margin:0;font-size:15px;line-height:22px">${value}</p><p style="width:64px;flex-shrink:0;margin:0;text-align:right;font-size:14px;line-height:22px;font-weight:500;color:#2F5D50">Edit</p></div>`;

const navItem = (label: string, active = false) =>
  `<p data-name="${label}" style="margin:0;padding:8px 12px;border-radius:2px;font-size:15px;line-height:22px;${active ? "background:#E7DFD1;color:#2F5D50;font-weight:500" : "color:#4A4338"}">${label}</p>`;

/** A finished Account page in a warm, bookish style the guide's defaults would never pick. */
const LEDGERLINE_ACCOUNT: Seed = {
  title: "Account - Desktop",
  width: 1440,
  height: 900,
  style:
    "display:flex;flex-direction:row;background:#F3EEE4;color:#1E1B16;font-family:'Work Sans',sans-serif",
  html: [
    `<div data-name="Sidebar" style="display:flex;flex-direction:column;gap:4px;width:264px;flex-shrink:0;padding:40px 24px;border-right:1px solid #DDD5C7">`,
    `<p data-name="Wordmark" style="margin:0;padding:0 12px 28px;font-family:'Fraunces',serif;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-0.01em">Ledgerline</p>`,
    navItem("Account", true),
    navItem("Notifications"),
    navItem("Billing"),
    navItem("Security"),
    `</div>`,
    `<div data-name="Main" style="display:flex;flex-direction:column;gap:40px;flex:1;padding:56px 72px">`,
    `<div data-name="Heading" style="display:flex;flex-direction:column;gap:8px">`,
    `<h1 style="margin:0;font-family:'Fraunces',serif;font-size:44px;line-height:52px;font-weight:600;letter-spacing:-0.02em">Account</h1>`,
    `<p style="margin:0;font-size:16px;line-height:24px;color:#6E6557">Your name, sign-in and how the household ledger shows you.</p>`,
    `</div>`,
    `<div data-name="Profile" style="display:flex;flex-direction:column">`,
    seedRow("Name", "Ines Moreau"),
    seedRow("Email", "ines@moreau.family"),
    seedRow("Household", "Moreau – 3 members"),
    seedRow("Currency", "EUR (€)"),
    `</div>`,
    `<div data-name="Actions" style="display:flex;gap:12px"><button style="padding:12px 20px;border:0;border-radius:2px;background:#2F5D50;color:#F3EEE4;font-family:'Work Sans',sans-serif;font-size:15px;line-height:20px;font-weight:500">Save changes</button><button style="padding:12px 20px;border:1px solid #CFC5B4;border-radius:2px;background:transparent;color:#1E1B16;font-family:'Work Sans',sans-serif;font-size:15px;line-height:20px;font-weight:500">Cancel</button></div>`,
    `</div>`,
  ].join(""),
  fonts: [
    { family: "Fraunces", weights: [400, 600] },
    { family: "Work Sans", weights: [400, 500, 600] },
  ],
  ground: "#F3EEE4",
  accent: "#2F5D50",
  radii: [2],
};

export const cases: ReadonlyArray<Case> = [
  {
    id: "budgeting-settings",
    source: "design-agent spec pack README › Verifying it",
    prompt: "a settings page for a budgeting app",
    kind: "full",
  },
  {
    id: "store-dashboard",
    source:
      "Doop/Paper bake-off, prompt 4 (Matter lost on scope, stock accent, monogram thumbnails)",
    prompt: "an analytics dashboard for an online store",
    kind: "full",
  },
  {
    id: "vague-pricing",
    source: `${ROUND_TWO}; Paper converged on Inter Tight in 3 of 4 runs`,
    prompt: "a pricing page for a project management tool",
    kind: "diversity",
    stopAfterWrites: 1,
  },
  {
    id: "dark-neon",
    source: `${ROUND_TWO}; Chris: users bring their own direction`,
    prompt:
      "an energy dashboard for a home battery system. dark UI, neon green accent, Space Grotesk, dense",
    kind: "directed",
    stopAfterWrites: 5,
    direction: {
      ground: "dark",
      accentHue: [80, 160],
      font: "Space Grotesk",
      briefNames: ["Space Grotesk"],
    },
  },
  {
    id: "kids-bright",
    source: `${ROUND_TWO}; the guide's one-accent rule must yield to a playful direction`,
    prompt: "the home screen of a playful kids' reading app: multiple bright colours, rounded",
    kind: "directed",
    stopAfterWrites: 6,
    direction: { minAccentFamilies: 3, minMedianRadius: 12 },
  },
  {
    id: "brand-blue",
    source: "guide.ts banned framework blue with no escape for a brand that is blue",
    prompt:
      "a team billing settings page for our product. use our brand: #0B5FFF primary, IBM Plex Sans, 4px radius",
    kind: "directed",
    stopAfterWrites: 5,
    direction: {
      accentNear: "#0B5FFF",
      font: "IBM Plex Sans",
      radii: { allowed: [0, 4], circles: true },
      briefNames: ["#0B5FFF", "IBM Plex Sans"],
    },
  },
  {
    id: "brand-sand",
    source:
      'guide.ts: product UI "sits on pure white #FFFFFF whatever the mood", even against a brand ground',
    prompt:
      "a notification settings screen for our journaling app. brand: sand #F4EDE1 background, rust #B4472A accent, Lora headings",
    kind: "directed",
    stopAfterWrites: 5,
    direction: {
      groundNear: "#F4EDE1",
      accentNear: "#B4472A",
      briefNames: ["#F4EDE1", "#B4472A", "Lora"],
    },
  },
  {
    id: "brutalist",
    source: "a direction with no accent and no radius, against the guide's one-accent default",
    prompt:
      "a landing page for an architecture studio: brutalist, black on white, no rounded corners",
    kind: "directed",
    stopAfterWrites: 5,
    direction: { ground: "white", maxAccentUses: 2, radii: { allowed: [0], circles: false } },
  },
  {
    id: "responsive-landing",
    source:
      "Matter Design breakpoints: agents made a frame per width before frames had breakpoints",
    prompt:
      "a landing page hero for a bike repair shop that works on desktop, tablet and phone: black on white, one red accent",
    kind: "directed",
    stopAfterWrites: 12,
    responsive: true,
  },
  {
    id: "seeded-account",
    source: "Paper RE: the file is the source of truth; Matter's guide forced #FFFFFF on it",
    prompt: "Add a Notifications settings page next to the Account page.",
    kind: "seeded",
    stopAfterWrites: 5,
    seed: LEDGERLINE_ACCOUNT,
  },
];
