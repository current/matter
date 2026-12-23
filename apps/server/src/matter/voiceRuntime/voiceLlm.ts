// oxlint-disable effecttsgo/global-fetch, effecttsgo/global-timers -- Real-time streaming client at the adapter boundary; the session drives it from callbacks, not fibers.

/** A fast model on a pinned host. Measured in the Phase 1 bench (warm first phrase P50/P95). */
export interface VoiceLlmRoute {
  readonly id: string;
  /** OpenRouter model slug. */
  readonly model: string;
  /** OpenRouter provider tags to pin, fallbacks off. */
  readonly openRouterOrder: ReadonlyArray<string>;
  /** The same model on a direct host, used when that host's key is configured. */
  readonly direct?: { readonly host: "together" | "groq"; readonly model: string };
}

/** The one place Voice Mode's model IDs live; checked against OpenRouter at startup. */
export const VOICE_LLM_ROUTES: ReadonlyArray<VoiceLlmRoute> = [
  {
    id: "deepseek-together",
    model: "deepseek/deepseek-v4.1-flash",
    openRouterOrder: ["together/us"],
    direct: { host: "together", model: "deepseek-ai/DeepSeek-V4.1-Flash" },
  },
  {
    id: "gpt-oss-groq",
    model: "openai/gpt-oss-120b",
    openRouterOrder: ["groq"],
    direct: { host: "groq", model: "openai/gpt-oss-120b" },
  },
];

/** A primary with no first token by then starts the fallback alongside it. */
const VOICE_LLM_HEDGE_MS = 700;

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
const DIRECT_BASE = {
  together: "https://api.together.xyz/v1",
  groq: "https://api.groq.com/openai/v1",
};

export interface VoiceLlmKeys {
  readonly openrouter: string | null;
  readonly together: string | null;
  readonly groq: string | null;
}

export interface VoiceLlmMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface VoiceLlmTool {
  readonly type: "function";
  readonly function: {
    readonly name: string;
    readonly description: string;
    readonly parameters: object;
  };
}

export interface VoiceLlmHooks {
  onText(text: string): void;
  onToolName(name: string): void;
  onToolCall(name: string, args: Record<string, unknown>): void;
  onEnd(result: { readonly costUsd: number | null; readonly error: string | null }): void;
}

export interface VoiceLlmStream {
  readonly routeId: string;
  readonly model: string;
  readonly startedAt: number;
  firstTokenAt: number | null;
  abort(): void;
}

interface Endpoint {
  readonly url: string;
  readonly key: string;
  readonly model: string;
  readonly extra: Record<string, unknown>;
}

function endpointFor(
  route: VoiceLlmRoute,
  keys: VoiceLlmKeys,
  available: ReadonlySet<string>,
): Endpoint | null {
  if (route.direct) {
    const key = keys[route.direct.host];
    if (key && available.has(`${route.id}:direct`))
      return {
        url: `${DIRECT_BASE[route.direct.host]}/chat/completions`,
        key,
        model: route.direct.model,
        extra: {},
      };
  }
  if (!keys.openrouter || !available.has(route.id)) return null;
  return {
    url: `${OPENROUTER_BASE}/chat/completions`,
    key: keys.openrouter,
    model: route.model,
    extra: {
      provider: { order: route.openRouterOrder, allow_fallbacks: false },
      reasoning: { enabled: false },
      usage: { include: true },
    },
  };
}

