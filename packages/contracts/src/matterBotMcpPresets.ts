import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { MatterBotConnectionSaved } from "./matterBotConnections.ts";

export type MatterBotMcpCategory =
  | "featured"
  | "productivity"
  | "developer"
  | "design"
  | "data"
  | "docs";
export interface MatterBotMcpPreset {
  readonly id: string;
  readonly name: string;
  readonly category: Exclude<MatterBotMcpCategory, "featured">;
  readonly featured: boolean;
  readonly auth: "oauth" | "none" | "bearer";
  readonly url: `https://${string}`;
  readonly docs: `https://${string}`;
  readonly description: string;
}

function app(
  id: string,
  name: string,
  category: MatterBotMcpPreset["category"],
  url: MatterBotMcpPreset["url"],
  docs: MatterBotMcpPreset["docs"],
  description: string,
  auth: MatterBotMcpPreset["auth"] = "oauth",
) {
  return { id, name, category, url, docs, description, auth };
}

const workspace = "https://developers.google.com/workspace/guides/configure-mcp-servers";
const featured = [
  app(
    "gmail",
    "Gmail",
    "productivity",
    "https://gmailmcp.googleapis.com/mcp/v1",
    workspace,
    "Find messages and read email threads",
  ),
  app(
    "google-calendar",
    "Google Calendar",
    "productivity",
    "https://calendarmcp.googleapis.com/mcp/v1",
    workspace,
    "Check availability and upcoming events",
  ),
  app(
    "google-drive",
    "Google Drive",
    "productivity",
    "https://drivemcp.googleapis.com/mcp/v1",
    workspace,
    "Find files and read shared documents",
  ),
  app(
    "linear",
    "Linear",
    "productivity",
    "https://mcp.linear.app/mcp",
    "https://linear.app/docs/mcp",
    "Track issues, cycles and projects",
  ),
  app(
    "notion",
    "Notion",
    "productivity",
    "https://mcp.notion.com/mcp",
    "https://developers.notion.com/docs/mcp",
    "Search pages and update databases",
  ),
  app(
    "slack",
    "Slack",
    "productivity",
    "https://mcp.slack.com/mcp",
    "https://docs.slack.dev/ai/slack-mcp-server/",
    "Find conversations and send messages",
  ),
  app(
    "github",
    "GitHub",
    "developer",
    "https://api.githubcopilot.com/mcp/",
    "https://github.com/github/github-mcp-server",
    "Work with repositories, issues and pull requests",
    "bearer",
  ),
  app(
    "figma",
    "Figma",
    "design",
    "https://mcp.figma.com/mcp",
    "https://developers.figma.com/docs/figma-mcp-server/",
    "Read design files and inspect components",
  ),
  app(
    "stripe",
    "Stripe",
    "data",
    "https://mcp.stripe.com",
    "https://docs.stripe.com/mcp",
    "Find payments, customers and subscriptions",
  ),
  app(
    "vercel",
    "Vercel",
    "developer",
    "https://mcp.vercel.com",
    "https://vercel.com/docs/mcp",
    "Inspect deployments and runtime logs",
  ),
  app(
    "supabase",
    "Supabase",
    "developer",
    "https://mcp.supabase.com/mcp",
    "https://supabase.com/docs/guides/getting-started/mcp",
    "Explore schemas and run SQL",
  ),
  app(
    "sentry",
    "Sentry",
    "developer",
    "https://mcp.sentry.dev/mcp",
    "https://docs.sentry.io/product/sentry-mcp/",
    "Trace errors and investigate regressions",
  ),
  app(
    "posthog",
    "PostHog",
    "data",
    "https://mcp.posthog.com/mcp",
    "https://posthog.com/docs/model-context-protocol",
    "Analyze usage and manage feature flags",
  ),
  app(
    "atlassian",
    "Atlassian",
    "productivity",
    "https://mcp.atlassian.com/v1/mcp",
    "https://support.atlassian.com/atlassian-rovo-mcp-server/",
    "Work with Jira issues and Confluence pages",
  ),
  app(
    "granola",
    "Granola",
    "productivity",
    "https://mcp.granola.ai/mcp",
    "https://docs.granola.ai/",
    "Find notes from meetings",
  ),
  app(
    "context7",
    "Context7",
    "docs",
    "https://mcp.context7.com/mcp",
    "https://context7.com/docs",
    "Look up current library documentation",
    "none",
  ),
  app(
    "deepwiki",
    "DeepWiki",
    "docs",
    "https://mcp.deepwiki.com/mcp",
    "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
    "Explore public GitHub codebases",
    "none",
  ),
  app(
    "exa",
    "Exa",
    "data",
    "https://mcp.exa.ai/mcp",
    "https://docs.exa.ai/reference/exa-mcp",
    "Search the web for relevant sources",
    "none",
  ),
  app(
    "firecrawl",
    "Firecrawl",
    "data",
    "https://mcp.firecrawl.dev/v2/mcp",
    "https://docs.firecrawl.dev/mcp-server",
    "Search, scrape and parse web pages",
    "none",
  ),
];

