import {
  autoFixSpec,
  defineCatalog,
  defineSchema,
  evaluateVisibility,
  getByPath,
  resolveBindings,
  resolveElementProps,
  setByPath,
  validateSpec,
  type Spec,
  type StateModel,
  type UIElement,
} from "@json-render/core";
import { z } from "zod";

const MATTER_JSON_RENDER_BADGE_VARIANTS = [
  "default",
  "secondary",
  "outline",
  "info",
  "success",
  "warning",
  "error",
  "destructive",
] as const;

export type MatterJsonRenderBadgeVariant = (typeof MATTER_JSON_RENDER_BADGE_VARIANTS)[number];

const badgeVariantSchema = z.enum(MATTER_JSON_RENDER_BADGE_VARIANTS);
const gapSchema = z.enum(["xs", "sm", "md", "lg"]);
const scalarSchema = z.union([z.string(), z.number()]);
const cellValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]).optional();

const chartPointSchema = z.record(z.string(), z.union([z.string(), z.number()]));
const chartSeriesSchema = z.object({
  key: z.string().min(1),
  label: z.string().optional(),
  color: z.string().optional(),
});

const optionSchema = z.object({
  value: z.string(),
  label: z.string(),
});

const listItemSchema = z.union([
  z.string(),
  z.object({
    title: z.string(),
    description: z.string().optional(),
    badge: z.string().optional(),
    badgeVariant: badgeVariantSchema.optional(),
    checked: z.boolean().optional(),
  }),
]);

const matterJsonRenderSchema = defineSchema(
  (s) => ({
    spec: s.object({
      root: s.string(),
      elements: s.record(
        s.object({
          type: s.ref("catalog.components"),
          props: s.propsOf("catalog.components"),
          children: s.array(s.string()),
          slots: { ...s.record(s.array(s.string())), ...s.optional() },
          on: { ...s.eventsOf("catalog.components"), ...s.optional() },
          visible: { ...s.any(), ...s.optional() },
          repeat: { ...s.any(), ...s.optional() },
          watch: { ...s.any(), ...s.optional() },
        }),
      ),
      state: { ...s.record(s.any()), ...s.optional() },
    }),
    catalog: s.object({
      components: s.map({
        props: s.zod(),
        slots: s.array(s.string()),
        events: s.array(s.string()),
        description: s.string(),
      }),
      actions: s.map({
        params: s.zod(),
        description: s.string(),
      }),
    }),
  }),
  {
    builtInActions: [
      {
        name: "setState",
        description: "Set a state path to a new value. Params: { statePath: string, value: any }",
      },
      {
        name: "pushState",
        description: "Append a value to a state array. Params: { statePath: string, value: any }",
      },
      {
        name: "removeState",
        description:
          "Remove an item from a state array by index. Params: { statePath: string, index: number }",
      },
    ],
  },
);