/** Streams one completion; tool calls arrive whole once their JSON arguments parse. */
function streamOnce(
  route: VoiceLlmRoute,
  endpoint: Endpoint,
  body: { messages: ReadonlyArray<VoiceLlmMessage>; tools: ReadonlyArray<VoiceLlmTool> },
  hooks: VoiceLlmHooks,
): VoiceLlmStream {
  const controller = new AbortController();
  const stream: VoiceLlmStream = {
    routeId: route.id,
    model: endpoint.model,
    startedAt: nowMs(),
    firstTokenAt: null,
    abort: () => controller.abort(),
  };
  void (async () => {
    let costUsd: number | null = null;
    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        signal: controller.signal,
        headers: { authorization: `Bearer ${endpoint.key}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: endpoint.model,
          stream: true,
          max_tokens: 200,
          temperature: 0.55,
          messages: body.messages,
          ...(body.tools.length > 0 ? { tools: body.tools } : {}),
          ...endpoint.extra,
        }),
      });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const tools = new Map<number, { name: string; args: string; done: boolean }>();
      const finishTools = () => {
        for (const tool of tools.values()) {
          if (tool.done || !tool.name) continue;
          try {
            const args =
              tool.args.trim() === "" ? {} : (JSON.parse(tool.args) as Record<string, unknown>);
            tool.done = true;
            hooks.onToolCall(tool.name, args);
          } catch {}
        }
      };
      let complete = false;
      read: for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim() === "data: [DONE]") {
            complete = true;
            finishTools();
            void reader.cancel().catch(() => undefined);
            break read;
          }
          if (!line.startsWith("data: ")) continue;
          let chunk: {
            usage?: { cost?: number };
            choices?: Array<{
              delta?: {
                content?: string;
                tool_calls?: Array<{
                  index?: number;
                  function?: { name?: string; arguments?: string };
                }>;
              };
              finish_reason?: string | null;
            }>;
          };
          try {
            chunk = JSON.parse(line.slice(6));
          } catch {
            continue;
          }
          if (typeof chunk.usage?.cost === "number") costUsd = chunk.usage.cost;
          const choice = chunk.choices?.[0];
          const delta = choice?.delta;
          if (delta?.content) {
            stream.firstTokenAt ??= nowMs();
            hooks.onText(delta.content);
          }
          for (const call of delta?.tool_calls ?? []) {
            stream.firstTokenAt ??= nowMs();
            const index = call.index ?? 0;
            const tool = tools.get(index) ?? { name: "", args: "", done: false };
            tools.set(index, tool);
            if (call.function?.name) {
              tool.name = call.function.name;
              hooks.onToolName(tool.name);
            }
            if (call.function?.arguments) tool.args += call.function.arguments;
          }
          if (choice?.finish_reason === "tool_calls" || choice?.finish_reason === "stop") {
            complete = true;
            finishTools();
          }
        }
      }
      hooks.onEnd({ costUsd, error: complete ? null : "Voice reply ended early" });
    } catch (error) {
      hooks.onEnd({ costUsd, error: controller.signal.aborted ? "aborted" : String(error) });
    }
  })();
  return stream;
}

/**
 * Streams a reply from the first available route, starting the next route as a hedge when the
 * first token is late or the request fails. Only one stream ever reaches `hooks`.
 */
export function streamVoiceReply(input: {
  readonly keys: VoiceLlmKeys;
  readonly available: ReadonlySet<string>;
  readonly messages: ReadonlyArray<VoiceLlmMessage>;
  readonly tools: ReadonlyArray<VoiceLlmTool>;
  readonly hooks: VoiceLlmHooks;
  readonly routes?: ReadonlyArray<VoiceLlmRoute>;
}): { readonly current: () => VoiceLlmStream | null; readonly abort: () => void } {
  const candidates = (input.routes ?? VOICE_LLM_ROUTES)
    .map((route) => ({ route, endpoint: endpointFor(route, input.keys, input.available) }))
    .filter(
      (entry): entry is { route: VoiceLlmRoute; endpoint: Endpoint } => entry.endpoint !== null,
    );
  if (candidates.length === 1) candidates.push(candidates[0]!);
  candidates.splice(2);
  const streams: VoiceLlmStream[] = [];
  let winner: VoiceLlmStream | null = null;
  let finished = false;
  let failures = 0;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
  const finish = (result: { costUsd: number | null; error: string | null }) => {
    if (finished) return;
    clearTimeout(deadline);
    finished = true;
    if (hedgeTimer) clearTimeout(hedgeTimer);
    input.hooks.onEnd(result);
  };

  const timeout = () => {
    finish({ costUsd: null, error: "Voice model timed out" });
    for (const stream of streams) stream.abort();
  };
  let deadline = setTimeout(timeout, 4000);
  const start = (index: number) => {
    const candidate = candidates[index];
    if (finished || winner !== null || streams.length > index) return;
    if (!candidate) {
      if (failures === streams.length)
        finish({ costUsd: null, error: "no voice model is available" });
      return;
    }
    const claim = (stream: VoiceLlmStream) => {
      if (finished) return false;
      if (winner === null) {
        winner = stream;
        if (hedgeTimer) clearTimeout(hedgeTimer);
        for (const other of streams) if (other !== stream) other.abort();
      }
      if (winner !== stream) return false;
      clearTimeout(deadline);
      deadline = setTimeout(timeout, 5000);
      return true;
    };
    const stream: VoiceLlmStream = streamOnce(candidate.route, candidate.endpoint, input, {
      onText: (text) => {
        if (claim(stream)) input.hooks.onText(text);
      },
      onToolName: (name) => {
        if (claim(stream)) input.hooks.onToolName(name);
      },
      onToolCall: (name, args) => {
        if (claim(stream)) input.hooks.onToolCall(name, args);
      },
      onEnd: (result) => {
        if (winner === stream) return finish(result);
        if (winner !== null || finished) return;
        // A stream that ended without a single token is a failure, whatever it reported.
        failures++;
        start(index + 1);
        if (failures === streams.length && streams.length === candidates.length)
          finish({ costUsd: result.costUsd, error: result.error ?? "empty reply" });
      },
    });
    streams.push(stream);
    if (index + 1 < candidates.length) {
      hedgeTimer = setTimeout(() => start(index + 1), VOICE_LLM_HEDGE_MS);
    }
  };
  start(0);
  return {
    current: () => winner ?? streams[0] ?? null,
    abort: () => {
      clearTimeout(deadline);
      finished = true;
      if (hedgeTimer) clearTimeout(hedgeTimer);
      for (const stream of streams) stream.abort();
    },
  };
}

/**
 * Which routes can serve right now: OpenRouter routes whose pinned host lists the model, and
 * direct routes whose host lists the model for the configured key. Free reads, no tokens spent.
 */
export async function checkVoiceLlmRoutes(
  keys: VoiceLlmKeys,
  routes: ReadonlyArray<VoiceLlmRoute> = VOICE_LLM_ROUTES,
): Promise<{ readonly available: ReadonlySet<string>; readonly problems: ReadonlyArray<string> }> {
  const available = new Set<string>();
  const problems: string[] = [];
  await Promise.all(
    routes.map(async (route) => {
      try {
        const response = await fetch(`${OPENROUTER_BASE}/models/${route.model}/endpoints`, {
          signal: AbortSignal.timeout(5000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as {
          data?: { endpoints?: Array<{ tag?: string; provider_name?: string }> };
        };
        const tags = new Set(
          (body.data?.endpoints ?? []).flatMap((e) => [
            e.tag ?? "",
            (e.provider_name ?? "").toLowerCase(),
          ]),
        );
        if (route.openRouterOrder.some((tag) => tags.has(tag) || tags.has(tag.split("/")[0]!)))
          available.add(route.id);
        else
          problems.push(
            `${route.model} is not served by ${route.openRouterOrder.join(", ")} on OpenRouter`,
          );
      } catch (error) {
        problems.push(`${route.model}: OpenRouter check failed (${String(error)})`);
      }
      const direct = route.direct;
      const key = direct ? keys[direct.host] : null;
      if (direct && key) {
        try {
          const response = await fetch(`${DIRECT_BASE[direct.host]}/models`, {
            headers: { authorization: `Bearer ${key}` },
            signal: AbortSignal.timeout(5000),
          });
          const body = (await response.json()) as
            | { data?: Array<{ id?: string }> }
            | Array<{ id?: string }>;
          const ids = new Set((Array.isArray(body) ? body : (body.data ?? [])).map((m) => m.id));
          if (ids.has(direct.model)) available.add(`${route.id}:direct`);
          else problems.push(`${direct.model} is not listed by ${direct.host}`);
        } catch (error) {
          problems.push(`${direct.host}: model check failed (${String(error)})`);
        }
      }
    }),
  );
  return { available, problems };
}

function nowMs(): number {
  return performance.timeOrigin + performance.now();
}
