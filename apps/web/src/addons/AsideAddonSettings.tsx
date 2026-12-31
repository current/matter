import type { AsideStatusResponse } from "@t3tools/contracts/matterAside";
import { Link } from "@tanstack/react-router";
import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { asideErrorText } from "../components/aside/asideStore";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import { AddonCardStatus } from "./AddonCardStatus";
import { fetchAsideStatus, updateAsideSettings } from "./asideApi";
import { useMatterApiConfig } from "./matterApi";

const asideReady = (status: AsideStatusResponse) =>
  status.cliAvailable && status.transcriptsAvailable;

/**
 * Aside's card in Settings → Bots and add-ons: whether the `aside` CLI and Aside's chat log can be reached
 * on this Mac, and whether chats Matter starts show in Aside's own chat list.
 */
export function AsideAddonSettings({
  canWrite,
  listedReady,
  onReadyChange,
}: {
  canWrite: boolean;
  /** What the add-on's row says now; a different answer here asks for the row again. */
  listedReady: boolean;
  onReadyChange: () => void;
}) {
  const gt = useGT();
  const config = useMatterApiConfig();
  const [status, setStatus] = useState<AsideStatusResponse | null>(null);
  const applyStatus = (next: AsideStatusResponse) => {
    setStatus(next);
    if (asideReady(next) !== listedReady) onReadyChange();
  };
  const onLoaded = useEffectEvent(applyStatus);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the add-on's CLI and transcript status from the server while the card shows
  useEffect(() => {
    if (config === null) return;
    const controller = new AbortController();
    void fetchAsideStatus(config, { signal: controller.signal })
      .then(onLoaded)
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) setError(asideErrorText(cause));
      });
    return () => controller.abort();
  }, [config]);

  const load = async () => {
    if (config === null) return;
    setChecking(true);
    const result = await fetchAsideStatus(config).then(
      (value) => ({ ok: true as const, value }),
      (cause: unknown) => ({ ok: false as const, error: asideErrorText(cause) }),
    );
    setChecking(false);
    if (result.ok) {
      applyStatus(result.value);
      setError(null);
    } else {
      setError(result.error);
    }
  };

  const saveSessions = async (value: boolean) => {
    if (config === null) return;
    setSaving(true);
    setError(null);
    const result = await updateAsideSettings(config, { saveSessions: value }).then(
      (next) => ({ ok: true as const, next }),
      (cause: unknown) => ({ ok: false as const, error: asideErrorText(cause) }),
    );
    setSaving(false);
    if (result.ok) setStatus(result.next);
    else setError(result.error);
  };

  if (status === null) {
    return (
      <AddonCardStatus
        loading={gt`Checking Aside…`}
        error={error}
        onRetry={() => void load()}
        retrying={checking}
      />
    );
  }

  const ready = asideReady(status);

  return (
    <div className="flex flex-col gap-4 text-sm" data-aside-settings="">
      <section className="flex flex-col gap-2" aria-label={gt`Aside on this Mac`}>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            <T>Aside on this Mac</T>
          </span>
          <Button size="xs" variant="outline" disabled={checking} onClick={() => void load()}>
            {checking ? <T>Checking…</T> : <T>Check again</T>}
          </Button>
        </div>
        <ul className="flex flex-col gap-1.5">
          <StatusRow
            label={gt`Aside command line`}
            ok={status.cliAvailable}
            detail={
              status.cliAvailable
                ? status.cliVersion
                  ? gt`Version ${{ version: status.cliVersion }}`
                  : gt`Found`
                : gt`Not found. Install Aside and turn on its command line tool.`
            }
          />
          <StatusRow
            label={gt`Chat history`}
            ok={status.transcriptsAvailable}
            detail={
              status.transcriptsAvailable
                ? gt`Readable`
                : gt`Matter can't read Aside's chats yet. Open Aside once, then check again.`
            }
          />
        </ul>
        {status.problem ? (
          <p className="text-xs text-destructive-foreground" role="alert">
            {status.problem}
          </p>
        ) : null}
        {ready ? (
          <Button
            size="xs"
            variant="outline"
            className="self-start"
            render={<Link to="/aside/new" />}
          >
            <T>New Aside chat</T>
          </Button>
        ) : null}
      </section>

      <label className="flex items-center justify-between gap-3">
        <span className="flex flex-col">
          <span>
            <T>Show Matter's chats in Aside's chat list</T>
          </span>
          <span className="text-xs text-muted-foreground">
            <T>
              Applies to every run of the <Var>aside</Var> command on this Mac, not only Matter's.
            </T>
          </span>
        </span>
        <Switch
          checked={status.saveSessions === true}
          disabled={!canWrite || saving || !status.cliAvailable || status.saveSessions === null}
          onCheckedChange={(checked) => void saveSessions(Boolean(checked))}
          aria-label={gt`Show Matter's chats in Aside's chat list`}
        />
      </label>

      {error ? (
        <p className="text-xs text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function StatusRow({ label, ok, detail }: { label: string; ok: boolean; detail: string }) {
  const gt = useGT();
  return (
    <li className="flex min-w-0 items-center gap-2" data-aside-check={ok ? "ok" : "missing"}>
      <span className="min-w-0 flex-1">
        <span className="block">{label}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
      <Badge variant={ok ? "success" : "warning"} data-matter-pill="">
        {ok ? gt({ context: "Aside setup check passed" })`Ready` : gt`Needs setup`}
      </Badge>
    </li>
  );
}
