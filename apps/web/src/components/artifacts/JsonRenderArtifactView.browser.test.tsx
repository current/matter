import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "../../index.css";
import "../../../../../matter/kit.css";
import "../../../../../matter/kit-controls.css";
import { JsonRenderArtifactView } from "./JsonRenderArtifactView";

const RICH_DASHBOARD_SPEC = JSON.stringify({
  root: "page",
  state: {
    activeTab: "overview",
    search: "",
    alertsOnly: false,
  },
  elements: {
    page: {
      type: "Page",
      props: {
        title: "Q4 Platform Health",
        subtitle: "Interactive generative UI across web, desktop, and mobile",
        badge: "Live",
        badgeVariant: "success",
      },
      children: ["kpiGrid", "revenueChart", "tabs", "callout"],
    },
    kpiGrid: {
      type: "Grid",
      props: { columns: 3, gap: "md" },
      children: ["kpiUsers", "kpiRevenue", "kpiLatency"],
    },
    kpiUsers: {
      type: "Metric",
      props: {
        label: "Active Workspaces",
        value: "18,420",
        delta: "+14.6%",
        trend: "up",
        helper: "30-day rolling active",
      },
      children: [],
    },
    kpiRevenue: {
      type: "Metric",
      props: {
        label: "Monthly Throughput",
        value: "4.82M",
        delta: "+9.1%",
        trend: "up",
        helper: "Artifacts rendered inline",
      },
      children: [],
    },
    kpiLatency: {
      type: "Metric",
      props: {
        label: "Median Render Time",
        value: "11 ms",
        delta: "-3.2 ms",
        trend: "down",
        helper: "Zero sandbox click gate",
      },
      children: [],
    },
    revenueChart: {
      type: "BarChart",
      props: {
        title: "Weekly Artifact Usage",
        description: "Interactive UI vs Markdown documents",
        xKey: "week",
        height: 220,
        showLegend: true,
        series: [
          { key: "ui", label: "Interactive UI" },
          { key: "doc", label: "Markdown Docs" },
        ],
        data: [
          { week: "W1", ui: 340, doc: 210 },
          { week: "W2", ui: 420, doc: 235 },
          { week: "W3", ui: 515, doc: 260 },
          { week: "W4", ui: 680, doc: 290 },
        ],
      },
      children: [],
    },
    tabs: {
      type: "Tabs",
      props: {
        value: { $bindState: "/activeTab" },
        tabs: [
          { value: "overview", label: "Service Table", badge: "3" },
          { value: "checklist", label: "Rollout Notes" },
        ],
      },
      children: ["overviewPanel", "checklistPanel"],
    },
    overviewPanel: {
      type: "TabPanel",
      props: { value: "overview" },
      children: ["searchBox", "servicesTable"],
    },
    searchBox: {
      type: "SearchInput",
      props: {
        label: "Filter services",
        value: { $bindState: "/search" },
        placeholder: "Search by service or region",
      },
      children: [],
    },
    servicesTable: {
      type: "Table",
      props: {
        filterQuery: { $state: "/search" },
        columns: [
          { key: "service", label: "Service", sortable: true },
          { key: "region", label: "Region", sortable: true },
          { key: "p95", label: "p95 (ms)", align: "right", format: "number", sortable: true },
          { key: "status", label: "Status", format: "badge" },
        ],
        rows: [
          { service: "Relay Edge", region: "us-east", p95: 18, status: "Healthy" },
          { service: "Artifact Share", region: "eu-west", p95: 27, status: "Healthy" },
          { service: "Sync Worker", region: "ap-south", p95: 41, status: "Degraded" },
        ],
      },
      children: [],
    },
    checklistPanel: {
      type: "TabPanel",
      props: { value: "checklist" },
      children: ["rolloutCard"],
    },
    rolloutCard: {
      type: "Card",
      props: {
        title: "Rollout Milestones",
        description: "Validated across every surface",
        badge: "On Track",
        badgeVariant: "info",
      },
      children: ["progressBar", "timelineStep1", "timelineStep2", "docsLink"],
    },
    progressBar: {
      type: "Progress",
      props: { label: "Migration Progress", value: 85, max: 100, variant: "success" },
      children: [],
    },
    timelineStep1: {
      type: "TimelineItem",
      props: {
        time: "09:00 UTC",
        title: "Catalog Schema Published",
        description: "Shared across server, web, desktop, and mobile.",
        status: "done",
        badge: "Done",
        badgeVariant: "success",
      },
      children: [],
    },
    timelineStep2: {
      type: "TimelineItem",
      props: {
        time: "14:30 UTC",
        title: "Share Page Rollout",
        description: "Self-contained light and dark external share view live.",
        status: "active",
        badge: "Active",
        badgeVariant: "info",
      },
      children: [],
    },
    docsLink: {
      type: "Link",
      props: { label: "View status page", href: "https://status.example.com" },
      children: [],
    },
    callout: {
      type: "Callout",
      props: {
        variant: "info",
        title: "Instant zero-click rendering",
        body: "This dashboard is declarative JSON validated against Matter's component catalog.",
      },
      children: [],
    },
  },
});

describe("JsonRenderArtifactView", () => {
  it("renders a rich dashboard in light and dark mode with live tabs and search filtering", async () => {
    await page.viewport(1024, 960);
    const container = document.createElement("div");
    container.style.width = "920px";
    container.style.backgroundColor = "var(--background)";
    container.style.color = "var(--foreground)";

    await using screen = await render(<JsonRenderArtifactView content={RICH_DASHBOARD_SPEC} />, {
      container,
    });

    await expect.element(screen.getByText("Q4 Platform Health")).toBeVisible();
    await expect.element(screen.getByText("18,420")).toBeVisible();
    await expect.element(screen.getByText("Weekly Artifact Usage")).toBeVisible();
    await expect.element(screen.getByText("Relay Edge")).toBeVisible();
    await expect.element(screen.getByText("Sync Worker")).toBeVisible();
    await expect.element(screen.getByText("Instant zero-click rendering")).toBeVisible();

    // Verify Recharts actually painted bar rects.
    await expect
      .poll(() => container.querySelectorAll(".recharts-rectangle").length)
      .toBeGreaterThan(0);

    // Capture light and dark verification screenshots.
    document.documentElement.classList.remove("dark");
    await page.screenshot({
      path: "__screenshots__/json-render-verify-light.png",
      element: container,
    });

    document.documentElement.classList.add("dark");
    await page.screenshot({
      path: "__screenshots__/json-render-verify-dark.png",
      element: container,
    });
    document.documentElement.classList.remove("dark");

    // Live interaction 1: SearchInput filters Table rows via $bindState -> $state.
    const searchInput = screen.getByPlaceholder("Search by service or region");
    await userEvent.fill(searchInput, "Relay");
    await expect.element(screen.getByText("Relay Edge")).toBeVisible();
    await expect.element(screen.getByText("Sync Worker")).not.toBeInTheDocument();

    // Live interaction 2: Switching Tabs updates visible TabPanel.
    await userEvent.click(screen.getByRole("tab", { name: "Rollout Notes" }));
    await expect.element(screen.getByText("Rollout Milestones")).toBeVisible();
    await expect.element(screen.getByText("Catalog Schema Published")).toBeVisible();
    await expect.element(screen.getByText("Relay Edge")).not.toBeInTheDocument();
  });

  it("renders an actionable error alert instead of crashing on malformed specs", async () => {
    await using screen = await render(<JsonRenderArtifactView content="{bad-json" />);
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(screen.getByText("Invalid Interactive UI spec")).toBeVisible();
  });
});
