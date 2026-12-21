import { describe, expect, it } from "vite-plus/test";
import {
  extractMatterUiExcerpt,
  isSafeJsonRenderUrl,
  MATTER_JSON_RENDER_COMPONENT_NAMES,
  parseAndValidateMatterUiSpec,
} from "./matterJsonRenderCatalog.ts";

const VALID_DASHBOARD = JSON.stringify({
  root: "page",
  state: {
    activeTab: "overview",
    search: "",
    includeDrafts: true,
    budget: 2500,
  },
  elements: {
    page: {
      type: "Page",
      props: {
        title: "Q4 Launch Dashboard",
        subtitle: "Live metrics across web, desktop, and mobile",
        badge: "Live",
        badgeVariant: "success",
      },
      children: ["metrics", "tabs", "link"],
    },
    metrics: {
      type: "Grid",
      props: { columns: 2, gap: "md" },
      children: ["m1", "m2"],
    },
    m1: {
      type: "Metric",
      props: { label: "Active Users", value: "48.2K", delta: "+14.2%", trend: "up" },
      children: [],
    },
    m2: {
      type: "Metric",
      props: { label: "Error Rate", value: "0.08%", delta: "-0.02%", trend: "down" },
      children: [],
    },
    tabs: {
      type: "Tabs",
      props: {
        value: { $bindState: "/activeTab" },
        tabs: [
          { value: "overview", label: "Overview" },
          { value: "details", label: "Details" },
        ],
      },
      children: ["tabOverview", "tabDetails"],
    },
    tabOverview: {
      type: "TabPanel",
      props: { value: "overview" },
      children: ["search", "table"],
    },
    search: {
      type: "SearchInput",
      props: {
        value: { $bindState: "/search" },
        placeholder: "Filter services…",
      },
      children: [],
    },
    table: {
      type: "Table",
      props: {
        filterQuery: { $state: "/search" },
        columns: [
          { key: "service", label: "Service", sortable: true },
          { key: "latency", label: "p95 (ms)", align: "right", format: "number", sortable: true },
          { key: "status", label: "Status", format: "badge" },
        ],
        rows: [
          { service: "API Gateway", latency: 42, status: "Healthy" },
          { service: "Relay Edge", latency: 18, status: "Healthy" },
        ],
      },
      children: [],
    },
    tabDetails: {
      type: "TabPanel",
      props: { value: "details" },
      children: ["resetBtn"],
    },
    resetBtn: {
      type: "Button",
      props: { label: "Reset filters", variant: "outline" },
      on: { press: { action: "resetState", params: {} } },
      children: [],
    },
    link: {
      type: "Link",
      props: { label: "Status Page", href: "https://status.example.com" },
      children: [],
    },
  },
});

describe("matterJsonRenderCatalog", () => {
  it("exposes all curated Matter catalog components", () => {
    expect(MATTER_JSON_RENDER_COMPONENT_NAMES).toEqual(
      expect.arrayContaining([
        "Page",
        "Section",
        "Stack",
        "Grid",
        "Tabs",
        "TabPanel",
        "Divider",
        "Metric",
        "Card",
        "Table",
        "KeyValue",
        "Badge",
        "Progress",
        "Callout",
        "BarChart",
        "LineChart",
        "AreaChart",
        "PieChart",
        "Select",
        "SegmentedControl",
        "SearchInput",
        "Toggle",
        "Slider",
        "Button",
        "Heading",
        "Text",
        "Link",
        "List",
        "TimelineItem",
      ]),
    );
  });

  it("validates a rich interactive dashboard spec with $bindState and $state", () => {
    const result = parseAndValidateMatterUiSpec(VALID_DASHBOARD);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.spec.root).toBe("page");
      expect(Object.keys(result.spec.elements)).toHaveLength(11);
    }
  });

  it("enforces safe https/http URLs only", () => {
    expect(isSafeJsonRenderUrl("https://matter.app/docs")).toBe(true);
    expect(isSafeJsonRenderUrl("http://localhost:3000/demo")).toBe(true);
    expect(isSafeJsonRenderUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeJsonRenderUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeJsonRenderUrl("vbscript:msgbox(1)")).toBe(false);
    expect(isSafeJsonRenderUrl("//evil.example/foo")).toBe(false);
    expect(isSafeJsonRenderUrl("https://evil.example/a\nb")).toBe(false);
  });

  it("rejects Link elements with unsafe hrefs", () => {
    const unsafe = JSON.stringify({
      root: "link",
      elements: {
        link: {
          type: "Link",
          props: { label: "Bad", href: "javascript:alert(1)" },
          children: [],
        },
      },
    });
    const result = parseAndValidateMatterUiSpec(unsafe);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("unsafe href");
    }
  });

  it("rejects unknown components, unsupported actions, malformed JSON, and cycles", () => {
    expect(parseAndValidateMatterUiSpec("{not json").ok).toBe(false);
    expect(parseAndValidateMatterUiSpec("[]").ok).toBe(false);

    const unknownComponent = parseAndValidateMatterUiSpec(
      JSON.stringify({
        root: "x",
        elements: { x: { type: "RawScript", props: {}, children: [] } },
      }),
    );
    expect(unknownComponent.ok).toBe(false);
    if (!unknownComponent.ok) expect(unknownComponent.error).toContain("unknown component");

    const unsafeAction = parseAndValidateMatterUiSpec(
      JSON.stringify({
        root: "btn",
        elements: {
          btn: {
            type: "Button",
            props: { label: "Run" },
            on: { press: { action: "evalCode", params: {} } },
            children: [],
          },
        },
      }),
    );
    expect(unsafeAction.ok).toBe(false);
    if (!unsafeAction.ok) expect(unsafeAction.error).toContain("unsupported action");

    const cycle = parseAndValidateMatterUiSpec(
      JSON.stringify({
        root: "a",
        elements: {
          a: { type: "Stack", props: {}, children: ["b"] },
          b: { type: "Stack", props: {}, children: ["a"] },
        },
      }),
    );
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.error).toContain("cycle");

    const prototypeKey = parseAndValidateMatterUiSpec(
      '{"root":"a","elements":{"a":{"type":"Text","props":{"text":"hi","__proto__":{"polluted":true}},"children":[]}}}',
    );
    expect(prototypeKey.ok).toBe(false);
    if (!prototypeKey.ok) expect(prototypeKey.error).toContain("disallowed object keys");
  });

  it("extracts readable excerpts from UI specs", () => {
    const excerpt = extractMatterUiExcerpt(VALID_DASHBOARD, "Q4 Launch Dashboard", 120);
    expect(excerpt).toContain("Live metrics across web, desktop, and mobile");
    expect(excerpt).toContain("Active Users: 48.2K");
  });
});