export const matterJsonRenderCatalog = defineCatalog(matterJsonRenderSchema, {
  components: {
    Page: {
      props: z.object({
        title: z.string().optional(),
        subtitle: z.string().optional(),
        badge: z.string().optional(),
        badgeVariant: badgeVariantSchema.optional(),
      }),
      slots: ["default"],
      events: [],
      description: "Top-level document container with optional header title, subtitle, and badge.",
    },
    Section: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
      }),
      slots: ["default"],
      events: [],
      description: "Grouped section with optional title and description.",
    },
    Stack: {
      props: z.object({
        direction: z.enum(["vertical", "horizontal"]).optional(),
        gap: gapSchema.optional(),
        align: z.enum(["start", "center", "end", "stretch"]).optional(),
        justify: z.enum(["start", "center", "end", "between"]).optional(),
        wrap: z.boolean().optional(),
      }),
      slots: ["default"],
      events: [],
      description: "Flex stack container for vertical or horizontal layout.",
    },
    Grid: {
      props: z.object({
        columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
        gap: gapSchema.optional(),
      }),
      slots: ["default"],
      events: [],
      description: "Responsive multi-column grid (1-4 columns).",
    },
    Tabs: {
      props: z.object({
        value: z.string().optional(),
        defaultValue: z.string().optional(),
        tabs: z
          .array(
            z.object({
              value: z.string(),
              label: z.string(),
              badge: z.string().optional(),
            }),
          )
          .min(1),
      }),
      slots: ["default"],
      events: ["change"],
      description: "Tabbed view controller. Bind value with {$bindState:'/tab'} or use TabPanel.",
    },
    TabPanel: {
      props: z.object({
        value: z.string(),
      }),
      slots: ["default"],
      events: [],
      description: "Content pane shown when its parent Tabs value matches.",
    },
    Divider: {
      props: z.object({
        label: z.string().optional(),
      }),
      slots: [],
      events: [],
      description: "Horizontal separator with optional centered label.",
    },
    Metric: {
      props: z.object({
        label: z.string(),
        value: scalarSchema,
        delta: z.string().optional(),
        trend: z.enum(["up", "down", "flat"]).optional(),
        helper: z.string().optional(),
      }),
      slots: [],
      events: [],
      description: "KPI metric card displaying a label, value, optional delta, trend, and helper.",
    },
    Card: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
        badge: z.string().optional(),
        badgeVariant: badgeVariantSchema.optional(),
        padding: z.enum(["sm", "md", "lg"]).optional(),
      }),
      slots: ["default"],
      events: [],
      description: "Bordered surface card with optional title, description, and badge.",
    },
    Table: {
      props: z.object({
        caption: z.string().optional(),
        columns: z
          .array(
            z.object({
              key: z.string().min(1),
              label: z.string(),
              align: z.enum(["left", "center", "right"]).optional(),
              format: z.enum(["text", "number", "badge"]).optional(),
              sortable: z.boolean().optional(),
            }),
          )
          .min(1),
        rows: z.array(z.record(z.string(), cellValueSchema)),
        filterQuery: z.string().optional(),
        filterColumns: z.array(z.string()).optional(),
        emptyText: z.string().optional(),
        defaultSortKey: z.string().optional(),
        defaultSortDir: z.enum(["asc", "desc"]).optional(),
        compact: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Sortable, filterable data table with tabular numbers and badge cells.",
    },
    KeyValue: {
      props: z.object({
        items: z.array(
          z.object({
            label: z.string(),
            value: scalarSchema,
            hint: z.string().optional(),
            badge: z.string().optional(),
            badgeVariant: badgeVariantSchema.optional(),
          }),
        ),
        columns: z.union([z.literal(1), z.literal(2)]).optional(),
      }),
      slots: [],
      events: [],
      description: "Structured label/value summary list.",
    },
    Badge: {
      props: z.object({
        label: z.string(),
        variant: badgeVariantSchema.optional(),
      }),
      slots: [],
      events: [],
      description: "Compact semantic status badge.",
    },
    Progress: {
      props: z.object({
        label: z.string().optional(),
        value: z.number(),
        max: z.number().positive().optional(),
        showValue: z.boolean().optional(),
        variant: z.enum(["default", "success", "warning", "error"]).optional(),
      }),
      slots: [],
      events: [],
      description: "Horizontal progress meter with optional label and percentage.",
    },
    Callout: {
      props: z.object({
        title: z.string().optional(),
        body: z.string(),
        variant: z.enum(["info", "success", "warning", "destructive"]).optional(),
      }),
      slots: [],
      events: [],
      description: "Highlighted notice banner (info, success, warning, destructive).",
    },
    BarChart: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
        data: z.array(chartPointSchema),
        xKey: z.string().min(1),
        series: z.array(chartSeriesSchema).min(1),
        height: z.number().min(120).max(600).optional(),
        stacked: z.boolean().optional(),
        showLegend: z.boolean().optional(),
        showGrid: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Responsive bar chart using Matter chart tokens.",
    },
    LineChart: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
        data: z.array(chartPointSchema),
        xKey: z.string().min(1),
        series: z.array(chartSeriesSchema).min(1),
        height: z.number().min(120).max(600).optional(),
        showLegend: z.boolean().optional(),
        showGrid: z.boolean().optional(),
        smooth: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Responsive line chart for trends over time.",
    },
    AreaChart: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
        data: z.array(chartPointSchema),
        xKey: z.string().min(1),
        series: z.array(chartSeriesSchema).min(1),
        height: z.number().min(120).max(600).optional(),
        stacked: z.boolean().optional(),
        showLegend: z.boolean().optional(),
        showGrid: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Responsive area chart for cumulative or volume trends.",
    },
    PieChart: {
      props: z.object({
        title: z.string().optional(),
        description: z.string().optional(),
        data: z.array(
          z.object({
            name: z.string(),
            value: z.number(),
            color: z.string().optional(),
          }),
        ),
        height: z.number().min(120).max(600).optional(),
        donut: z.boolean().optional(),
        showLegend: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Responsive pie or donut chart for composition shares.",
    },
    Select: {
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        placeholder: z.string().optional(),
        options: z.array(optionSchema).min(1),
      }),
      slots: [],
      events: ["change"],
      description: "Dropdown selector bound to state via {$bindState:'/path'}.",
    },
    SegmentedControl: {
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        options: z.array(optionSchema).min(1),
      }),
      slots: [],
      events: ["change"],
      description: "Inline segmented control bound to state via {$bindState:'/path'}.",
    },
    SearchInput: {
      props: z.object({
        label: z.string().optional(),
        value: z.string().optional(),
        placeholder: z.string().optional(),
      }),
      slots: [],
      events: ["change"],
      description: "Search input field bound to state via {$bindState:'/search'}.",
    },
    Toggle: {
      props: z.object({
        label: z.string(),
        description: z.string().optional(),
        checked: z.boolean().optional(),
      }),
      slots: [],
      events: ["change"],
      description: "Boolean switch bound to state via {$bindState:'/flag'}.",
    },
    Slider: {
      props: z.object({
        label: z.string().optional(),
        value: z.number().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().positive().optional(),
        unit: z.string().optional(),
      }),
      slots: [],
      events: ["change"],
      description: "Range slider bound to numeric state via {$bindState:'/amount'}.",
    },
    Button: {
      props: z.object({
        label: z.string(),
        variant: z.enum(["default", "secondary", "outline", "ghost", "destructive"]).optional(),
        size: z.enum(["sm", "default"]).optional(),
        disabled: z.boolean().optional(),
      }),
      slots: [],
      events: ["press"],
      description: "Action button triggering safe local state updates via on.press.",
    },
    Heading: {
      props: z.object({
        text: z.string(),
        level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
      }),
      slots: [],
      events: [],
      description: "Section or content heading (levels 1-4).",
    },
    Text: {
      props: z.object({
        text: z.string(),
        variant: z.enum(["body", "muted", "lead", "mono"]).optional(),
      }),
      slots: [],
      events: [],
      description: "Paragraph or inline text (body, muted, lead, mono).",
    },
    Link: {
      props: z.object({
        label: z.string(),
        href: z.string(),
        description: z.string().optional(),
      }),
      slots: [],
      events: [],
      description: "Safe external link (https:// or http:// only).",
    },
    List: {
      props: z.object({
        items: z.array(listItemSchema),
        ordered: z.boolean().optional(),
      }),
      slots: [],
      events: [],
      description: "Bulleted, numbered, or checklist list of structured items.",
    },
    TimelineItem: {
      props: z.object({
        time: z.string().optional(),
        title: z.string(),
        description: z.string().optional(),
        badge: z.string().optional(),
        badgeVariant: badgeVariantSchema.optional(),
        status: z.enum(["done", "active", "upcoming"]).optional(),
      }),
      slots: [],
      events: [],
      description: "Chronological schedule or itinerary row.",
    },
  },
  actions: {
    toggleState: {
      params: z.object({
        statePath: z.string().min(1),
      }),
      description: "Toggle a boolean value at statePath.",
    },
    resetState: {
      params: z.object({
        statePath: z.string().optional(),
      }),
      description: "Reset statePath (or all state when omitted) to its initial value.",
    },
  },
});

