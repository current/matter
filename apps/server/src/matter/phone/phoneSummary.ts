import type { PhoneCall, PhoneCallOutcome } from "@t3tools/contracts/matterPhone";

import type { Fetch } from "./laml.ts";

/**
 * A summary and outcome written from the transcript, for calls the other side hung up before the
 * assistant called end_call. Gemini Flash on the call's free Google AI key when there is one,
 * otherwise the server's text-generation provider; the caller falls back to canned text.
 */

const GEMINI_SUMMARY_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash"] as const;
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const OUTCOMES = ["success", "partial", "failed", "voicemail"] as const;

export interface CallSummary {
  readonly summary: string;
  readonly outcome: PhoneCallOutcome;
}

/** Who ended a call before the assistant's own `end_call`. */
export type CallEnding = "user" | "agent" | "limit" | "other" | "unknown";

const ENDINGS: Record<CallEnding, string> = {
  user: "The user hung up the call from their app",
  agent: "The agent that placed the call hung it up",
  limit: "Matter hung up at the call's time limit",
  other: "The other side hung up",
  unknown: "The call was hung up (by the user's request or by the other side, which isn't known)",
};

export function callSummaryPrompt(call: PhoneCall, ending: CallEnding): string {
  const transcript = call.transcript
    .map((line) =>
      line.speaker === "assistant"
        ? `Assistant: ${line.text}`
        : line.speaker === "other"
          ? `${call.recipientName}: ${line.text}`
          : `(${line.text})`,
    )
    .join("\n");
  return [
    `An AI assistant phoned ${call.recipientName} (${call.to}) for the user. ${ENDINGS[ending]} before the assistant ended the call.`,
    `The call's goal: ${call.objective}`,
    "",
    "Transcript (lines in parentheses are events or the assistant's notes):",
    transcript,
    "",
    "Write a JSON object with two fields:",
    '- "summary": one to three plain sentences for the user, calling the caller "the assistant": what happened and anything they need (confirmation numbers, names, prices, dates, next steps). Only facts from the transcript.',
    `- "outcome": judged by the goal alone, not by how the call ended: "success" if what the goal asked for was achieved (even if the call cut off mid-sentence or during a follow-up question), "partial" if only part of it, "failed" if none of it, "voicemail" if the assistant only reached voicemail.`,
    "Reply with the JSON object only.",
  ].join("\n");
}

/** The model's JSON reply, tolerating a code fence or prose around it. */
export function parseCallSummary(text: string): CallSummary | null {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]) as Record<string, unknown>;
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    const outcome = OUTCOMES.find((o) => o === parsed.outcome);
    return summary && outcome ? { summary: summary.slice(0, 1200), outcome } : null;
  } catch {
    return null;
  }
}

export async function geminiCallSummary(
  apiKey: string,
  prompt: string,
  fetchImpl: Fetch = fetch,
): Promise<CallSummary | null> {
  for (const model of GEMINI_SUMMARY_MODELS) {
    const response = await fetchImpl(`${GEMINI_URL}/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseSchema: {
            type: "OBJECT",
            properties: {
              summary: { type: "STRING" },
              outcome: { type: "STRING", enum: OUTCOMES },
            },
            required: ["summary", "outcome"],
          },
        },
      }),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (!response?.ok) continue;
    const body = (await response.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    const text = (body?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    const summary = parseCallSummary(text);
    if (summary) return summary;
  }
  return null;
}
