import type { PhoneSettingsPatch, PhoneSettingsResponse } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from "react";

import { SecretInput } from "../components/settings/SecretInput";
import { Button } from "../components/ui/button";
import { DraftInput } from "../components/ui/draft-input";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Spinner } from "../components/ui/spinner";
import { Switch } from "../components/ui/switch";
import { cn } from "../lib/utils";
import { formatMatterApiError, useMatterApiConfig } from "./matterApi";
import {
  confirmCallerIdVerification,
  getPhoneSettings,
  setPhoneFunnel,
  startCallerIdVerification,
  updatePhoneSettings,
} from "./phoneApi";

// Product names, the same in every language.
const PROVIDER_NAMES = { signalwire: "SignalWire", twilio: "Twilio" } as const;
const DEEPGRAM = "Deepgram";

const errorText = (error: unknown) => formatMatterApiError(error);

/** Where a failed save or action shows its message: next to the control it came from. */
type ErrorSlot =
  | "consent"
  | "provider"
  | "space"
  | "accountId"
  | "token"
  | "fromNumber"
  | "engine"
  | "geminiApiKey"
  | "callerName"
  | "maxMinutes"
  | "publicBaseUrl"
  | "funnel"
  | "callerIds"
  | "verify";

function FieldError({ error, id }: { error: string | undefined; id?: string }) {
  return error ? (
    <span id={id} className="text-xs text-destructive-foreground" role="alert">
      {error}
    </span>
  ) : null;
}

function Field({
  label,
  hint,
  error,
  messageId,
  className,
  children,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  /** Replaces the hint while the last change to this field failed. */
  error?: string | undefined;
  /** The hint's or error's id, for a control that takes it itself (a Select's trigger). */
  messageId?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const ownId = useId();
  const id = messageId ?? ownId;
  const message = error ? (
    <FieldError error={error} id={id} />
  ) : hint ? (
    <span id={id} className="text-xs text-muted-foreground">
      {hint}
    </span>
  ) : null;
  // The hint or error describes the control instead of joining its label.
  const control =
    message && isValidElement<{ "aria-describedby"?: string }>(children) && children.type !== Select
      ? cloneElement(children, { "aria-describedby": id })
      : children;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label className="flex min-w-0 flex-col gap-1">
        <span className="text-xs text-muted-foreground">{label}</span>
        {control}
      </label>
      {message}
    </div>
  );
}

/**
 * Phone Calls' card in Settings → Add-ons: the provider account and number, the voice engine and
 * its key, how the provider reaches this Mac, the numbers calls may show and ring, and the
 * one-time terms. Secrets are write-only; the server only says whether each is set.
 */