export type MatterJsonRenderCatalog = typeof matterJsonRenderCatalog;
export type MatterJsonRenderComponentName = keyof typeof matterJsonRenderCatalog.data.components;

export const MATTER_JSON_RENDER_COMPONENT_NAMES = Object.keys(
  matterJsonRenderCatalog.data.components,
) as readonly MatterJsonRenderComponentName[];

const COMPONENT_NAME_SET = new Set<string>(MATTER_JSON_RENDER_COMPONENT_NAMES);

const MATTER_JSON_RENDER_ALLOWED_ACTIONS = new Set<string>([
  "setState",
  "pushState",
  "removeState",
  "toggleState",
  "resetState",
]);

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const MAX_ELEMENTS = 500;
const MAX_DEPTH = 40;
const MAX_URL_LENGTH = 2048;

export function isSafeJsonRenderUrl(raw: string): boolean {
  if (!raw || raw.length > MAX_URL_LENGTH) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDynamicExpression(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  return (
    "$state" in value ||
    "$bindState" in value ||
    "$item" in value ||
    "$bindItem" in value ||
    "$index" in value ||
    "$template" in value ||
    "$cond" in value ||
    "$computed" in value
  );
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 48) return true;
  if (Array.isArray(value)) {
    return value.some((entry) => hasForbiddenKeys(entry, depth + 1));
  }
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

function validateSafeActions(elementKey: string, on: unknown): string | null {
  if (on === undefined) return null;
  if (!isPlainObject(on)) {
    return `Element "${elementKey}" has an invalid "on" field (expected object).`;
  }
  for (const [eventName, binding] of Object.entries(on)) {
    const list = Array.isArray(binding) ? binding : [binding];
    for (const item of list) {
      if (!isPlainObject(item) || typeof item.action !== "string") {
        return `Element "${elementKey}" event "${eventName}" must specify an action object with string "action".`;
      }
      if (!MATTER_JSON_RENDER_ALLOWED_ACTIONS.has(item.action)) {
        return `Element "${elementKey}" uses unsupported action "${item.action}". Allowed actions: ${Array.from(MATTER_JSON_RENDER_ALLOWED_ACTIONS).join(", ")}.`;
      }
    }
  }
  return null;
}

export type MatterUiSpecValidationResult =
  | { readonly ok: true; readonly spec: Spec }
  | { readonly ok: false; readonly error: string };

export function parseAndValidateMatterUiSpec(content: string): MatterUiSpecValidationResult {
  const trimmed = content.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: "UI artifact content must be a JSON object with { root, elements, state? }.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : "Invalid JSON";
    return { ok: false, error: `UI artifact content is not valid JSON: ${detail}` };
  }
  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: "UI artifact content must be a JSON object with { root, elements, state? }.",
    };
  }
  if (hasForbiddenKeys(parsed)) {
    return { ok: false, error: "UI artifact JSON contains disallowed object keys." };
  }
  if (typeof parsed.root !== "string" || !parsed.root.trim()) {
    return { ok: false, error: 'UI artifact spec requires a non-empty string "root" key.' };
  }
  if (!isPlainObject(parsed.elements)) {
    return { ok: false, error: 'UI artifact spec requires an "elements" object map.' };
  }
  if (parsed.state !== undefined && !isPlainObject(parsed.state)) {
    return { ok: false, error: 'UI artifact spec "state" must be a plain object when provided.' };
  }

  const elementEntries = Object.entries(parsed.elements);
  if (elementEntries.length === 0) {
    return { ok: false, error: 'UI artifact spec "elements" cannot be empty.' };
  }
  if (elementEntries.length > MAX_ELEMENTS) {
    return {
      ok: false,
      error: `UI artifact spec exceeds maximum of ${MAX_ELEMENTS} elements.`,
    };
  }

  const normalizedElements: Record<string, UIElement> = {};
  for (const [key, rawElement] of elementEntries) {
    if (!isPlainObject(rawElement)) {
      return { ok: false, error: `Element "${key}" must be an object.` };
    }
    if (typeof rawElement.type !== "string" || !rawElement.type.trim()) {
      return { ok: false, error: `Element "${key}" is missing a string "type".` };
    }
    if (!COMPONENT_NAME_SET.has(rawElement.type)) {
      return {
        ok: false,
        error: `Element "${key}" uses unknown component "${rawElement.type}". Allowed components: ${MATTER_JSON_RENDER_COMPONENT_NAMES.join(", ")}.`,
      };
    }
    const rawProps = rawElement.props === undefined ? {} : rawElement.props;
    if (!isPlainObject(rawProps)) {
      return { ok: false, error: `Element "${key}" has invalid "props" (expected object).` };
    }
    const rawChildren = rawElement.children === undefined ? [] : rawElement.children;
    if (
      !Array.isArray(rawChildren) ||
      !rawChildren.every((child): child is string => typeof child === "string")
    ) {
      return {
        ok: false,
        error: `Element "${key}" has invalid "children" (expected array of element key strings).`,
      };
    }
    normalizedElements[key] = {
      ...rawElement,
      type: rawElement.type,
      props: { ...rawProps },
      children: [...rawChildren],
    } as UIElement;
  }

  const initialSpec: Spec = {
    root: parsed.root,
    elements: normalizedElements,
    ...(parsed.state ? { state: parsed.state as StateModel } : {}),
  };

  // Losslessly relocate misplaced element fields (visible/on/repeat inside props).
  const fixed = autoFixSpec(initialSpec, { lossy: false }).spec;
  const structural = validateSpec(fixed);
  const firstStructuralError = structural.issues.find((issue) => issue.severity === "error");
  if (firstStructuralError) {
    return { ok: false, error: `Invalid UI spec structure: ${firstStructuralError.message}` };
  }

  // Verify reachability, cycles, depth, and collect repeat-scoped elements.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const repeatScoped = new Set<string>();
  function walk(key: string, depth: number, inRepeat: boolean): string | null {
    if (depth > MAX_DEPTH) {
      return `UI spec exceeds maximum nesting depth of ${MAX_DEPTH} at "${key}".`;
    }
    if (visiting.has(key)) {
      return `UI spec contains a cycle involving element "${key}".`;
    }
    const element = fixed.elements[key];
    if (!element) {
      return `Referenced child element "${key}" does not exist in "elements".`;
    }
    const nextInRepeat = inRepeat || Boolean(element.repeat);
    if (nextInRepeat) repeatScoped.add(key);
    visiting.add(key);
    visited.add(key);
    for (const childKey of element.children ?? []) {
      const childErr = walk(childKey, depth + 1, nextInRepeat);
      if (childErr) return childErr;
    }
    visiting.delete(key);
    return null;
  }
  const treeError = walk(fixed.root, 0, false);
  if (treeError) return { ok: false, error: treeError };

  const stateModel: StateModel = fixed.state ?? {};

  for (const [key, element] of Object.entries(fixed.elements)) {
    const actionError = validateSafeActions(key, element.on);
    if (actionError) return { ok: false, error: actionError };

    const componentDef =
      matterJsonRenderCatalog.data.components[element.type as MatterJsonRenderComponentName];
    if (!componentDef) {
      return { ok: false, error: `Unknown component "${element.type}" at "${key}".` };
    }

    const inRepeat = repeatScoped.has(key);
    const resolvedProps = resolveElementProps(element.props ?? {}, { stateModel });
    const rawProps = element.props ?? {};

    // Build a props object for Zod validation: keep resolved values, omitting unresolved dynamic refs
    // inside repeat scopes (where $item/$index only exist at runtime).
    const propsForValidation: Record<string, unknown> = {};
    let hasUnresolvedRequiredDynamic = false;
    for (const [propName, rawValue] of Object.entries(rawProps)) {
      const resolvedValue = resolvedProps[propName];
      if (isDynamicExpression(rawValue) && resolvedValue === undefined) {
        if (inRepeat || "$state" in (rawValue as Record<string, unknown>)) {
          hasUnresolvedRequiredDynamic = true;
          continue;
        }
      }
      propsForValidation[propName] = resolvedValue;
    }

    if (!hasUnresolvedRequiredDynamic) {
      const checked = componentDef.props.safeParse(propsForValidation);
      if (!checked.success) {
        const issue = checked.error.issues[0];
        const path = issue?.path.length ? `${issue.path.join(".")}: ` : "";
        return {
          ok: false,
          error: `Invalid props on ${element.type} "${key}": ${path}${issue?.message ?? "schema validation failed"}`,
        };
      }
    }

    if (element.type === "Link") {
      const rawHref = rawProps.href;
      const resolvedHref = resolvedProps.href;
      if (typeof resolvedHref === "string") {
        if (!isSafeJsonRenderUrl(resolvedHref)) {
          return {
            ok: false,
            error: `Link "${key}" has an unsafe href "${resolvedHref}". Only https:// and http:// URLs are allowed.`,
          };
        }
      } else if (typeof rawHref === "string" && !isSafeJsonRenderUrl(rawHref)) {
        return {
          ok: false,
          error: `Link "${key}" has an unsafe href "${rawHref}". Only https:// and http:// URLs are allowed.`,
        };
      }
    }
  }

  return { ok: true, spec: fixed };
}

