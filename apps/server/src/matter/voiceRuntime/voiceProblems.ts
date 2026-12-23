/** Where to put a new key, as the desktop and the phone both name it. */
const FIX_KEY = "Add a new one in Settings → Voice.";

const voiceKeyRefused = (provider: string) => `${provider} didn't accept its key. ${FIX_KEY}`;
const voiceOutOfCredit = (provider: string) =>
  `${provider} has no credit left. Top it up, then try again.`;
const voiceUnreachable = (provider: string) =>
  `Can't reach ${provider}. Check this computer's connection and try again.`;

/**
 * Why Deepgram's socket failed. A refused key and a dead network look the same there (the upgrade
 * just fails), so its free token check tells them apart.
 */
export async function deepgramProblem(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  try {
    const { status } = await fetchImpl("https://api.deepgram.com/v1/auth/token", {
      headers: { authorization: `Token ${apiKey}` },
      signal: AbortSignal.timeout(3_000),
    });
    if (status === 401 || status === 403) return voiceKeyRefused("Deepgram");
    if (status === 402) return voiceOutOfCredit("Deepgram");
    return "Deepgram stopped answering. Try again.";
  } catch {
    return voiceUnreachable("Deepgram");
  }
}

/** ElevenLabs names the reason in the socket's last message or its close reason. */
export function elevenLabsProblem(detail: string): string | null {
  if (/quota|credit|payment/i.test(detail)) return voiceOutOfCredit("ElevenLabs");
  if (/api.?key|unauthori[sz]ed|permission/i.test(detail)) return voiceKeyRefused("ElevenLabs");
  if (/voice.*(?:not found|does not exist)|voice_not_found/i.test(detail))
    return "ElevenLabs doesn't have this voice any more. Pick another in Settings → Voice.";
  return null;
}

/** What to say when no model answered, from the last route's failure. */
export function voiceModelProblem(error: string): string {
  if (/HTTP 40[13]/.test(error))
    return "The voice model's key was refused. Add a new one in Settings, under Voice.";
  if (/HTTP 402/.test(error)) return "OpenRouter has no credit left. Top it up, then ask me again.";
  if (/HTTP 429/.test(error)) return "The voice model is busy. Ask me again in a moment.";
  return "Sorry, I couldn't reach the model.";
}