export function PhoneAddonSettings({ canWrite }: { canWrite: boolean }) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const [state, setState] = useState<PhoneSettingsResponse | null>(null);
  // The server's latest answer, for a queued save that edits a list another save may have changed.
  const latest = useRef<PhoneSettingsResponse | null>(null);
  const applyState = (next: PhoneSettingsResponse) => {
    latest.current = next;
    setState(next);
  };
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<ErrorSlot, string>>>({});
  const setError = (slot: ErrorSlot, message: string | null) =>
    setErrors((current) => {
      const next = { ...current };
      if (message === null) delete next[slot];
      else next[slot] = message;
      return next;
    });
  const invalid = (slot: ErrorSlot) => (errors[slot] ? true : undefined);
  // Saves run one at a time; fields stay enabled so Tab never skips the next one mid-save.
  const saves = useRef<Promise<void>>(Promise.resolve());
  const providerMessageId = useId();
  const engineMessageId = useId();
  const [funnelBusy, setFunnelBusy] = useState(false);
  const [verify, setVerify] = useState<{
    number: string;
    verificationId: string | null;
    code: string;
    shownCode: string | null;
    busy: boolean;
  }>({ number: "", verificationId: null, code: "", shownCode: null, busy: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the add-on's settings, secret presence and Funnel state from the server
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void getPhoneSettings(config, controller.signal)
      .then((next) => {
        latest.current = next;
        setLoadError(null);
        setState(next);
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setLoadError(errorText(cause));
      });
    return () => controller.abort();
  }, [config]);

  const retryLoad = () => {
    if (config === null) return;
    setLoadError(null);
    void getPhoneSettings(config)
      .then((next) => {
        latest.current = next;
        setState(next);
      })
      .catch((cause: unknown) => setLoadError(errorText(cause)));
  };

  if (state === null) {
    if (config === null) {
      return (
        <p className="pb-3 text-xs text-muted-foreground" role="status">
          {gt`Connect to this computer to manage Phone Calls.`}
        </p>
      );
    }
    return loadError ? (
      <div
        className="flex flex-wrap items-center gap-2 pb-3 text-xs text-destructive-foreground"
        role="alert"
      >
        <span>{loadError}</span>
        <Button size="xs" variant="outline" onClick={retryLoad}>
          {gt`Retry`}
        </Button>
      </div>
    ) : (
      <p className="pb-3 text-xs text-muted-foreground" role="status">
        <T>Loading Phone Calls…</T>
      </p>
    );
  }

  const { settings, funnel } = state;
  const disabled = !canWrite;

  const save = (
    slot: ErrorSlot,
    patch:
      | PhoneSettingsPatch
      | ((current: PhoneSettingsResponse["settings"]) => PhoneSettingsPatch),
  ) => {
    if (config === null) return Promise.resolve();
    saves.current = saves.current.then(async () => {
      setError(slot, null);
      try {
        const body =
          typeof patch === "function" ? patch((latest.current ?? state).settings) : patch;
        applyState(await updatePhoneSettings(config, body));
      } catch (cause) {
        setError(slot, errorText(cause));
      }
    });
    return saves.current;
  };

  const toggleFunnel = async (on: boolean) => {
    if (config === null) return;
    setFunnelBusy(true);
    setError("funnel", null);
    try {
      const next = await setPhoneFunnel(config, on);
      setState((current) => (current ? { ...current, funnel: next } : current));
    } catch (cause) {
      setError("funnel", errorText(cause));
    }
    setFunnelBusy(false);
  };

  const startVerify = async () => {
    if (config === null || !verify.number.trim()) return;
    setVerify((v) => ({ ...v, busy: true }));
    setError("verify", null);
    try {
      const started = await startCallerIdVerification(config, verify.number.trim());
      setVerify((v) => ({
        ...v,
        busy: false,
        verificationId: started.verificationId,
        shownCode: started.code || null,
      }));
    } catch (cause) {
      setVerify((v) => ({ ...v, busy: false }));
      setError("verify", errorText(cause));
    }
  };

  const confirmVerify = async () => {
    if (config === null || verify.verificationId === null) return;
    setVerify((v) => ({ ...v, busy: true }));
    setError("verify", null);
    try {
      applyState(
        await confirmCallerIdVerification(config, {
          number: verify.number.trim(),
          verificationId: verify.verificationId,
          code: verify.code.trim() || verify.shownCode || "",
        }),
      );
      setVerify({ number: "", verificationId: null, code: "", shownCode: null, busy: false });
    } catch (cause) {
      setVerify((v) => ({ ...v, busy: false }));
      setError("verify", errorText(cause));
    }
  };

  const engineKeyMissing =
    settings.engine === "gemini" ? !state.geminiConfigured : !state.deepgramConfigured;
  // The first thing still missing, named so the status line says what to do next.
  const missing =
    settings.consentAcceptedAt === null
      ? gt`Accept the terms below`
      : settings.accountId === "" ||
          !state.tokenConfigured ||
          (settings.provider === "signalwire" && settings.space === "")
        ? gt`Add your ${{ provider: PROVIDER_NAMES[settings.provider] }} account`
        : settings.fromNumber === ""
          ? gt`Choose the number calls come from`
          : engineKeyMissing
            ? gt`Add the voice key`
            : null;
  const ready = missing === null;

  return (
    <div className="flex flex-col gap-5 pb-3 text-sm" data-phone-settings="">
      <p
        role="status"
        className="flex items-center gap-2 text-muted-foreground"
        data-phone-ready={ready ? "yes" : "no"}
      >
        <span
          aria-hidden="true"
          className={cn("size-1.5 shrink-0 rounded-full", ready ? "bg-success" : "bg-warning")}
        />
        {ready ? (
          <T>Agents can place calls.</T>
        ) : (
          gt`${{ step: missing }} before agents can place calls.`
        )}
      </p>

      {settings.consentAcceptedAt === null ? (
        <section
          className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/6 px-3 py-2.5"
          aria-label={gt`Before the first call`}
          data-phone-consent=""
        >
          <span className="font-medium">
            <T>Before the first call</T>
          </span>
          <ul className="flex list-disc flex-col gap-1 ps-4 text-muted-foreground">
            <li>
              <T>A voice assistant talks for you and says it's a virtual assistant.</T>
            </li>
            <li>
              <T>
                Calls are recorded and transcribed. Recording laws differ by state; some need
                everyone's consent. You're responsible for following them.
              </T>
            </li>
            <li>
              <T>
                Matter never calls emergency, crisis, premium-rate, short-code or non-US numbers,
                and hangs up at the time limit.
              </T>
            </li>
          </ul>
          <span>
            <Button
              size="sm"
              disabled={disabled}
              onClick={() => void save("consent", { acceptConsent: true })}
            >
              <T>I understand</T>
            </Button>
          </span>
          <FieldError error={errors.consent} />
        </section>
      ) : null}

      <section className="flex flex-col gap-3" aria-label={gt`Phone provider`}>
        <span className="text-xs font-medium text-muted-foreground">
          <T>Phone provider</T>
        </span>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={<T>Provider</T>} error={errors.provider} messageId={providerMessageId}>
            <Select
              value={settings.provider}
              disabled={disabled}
              onValueChange={(value) => {
                if (value === "signalwire" || value === "twilio")
                  void save("provider", { provider: value });
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={gt`Provider`}
                aria-describedby={errors.provider ? providerMessageId : undefined}
              >
                <SelectValue>{PROVIDER_NAMES[settings.provider]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="signalwire">{PROVIDER_NAMES.signalwire}</SelectItem>
                <SelectItem value="twilio">{PROVIDER_NAMES.twilio}</SelectItem>
              </SelectPopup>
            </Select>
          </Field>
          {settings.provider === "signalwire" ? (
            <Field label={<T>Space</T>} error={errors.space}>
              <DraftInput
                size="sm"
                value={settings.space}
                aria-invalid={invalid("space")}
                placeholder="example.signalwire.com"
                disabled={disabled}
                onCommit={(space) => void save("space", { space: space.trim() })}
              />
            </Field>
          ) : null}
          <Field
            label={settings.provider === "twilio" ? <T>Account SID</T> : <T>Project ID</T>}
            error={errors.accountId}
          >
            <DraftInput
              size="sm"
              value={settings.accountId}
              aria-invalid={invalid("accountId")}
              disabled={disabled}
              onCommit={(accountId) => void save("accountId", { accountId: accountId.trim() })}
            />
          </Field>
          <Field
            label={settings.provider === "twilio" ? <T>Auth token</T> : <T>API token</T>}
            error={errors.token}
          >
            <SecretInput
              size="sm"
              value=""
              configured={state.tokenConfigured}
              aria-invalid={invalid("token")}
              disabled={disabled}
              onCommit={(token) => void save("token", { token: token.trim() })}
            />
          </Field>
          <Field
            label={<T>Calls come from</T>}
            hint={<T>The number you bought from the provider.</T>}
            error={errors.fromNumber}
          >
            <DraftInput
              size="sm"
              value={settings.fromNumber}
              aria-invalid={invalid("fromNumber")}
              placeholder="+1 555 010 0100"
              disabled={disabled}
              onCommit={(fromNumber) => void save("fromNumber", { fromNumber: fromNumber.trim() })}
            />
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-3" aria-label={gt`Voice`}>
        <span className="text-xs font-medium text-muted-foreground">
          <T>Voice</T>
        </span>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={<T>Voice engine</T>}
            hint={
              settings.engine === "gemini" ? (
                <T>Free-tier data may be used by Google to improve products.</T>
              ) : (
                <T>Uses the Deepgram key from Settings → Voice.</T>
              )
            }
            error={errors.engine}
            messageId={engineMessageId}
          >
            <Select
              value={settings.engine}
              disabled={disabled}
              onValueChange={(value) => {
                if (value === "gemini" || value === "deepgram")
                  void save("engine", { engine: value });
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label={gt`Voice engine`}
                aria-describedby={engineMessageId}
              >
                <SelectValue>
                  {settings.engine === "gemini" ? gt`Gemini Live (free)` : DEEPGRAM}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="gemini">{gt`Gemini Live (free)`}</SelectItem>
                <SelectItem value="deepgram">{DEEPGRAM}</SelectItem>
              </SelectPopup>
            </Select>
          </Field>
          {settings.engine === "gemini" ? (
            <Field label={<T>Google AI key</T>} error={errors.geminiApiKey}>
              <SecretInput
                size="sm"
                value=""
                configured={state.geminiConfigured}
                aria-invalid={invalid("geminiApiKey")}
                disabled={disabled}
                onCommit={(geminiApiKey) =>
                  void save("geminiApiKey", { geminiApiKey: geminiApiKey.trim() })
                }
              />
            </Field>
          ) : (
            <p className="self-end pb-1.5 text-xs text-muted-foreground">
              {state.deepgramConfigured ? <T>Deepgram key found.</T> : <T>No Deepgram key yet.</T>}
            </p>
          )}
          <Field
            label={<T>Calls on behalf of</T>}
            hint={<T>The assistant says it calls for this name.</T>}
            error={errors.callerName}
          >
            <DraftInput
              size="sm"
              value={settings.callerName}
              aria-invalid={invalid("callerName")}
              placeholder={gt`Your name`}
              disabled={disabled}
              onCommit={(callerName) => void save("callerName", { callerName: callerName.trim() })}
            />
          </Field>
          <Field
            label={<T>Hang up after (minutes)</T>}
            hint={<T>1 to 60</T>}
            error={errors.maxMinutes}
          >
            <DraftInput
              size="sm"
              inputMode="numeric"
              className="w-24"
              value={String(settings.maxMinutes)}
              // No invalid state: a rejected value is put back, and the message says what was kept.
              disabled={disabled}
              // Typing again retires the last rejected value's error.
              normalizeDraft={(_previous, next) => {
                if (errors.maxMinutes) setError("maxMinutes", null);
                return next;
              }}
              onCommit={(raw) => {
                const minutes = Number(raw);
                if (Number.isInteger(minutes) && minutes >= 1 && minutes <= 60)
                  void save("maxMinutes", { maxMinutes: minutes });
                else
                  setError(
                    "maxMinutes",
                    raw.trim()
                      ? gt`${{ entered: raw.trim() }} isn't 1 to 60. Kept ${{ minutes: settings.maxMinutes }}.`
                      : gt`Enter 1 to 60. Kept ${{ minutes: settings.maxMinutes }}.`,
                  );
              }}
            />
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-2" aria-label={gt`Reaching this Mac`}>
        <span className="text-xs font-medium text-muted-foreground">
          <T>Reaching this Mac</T>
        </span>
        <Field
          label={<T>Public URL</T>}
          hint={<T>Leave empty to use Tailscale Funnel; it opens only while a call is live.</T>}
          error={errors.publicBaseUrl}
        >
          <DraftInput
            size="sm"
            value={settings.publicBaseUrl}
            aria-invalid={invalid("publicBaseUrl")}
            placeholder={funnel.url ?? "https://…"}
            disabled={disabled}
            onCommit={(publicBaseUrl) =>
              void save("publicBaseUrl", { publicBaseUrl: publicBaseUrl.trim() })
            }
          />
        </Field>
        {settings.publicBaseUrl === "" ? (
          <div
            className="flex items-center justify-between gap-3"
            data-phone-funnel={funnel.on ? "on" : "off"}
          >
            <span className="flex min-w-0 flex-col">
              <span>
                <T>Tailscale Funnel</T>
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {!funnel.available ? (
                  (funnel.detail ?? gt`Tailscale isn't running on this Mac.`)
                ) : funnel.on ? (
                  <T>
                    Open at <Var>{funnel.url}</Var>
                  </T>
                ) : (
                  <T>Off. Matter opens it for a call and closes it after.</T>
                )}
              </span>
            </span>
            {funnelBusy ? <Spinner size="xs" aria-hidden="true" /> : null}
            <Switch
              checked={funnel.on}
              disabled={!canWrite || funnelBusy || !funnel.available}
              onCheckedChange={(checked) => void toggleFunnel(Boolean(checked))}
              aria-label={gt`Tailscale Funnel`}
            />
          </div>
        ) : null}
        <FieldError error={errors.funnel} />
      </section>

      <section
        className="flex flex-col gap-2"
        aria-label={gt`Your numbers`}
        data-phone-caller-ids=""
      >
        <span className="text-xs font-medium text-muted-foreground">
          <T>Your numbers</T>
        </span>
        <p className="text-xs text-muted-foreground">
          <T>Verified numbers can show as caller ID. Take over rings the one you pick here.</T>
        </p>
        {settings.callerIds.length === 0 ? (
          <p className="text-muted-foreground">
            <T>No verified numbers yet.</T>
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {settings.callerIds.map((entry) => {
              const takeover = settings.takeoverNumber === entry.number;
              return (
                <li key={entry.number} className="flex min-h-10 items-center gap-2 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate tabular-nums">
                    {entry.number}
                    {entry.label ? (
                      <span className="text-muted-foreground"> · {entry.label}</span>
                    ) : null}
                  </span>
                  {takeover ? (
                    <span className="text-xs text-muted-foreground">
                      <T>Rings on take over</T>
                    </span>
                  ) : (
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={disabled}
                      onClick={() => void save("callerIds", { takeoverNumber: entry.number })}
                    >
                      <T>Ring this on take over</T>
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="ghost-destructive"
                    disabled={disabled}
                    onClick={() =>
                      void save("callerIds", (current) => ({
                        callerIds: current.callerIds.filter((c) => c.number !== entry.number),
                        ...(current.takeoverNumber === entry.number ? { takeoverNumber: "" } : {}),
                      }))
                    }
                  >
                    <T>Remove</T>
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <FieldError error={errors.callerIds} />
        <div className="flex flex-wrap items-end gap-2">
          <Field label={<T>Verify a number</T>} className="w-48">
            <Input
              size="sm"
              inputMode="tel"
              value={verify.number}
              aria-invalid={invalid("verify")}
              placeholder="+1 555 010 0100"
              disabled={!canWrite || verify.busy || verify.verificationId !== null}
              onChange={(event) => setVerify((v) => ({ ...v, number: event.target.value }))}
            />
          </Field>
          {verify.verificationId === null ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canWrite || verify.busy || !verify.number.trim() || !state.tokenConfigured}
              onClick={() => void startVerify()}
            >
              {verify.busy ? <Spinner size="xs" aria-hidden="true" /> : null}
              <T>Send code</T>
            </Button>
          ) : (
            <>
              {verify.shownCode === null ? (
                <Field label={<T>Code</T>} className="w-28">
                  <Input
                    size="sm"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={verify.code}
                    disabled={verify.busy}
                    onChange={(event) => setVerify((v) => ({ ...v, code: event.target.value }))}
                  />
                </Field>
              ) : null}
              <Button size="sm" disabled={verify.busy} onClick={() => void confirmVerify()}>
                {verify.busy ? <Spinner size="xs" aria-hidden="true" /> : null}
                <T>Confirm</T>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={verify.busy}
                onClick={() => {
                  setError("verify", null);
                  setVerify({
                    number: "",
                    verificationId: null,
                    code: "",
                    shownCode: null,
                    busy: false,
                  });
                }}
              >
                <T>Cancel</T>
              </Button>
            </>
          )}
        </div>
        {errors.verify ? (
          <FieldError error={errors.verify} />
        ) : verify.shownCode !== null ? (
          <p className="text-xs text-muted-foreground" role="status">
            <T>
              The provider is calling that number. Key in <Var>{verify.shownCode}</Var> when asked,
              then press Confirm.
            </T>
          </p>
        ) : verify.verificationId !== null ? (
          <p className="text-xs text-muted-foreground" role="status">
            <T>Enter the code the provider sent to that number.</T>
          </p>
        ) : !state.tokenConfigured ? (
          <p className="text-xs text-muted-foreground">
            <T>Add your account's token above to verify numbers.</T>
          </p>
        ) : null}
      </section>
    </div>
  );
}
