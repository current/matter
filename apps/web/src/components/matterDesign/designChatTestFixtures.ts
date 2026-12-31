// Test-only works and frames for the chat-side design surfaces; light on purpose, so those tests
// do not load the editor harness and its whole module graph.
import type { CanvasPage, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayer } from "@t3tools/contracts/matterDesign/designCanvas";

export const at = (second: number) => new Date(Date.UTC(2026, 10, 10, 0, 0, second)).toISOString();

const heading = (id: string, text: string): DesignLayer[] => [
  {
    id: `${id}-title`,
    type: "element",
    tag: "h2",
    attributes: { style: "margin:24px;font:600 28px/1.2 system-ui;color:#111" },
    children: [`${id}-text`],
  },
  { id: `${id}-text`, type: "text", text },
];

/** A white frame with a heading, so a thumbnail shows something. */
export const frameOf = (id: string, overrides: Partial<DesignFrame> = {}): DesignFrame => ({
  id,
  title: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  revision: 1,
  style: "background:#ffffff",
  layers: { roots: [`${id}-title`], nodes: heading(id, overrides.title ?? id) },
  ...overrides,
});

export const workOf = (frames: DesignFrame[], page: Partial<CanvasPage> = {}): CanvasWork => ({
  version: 3,
  kind: "work",
  id: "work1",
  title: "Work",
  folderId: null,
  projectId: null,
  createdAt: at(0),
  updatedAt: at(1),
  archivedAt: null,
  assets: [],
  chats: [],
  pages: [
    {
      id: "page1",
      title: "Page 1",
      viewport: { x: 0, y: 0, zoom: 1 },
      frames,
      comments: [],
      ...page,
    },
  ],
});
