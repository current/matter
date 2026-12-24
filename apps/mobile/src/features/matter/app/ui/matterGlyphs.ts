import type { SFSymbol } from "expo-symbols";

import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";

/**
 * One glyph per thing: the SF Symbol nearest in shape and meaning to the one the Mac draws for it
 * (MatterTimelineIcons.tsx, matter/icons/hugeicons.ts). `MGlyph` draws it in a page and
 * `matterSymbol` names it for bars, menus and swipes, so a page and its bar are one family.
 */
const MATTER_GLYPHS = {
  // Destinations
  newChat: "square.and.pencil",
  search: "magnifyingglass",
  needsYou: "tray",
  tasks: "checklist",
  issues: "rectangle.split.3x1",
  pullRequests: PullRequestGlyph.pullRequest,
  automations: "clock",
  design: "paintpalette",
  bots: "person.2",
  rooms: "bubble.left.and.bubble.right",
  usage: "chart.bar",
  settings: "gearshape",
  // A chat, and what its menu does
  chat: "bubble.left",
  archive: "archivebox",
  unarchive: "arrow.uturn.backward",
  hide: "eye.slash",
  unhide: "eye",
  pin: "pin",
  unpin: "pin.slash",
  snooze: "clock",
  rename: "pencil",
  markUnread: "envelope.open",
  regenerate: "arrow.clockwise",
  copy: "doc.on.doc",
  share: "square.and.arrow.up",
  guest: "person.badge.plus",
  delete: "trash",
  more: "ellipsis",
  reply: "arrowshape.turn.up.left",
  // Modes
  build: "hammer",
  plan: "list.clipboard",
  goal: "target",
  orchestrate: "point.3.connected.trianglepath.dotted",
  subagent: "person.2",
  // Git
  branch: "arrow.triangle.branch",
  worktree: "arrow.triangle.branch",
  commit: "smallcircle.filled.circle",
  diff: "plus.forwardslash.minus",
  pullRequestDraft: "circle.dashed",
  pullRequestMerged: PullRequestGlyph.merged,
  pullRequestClosed: "xmark.circle",
  // What an agent does
  terminal: "terminal",
  read: "book",
  edit: "square.and.pencil",
  web: "safari",
  browser: "globe",
  tool: "wrench.adjustable",
  workflow: "point.topleft.down.to.point.bottomright.curvepath",
  // Places, people and files
  project: "folder",
  addProject: "folder.badge.plus",
  file: "doc.text",
  image: "photo",
  machine: "desktopcomputer",
  laptop: "laptopcomputer",
  server: "server.rack",
  phone: "iphone",
  cloud: "cloud",
  person: "person.crop.circle",
  email: "envelope",
  call: "phone",
  primary: "star",
  memory: "folder",
  // Settings
  general: "slider.horizontal.3",
  appearance: "paintpalette",
  agents: "cpu",
  messages: "text.bubble",
  addons: "puzzlepiece.extension",
  usageLimits: "gauge.with.dots.needle.33percent",
  connection: "powerplug",
  notifications: "bell",
  voice: "waveform",
  microphone: "mic",
  key: "key",
  permission: "checkmark.shield",
  link: "link",
  sound: "speaker.wave.2",
  keyboard: "keyboard",
  storage: "internaldrive",
  labs: "flask",
  info: "info.circle",
  // Marks and controls
  warning: "exclamationmark.triangle",
  error: "exclamationmark.circle",
  done: "checkmark.circle",
  add: "plus",
  check: "checkmark",
  close: "xmark",
  stop: "stop.circle",
  play: "play",
  download: "arrow.down.to.line",
  openOutside: "arrow.up.right.square",
} as const satisfies Record<string, SFSymbol>;

export type MatterGlyphName = keyof typeof MATTER_GLYPHS;

export function matterSymbol(name: MatterGlyphName): SFSymbol {
  return MATTER_GLYPHS[name];
}