export function extractMatterUiExcerpt(content: string, title = "", maxChars = 160): string {
  const result = parseAndValidateMatterUiSpec(content);
  if (!result.ok) return "";
  const { spec } = result;
  const stateModel = spec.state ?? {};
  const normalizedTitle = title.trim().toLowerCase();
  const snippets: string[] = [];

  function collect(key: string, depth: number) {
    if (depth > 16 || snippets.length >= 6) return;
    const el = spec.elements[key];
    if (!el) return;
    const props = resolveElementProps(el.props ?? {}, { stateModel });
    const candidates: unknown[] = [];
    if (el.type === "Page") candidates.push(props.subtitle, props.title);
    else if (el.type === "Section" || el.type === "Card")
      candidates.push(props.title, props.description);
    else if (el.type === "Heading" || el.type === "Text") candidates.push(props.text);
    else if (el.type === "Metric")
      candidates.push(
        typeof props.label === "string" && props.value !== undefined
          ? `${props.label}: ${String(props.value)}`
          : props.label,
      );
    else if (el.type === "Callout") candidates.push(props.title, props.body);
    else if (
      el.type === "BarChart" ||
      el.type === "LineChart" ||
      el.type === "AreaChart" ||
      el.type === "PieChart"
    ) {
      candidates.push(props.title);
    }

    for (const candidate of candidates) {
      if (typeof candidate !== "string") continue;
      const text = candidate.replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (text.toLowerCase() === normalizedTitle) continue;
      if (!snippets.includes(text)) snippets.push(text);
    }
    for (const childKey of el.children ?? []) {
      collect(childKey, depth + 1);
    }
  }

  collect(spec.root, 0);
  const joined = snippets.join(" · ");
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

export {
  evaluateVisibility,
  getByPath,
  resolveBindings,
  resolveElementProps,
  setByPath,
  type Spec,
  type StateModel,
  type UIElement,
};