const more = [
  app(
    "google-docs",
    "Google Docs",
    "productivity",
    "https://docsmcp.googleapis.com/mcp/v1",
    workspace,
    "Read and revise documents",
  ),
  app(
    "google-sheets",
    "Google Sheets",
    "data",
    "https://sheetsmcp.googleapis.com/mcp/v1",
    workspace,
    "Read and update spreadsheet cells",
  ),
  app(
    "google-slides",
    "Google Slides",
    "productivity",
    "https://slidesmcp.googleapis.com/mcp/v1",
    workspace,
    "Build and edit presentations",
  ),
  app(
    "google-tasks",
    "Google Tasks",
    "productivity",
    "https://tasksmcp.googleapis.com/mcp/v1",
    workspace,
    "Organize tasks and lists",
  ),
  app(
    "google-chat",
    "Google Chat",
    "productivity",
    "https://chatmcp.googleapis.com/mcp/v1",
    workspace,
    "Read conversations and post messages",
  ),
  app(
    "asana",
    "Asana",
    "productivity",
    "https://mcp.asana.com/v2/mcp",
    "https://developers.asana.com/docs/mcp-server",
    "Plan projects and assign tasks",
  ),
  app(
    "hubspot",
    "HubSpot",
    "productivity",
    "https://mcp.hubspot.com",
    "https://developers.hubspot.com/docs/",
    "Look up contacts and sales deals",
  ),
  app(
    "intercom",
    "Intercom",
    "productivity",
    "https://mcp.intercom.com/mcp",
    "https://developers.intercom.com/",
    "Review customer support conversations",
  ),
  app(
    "dropbox",
    "Dropbox",
    "productivity",
    "https://mcp.dropbox.com/mcp",
    "https://help.dropbox.com/",
    "Browse shared folders and files",
  ),
  app(
    "airtable",
    "Airtable",
    "data",
    "https://mcp.airtable.com/mcp",
    "https://support.airtable.com/",
    "Query and edit records in bases",
  ),
  app(
    "todoist",
    "Todoist",
    "productivity",
    "https://ai.todoist.net/mcp",
    "https://www.todoist.com/help",
    "Capture tasks and check deadlines",
  ),
  app(
    "clickup",
    "ClickUp",
    "productivity",
    "https://mcp.clickup.com/mcp",
    "https://help.clickup.com/",
    "Organize tasks, lists and docs",
  ),
  app(
    "monday",
    "monday.com",
    "productivity",
    "https://mcp.monday.com/mcp",
    "https://developer.monday.com/",
    "Update items on project boards",
  ),
  app(
    "fireflies",
    "Fireflies",
    "productivity",
    "https://api.fireflies.ai/mcp",
    "https://docs.fireflies.ai/",
    "Find action items in meeting transcripts",
  ),
  app(
    "calendly",
    "Calendly",
    "productivity",
    "https://mcp.calendly.com",
    "https://developer.calendly.com/",
    "Review scheduled meetings and booking links",
  ),
  app(
    "cal",
    "Cal.com",
    "productivity",
    "https://mcp.cal.com/mcp",
    "https://cal.com/docs",
    "Check availability and manage bookings",
  ),
  app(
    "ramp",
    "Ramp",
    "data",
    "https://mcp.ramp.com/mcp",
    "https://docs.ramp.com/",
    "Review expenses and bills",
  ),
  app(
    "mercury",
    "Mercury",
    "data",
    "https://mcp.mercury.com/mcp",
    "https://docs.mercury.com/",
    "Find transactions and account balances",
  ),
  app(
    "neon",
    "Neon",
    "developer",
    "https://mcp.neon.tech/mcp",
    "https://neon.com/docs/ai/neon-mcp-server",
    "Query Postgres and manage branches",
  ),
  app(
    "netlify",
    "Netlify",
    "developer",
    "https://netlify-mcp.netlify.app/mcp",
    "https://docs.netlify.com/",
    "Manage sites and deployments",
  ),
  app(
    "cloudflare-workers",
    "Cloudflare Workers",
    "developer",
    "https://bindings.mcp.cloudflare.com/mcp",
    "https://developers.cloudflare.com/agents/model-context-protocol/",
    "Configure Workers, KV, R2 and D1",
  ),
  app(
    "cloudflare-observability",
    "Cloudflare Observability",
    "developer",
    "https://observability.mcp.cloudflare.com/mcp",
    "https://developers.cloudflare.com/workers/observability/",
    "Inspect Workers logs and metrics",
  ),
  app(
    "tavily",
    "Tavily",
    "data",
    "https://mcp.tavily.com/mcp",
    "https://docs.tavily.com/",
    "Research topics and extract page content",
  ),
  app(
    "apify",
    "Apify",
    "data",
    "https://mcp.apify.com",
    "https://docs.apify.com/platform/integrations/mcp",
    "Run Actors to collect web data",
  ),
  app(
    "resend",
    "Resend",
    "developer",
    "https://mcp.resend.com/mcp",
    "https://resend.com/docs",
    "Send email and check domain status",
  ),
  app(
    "composio",
    "Composio",
    "developer",
    "https://connect.composio.dev/mcp",
    "https://docs.composio.dev/",
    "Use tools across linked apps",
  ),
  app(
    "canva",
    "Canva",
    "design",
    "https://mcp.canva.com/mcp",
    "https://www.canva.dev/docs/",
    "Create and revise designs",
  ),
  app(
    "miro",
    "Miro",
    "design",
    "https://mcp.miro.com",
    "https://developers.miro.com/",
    "Read and contribute to whiteboards",
  ),
  app(
    "gitlab",
    "GitLab",
    "developer",
    "https://gitlab.com/api/v4/mcp",
    "https://docs.gitlab.com/user/gitlab_duo/model_context_protocol/",
    "Review code, merge requests and issues",
  ),
  app(
    "huggingface",
    "Hugging Face",
    "data",
    "https://huggingface.co/mcp",
    "https://huggingface.co/docs/hub/mcp",
    "Discover models, datasets and Spaces",
    "none",
  ),
  app(
    "microsoft-learn",
    "Microsoft Learn",
    "docs",
    "https://learn.microsoft.com/api/mcp",
    "https://learn.microsoft.com/training/support/mcp",
    "Browse Microsoft technical guidance",
    "none",
  ),
  app(
    "aws-knowledge",
    "AWS Knowledge",
    "docs",
    "https://knowledge-mcp.global.api.aws",
    "https://awslabs.github.io/mcp/servers/aws-knowledge-mcp-server",
    "Find AWS service documentation",
    "none",
  ),
  app(
    "cloudflare-docs",
    "Cloudflare Docs",
    "docs",
    "https://docs.mcp.cloudflare.com/mcp",
    "https://developers.cloudflare.com/",
    "Find Cloudflare guides and API references",
    "none",
  ),
  app(
    "meta-ads",
    "Meta Ads",
    "data",
    "https://mcp.facebook.com/ads",
    "https://developers.facebook.com/docs/marketing-apis/",
    "Review advertising performance and audiences",
  ),
  app(
    "whatsapp-business",
    "WhatsApp Business",
    "productivity",
    "https://mcp.facebook.com/whatsapp_business_tools",
    "https://developers.facebook.com/docs/whatsapp/",
    "Work with business messages and templates",
  ),
  app(
    "meta-developer-tools",
    "Meta Developer Tools",
    "developer",
    "https://mcp.facebook.com/devtools",
    "https://developers.facebook.com/docs/",
    "Configure apps and webhook subscriptions",
  ),
  app(
    "google-search-console",
    "Google Search Console",
    "data",
    "https://searchconsole.googleapis.com/mcp",
    "https://developers.google.com/webmaster-tools/",
    "Check site traffic from Google Search",
  ),
  app(
    "google-analytics",
    "Google Analytics",
    "data",
    "https://analyticsdata.googleapis.com/mcp/v1",
    "https://developers.google.com/analytics/",
    "Explore GA4 events and reports",
  ),
  app(
    "google-bigquery",
    "BigQuery",
    "data",
    "https://bigquery.googleapis.com/mcp",
    "https://cloud.google.com/bigquery/docs",
    "Query tables and explore datasets",
  ),
  app(
    "google-maps",
    "Google Maps",
    "data",
    "https://mapstools.googleapis.com/mcp",
    "https://developers.google.com/maps/",
    "Find places and plan routes",
  ),
  app(
    "mailchimp",
    "Mailchimp",
    "productivity",
    "https://mcp.mailchimp.com/mcp",
    "https://mailchimp.com/developer/",
    "Plan email campaigns and review results",
  ),
  app(
    "square",
    "Square",
    "data",
    "https://mcp.squareup.com/mcp",
    "https://developer.squareup.com/docs",
    "Track payments and customer orders",
  ),
  app(
    "zapier",
    "Zapier",
    "productivity",
    "https://mcp.zapier.com/api/mcp/mcp",
    "https://help.zapier.com/",
    "Automate work across connected apps",
  ),
  app(
    "paypal",
    "PayPal",
    "data",
    "https://mcp.paypal.com/mcp",
    "https://developer.paypal.com/docs/",
    "Review orders and payment activity",
  ),
  app(
    "attio",
    "Attio",
    "productivity",
    "https://mcp.attio.com/mcp",
    "https://docs.attio.com/",
    "Find companies and edit CRM entries",
  ),
  app(
    "close",
    "Close",
    "productivity",
    "https://mcp.close.com/mcp",
    "https://developer.close.com/",
    "Track prospects and sales conversations",
  ),
  app(
    "otter",
    "Otter",
    "productivity",
    "https://mcp.otter.ai/mcp",
    "https://help.otter.ai/",
    "Search recorded conversations",
  ),
  app(
    "basecamp",
    "Basecamp",
    "productivity",
    "https://mcp.basecamp.com/mcp",
    "https://3.basecamp-help.com/",
    "Track projects, messages and tasks",
  ),
  app(
    "webflow",
    "Webflow",
    "design",
    "https://mcp.webflow.com/mcp",
    "https://developers.webflow.com/",
    "Publish site content and manage collections",
  ),
  app(
    "wix",
    "Wix",
    "design",
    "https://mcp.wix.com/mcp",
    "https://dev.wix.com/docs/",
    "Update site pages and online stores",
  ),
  app(
    "jotform",
    "Jotform",
    "productivity",
    "https://mcp.jotform.com",
    "https://www.jotform.com/help/",
    "Build forms and review responses",
  ),
  app(
    "klaviyo",
    "Klaviyo",
    "productivity",
    "https://mcp.klaviyo.com/mcp",
    "https://developers.klaviyo.com/",
    "Explore audiences and email performance",
  ),
  app(
    "amplitude",
    "Amplitude",
    "data",
    "https://mcp.amplitude.com/mcp",
    "https://amplitude.com/docs",
    "Analyze user journeys and retention",
  ),
  app(
    "mixpanel",
    "Mixpanel",
    "data",
    "https://mcp.mixpanel.com/mcp",
    "https://docs.mixpanel.com/",
    "Explore events and conversion funnels",
  ),
  app(
    "prisma",
    "Prisma Postgres",
    "developer",
    "https://mcp.prisma.io/mcp",
    "https://www.prisma.io/docs",
    "Work with hosted Postgres databases",
  ),
  app(
    "buildkite",
    "Buildkite",
    "developer",
    "https://mcp.buildkite.com/mcp",
    "https://buildkite.com/docs",
    "Check build status and investigate failures",
  ),
  app(
    "socket",
    "Socket",
    "developer",
    "https://mcp.socket.dev",
    "https://docs.socket.dev/",
    "Review dependency risk",
  ),
  app(
    "jam",
    "Jam",
    "developer",
    "https://mcp.jam.dev/mcp",
    "https://docs.jam.dev/",
    "Inspect bug recordings and reports",
  ),
  app(
    "dataforseo",
    "DataForSEO",
    "data",
    "https://mcp.dataforseo.com/v3/mcp",
    "https://docs.dataforseo.com/",
    "Compare search results and keyword traffic",
  ),
  app(
    "semrush",
    "Semrush",
    "data",
    "https://mcp.semrush.com/v1/mcp",
    "https://developer.semrush.com/",
    "Explore organic traffic and keyword rankings",
  ),
  app(
    "ahrefs",
    "Ahrefs",
    "data",
    "https://api.ahrefs.com/mcp/mcp",
    "https://docs.ahrefs.com/",
    "Review site health and backlink profiles",
  ),
  app(
    "gong",
    "Gong",
    "productivity",
    "https://mcp.gong.io/mcp",
    "https://help.gong.io/",
    "Find details from sales conversations",
  ),
  app(
    "launchdarkly",
    "LaunchDarkly",
    "developer",
    "https://mcp.launchdarkly.com/mcp",
    "https://launchdarkly.com/docs/",
    "Inspect experiments and flag rollouts",
  ),
  app(
    "honeycomb",
    "Honeycomb",
    "developer",
    "https://mcp.honeycomb.io/mcp",
    "https://docs.honeycomb.io/",
    "Investigate traces and service performance",
  ),
  app(
    "digitalocean",
    "DigitalOcean",
    "developer",
    "https://mcp.digitalocean.com/mcp",
    "https://docs.digitalocean.com/",
    "Manage cloud infrastructure",
  ),
  app(
    "inbox-zero",
    "Inbox Zero",
    "productivity",
    "https://www.getinboxzero.com/mcp",
    "https://docs.getinboxzero.com/",
    "Organize inbox rules and email",
  ),
  app(
    "treg",
    "Treg",
    "data",
    "https://treg.to/mcp/",
    "https://treg.to/",
    "Access paid data sources",
  ),
];

export const MATTER_BOT_MCP_PRESETS: readonly MatterBotMcpPreset[] = [
  ...featured.map((item) => ({ ...item, featured: true })),
  ...more.map((item) => ({ ...item, featured: false })),
];

export function searchMatterBotMcpPresets(query = "", category?: MatterBotMcpCategory) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return MATTER_BOT_MCP_PRESETS.filter((item) => {
    if (category === "featured" ? !item.featured : category && item.category !== category)
      return false;
    const text = [item.id, item.name, item.description, item.category].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function matterBotMcpPreset(server: string) {
  const key = server.trim().toLowerCase();
  return MATTER_BOT_MCP_PRESETS.find((item) => item.id === key || item.name.toLowerCase() === key);
}

/** Google and Slack don't register clients on request, so signing in takes one the user made. */
export const matterBotPresetNeedsClient = (preset: MatterBotMcpPreset) =>
  preset.id === "slack" || new URL(preset.url).hostname.endsWith(".googleapis.com");

export function parseBotPresetServer(server: string) {
  return server.startsWith("MCP/")
    ? MATTER_BOT_MCP_PRESETS.find((item) => server === "MCP/" + item.id)
    : undefined;
}

export const MatterBotPresetInstall = Schema.Struct({
  presetId: TrimmedNonEmptyString,
  callbackUrl: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(8192))),
  token: Schema.optionalKey(
    TrimmedNonEmptyString.check(
      Schema.isPattern(/^[A-Za-z0-9._~+/-]+=*$/),
      Schema.isMaxLength(4096),
    ),
  ),
});
export type MatterBotPresetInstall = typeof MatterBotPresetInstall.Type;

export const MatterBotPresetResult = Schema.Union([
  MatterBotConnectionSaved,
  Schema.Struct({ authorizationUrl: TrimmedNonEmptyString, google: Schema.Boolean }),
  Schema.Struct({ problem: TrimmedNonEmptyString }),
]);
export type MatterBotPresetResult = typeof MatterBotPresetResult.Type;
