import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type MatterBotWithActivity,
} from "@t3tools/contracts";
import { useLocation } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useEnvironment } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import {
  scrollToSettingsTarget,
  SettingsRow,
  SettingsSection,
} from "../../settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../ui/alert-dialog";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { HostToolsLink } from "./MatterBotConnectionSetup";
import {
  CALENDAR_TARGET,
  calendarAccess,
  calendarAccessLevels,
  calendarErrorCode,
  matterBotCalendarApi,
  type MatterBotCalendarAccess,
  type MatterBotCalendarAccount,
  type MatterBotCalendarDiscovery,
} from "./matterBotCalendarApi";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

type CalendarAction = "load" | "discover" | "connect" | "subscribe" | "disconnect" | "access";

function useAccessCopy(): Record<MatterBotCalendarAccess, { label: string; description: string }> {
  const gt = useGT();
  return {
    off: { label: gt({ context: "calendar access level" })`Off`, description: gt`No access.` },
    read: {
      label: gt({ context: "calendar access level" })`Read`,
      description: gt`See events and when you're free.`,
    },
    add: {
      label: gt({ context: "calendar access level" })`Read and propose`,
      description: gt`Also suggest events. You add each one with a click.`,
    },
  };
}

function calendarErrorText(gt: ReturnType<typeof useGT>, error: unknown, action: CalendarAction) {
  switch (calendarErrorCode(error)) {
    case "disabled":
      return gt`Matter Bots is off on this computer. Turn it on in Settings → Add-ons.`;
    case "forbidden":
      return action === "access"
        ? gt`That calendar doesn't allow this access.`
        : gt`This device isn't allowed to change calendar access on this computer.`;
    case "not_found":
      return gt`That calendar or bot no longer exists.`;
    case "sign_in":
      return gt`Check the calendar's connection in Claude Code or its MCP server, then try again.`;
    case "unavailable":
      return action === "subscribe"
        ? gt`Couldn't download that calendar. Check the address and try again.`
        : gt`Couldn't reach the calendar connector. Try again.`;
    case "invalid_request":
      return action === "subscribe"
        ? gt`That address isn't a calendar (.ics) feed.`
        : action === "connect"
          ? gt`Remove this calendar before connecting it through another connector.`
          : gt`This computer didn't accept the request. Matter there may need an update.`;
    case "storage":
      return gt`Couldn't save the change on this computer. Try again.`;
    case "missing_route":
      return gt`Matter on this computer is too old for calendars. Update it, then try again.`;
    default:
      return matterBotErrorMessage(error);
  }
}

function connectorText(
  gt: ReturnType<typeof useGT>,
  account: Pick<MatterBotCalendarAccount, "kind" | "connector">,
) {
  const connector = account.connector;
  if (account.kind === "ics") return gt`Subscription · ${{ connector }}`;
  // A server named for the calendar would only repeat it.
  if (connector === "Claude Code") return gt`Google Calendar · Claude Code`;
  return /calendar|gcal/i.test(connector)
    ? gt`Google Calendar · MCP`
    : gt`Google Calendar · ${{ connector }}`;
}

interface CalendarProps {
  config: MatterApiConfig;
  environmentId: EnvironmentId;
  bot: Pick<MatterBotWithActivity, "id" | "name" | "enabled">;
}

/** Which calendars this bot may read, and add events to on the user's click. */
export function MatterBotCalendarSection(props: CalendarProps) {
  const gt = useGT();
  const { environmentId } = props;
  const host = useEnvironment(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  if (!host || host.connection.phase !== "connected" || !canRead || !canWrite) {
    return (
      <SettingsSection title={gt`Calendar`} id={CALENDAR_TARGET}>
        <SettingsRow
          title={gt`Calendar access unavailable`}
          description={
            host?.connection.phase === "connected"
              ? gt`This device needs permission to change settings on ${{ host: host.label }} to manage calendars.`
              : gt`Reconnect to ${{ host: host?.label ?? environmentId }} to manage calendars.`
          }
        />
      </SettingsSection>
    );
  }
  return (
    <HostCalendar
      key={JSON.stringify([environmentId, props.config.baseUrl, props.bot.id])}
      {...props}
      host={host.label}
    />
  );
}

type Picker =
  | { phase: "looking" }
  | { phase: "ready"; result: MatterBotCalendarDiscovery }
  | { phase: "failed"; error: unknown };

function HostCalendar({ config, environmentId, bot, host }: CalendarProps & { host: string }) {
  const gt = useGT();
  const copy = useAccessCopy();
  const revision = useMatterBotsRevision();
  const [reloads, setReloads] = useState(0);
  const state = useMatterBotsQuery(`calendar:${config.baseUrl}:${revision}:${reloads}`, () =>
    matterBotCalendarApi.state(config),
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  const [feed, setFeed] = useState<{ url: string; label: string } | null>(null);
  const [removing, setRemoving] = useState<MatterBotCalendarAccount | null>(null);
  const attempts = useRef(0);
  const arrived = useLocation({ select: (location) => location.hash === CALENDAR_TARGET });
  const loaded = state.data !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a connect card links here; scroll once the section has its rows
  useEffect(() => {
    if (!arrived || !loaded) return;
    // Again after the settings sheet's slide, which otherwise ends the first scroll early.
    scrollToSettingsTarget(CALENDAR_TARGET);
    const later = setTimeout(
      () => scrollToSettingsTarget(CALENDAR_TARGET, { highlight: false }),
      350,
    );
    return () => clearTimeout(later);
  }, [arrived, loaded]);

  const run = async (key: string, action: CalendarAction, work: () => Promise<unknown>) => {
    if (busy !== null) return false;
    setBusy(key);
    try {
      const next = await work();
      if (next && typeof next === "object" && "accounts" in next)
        state.setData(next as typeof state.data & object);
      bumpMatterBots();
      setBusy(null);
      return true;
    } catch (error) {
      setBusy(null);
      toastManager.add({
        type: "error",
        title:
          action === "subscribe"
            ? gt`Could not add the calendar`
            : action === "connect"
              ? gt`Could not connect the calendar`
              : action === "disconnect"
                ? gt`Could not remove the calendar`
                : gt`Could not change ${{ name: bot.name }}'s calendar access`,
        description: calendarErrorText(gt, error, action),
      });
      if (calendarErrorCode(error) === "not_found") setReloads((count) => count + 1);
      return false;
    }
  };

  const discover = async () => {
    const attempt = ++attempts.current;
    setFeed(null);
    setPicker({ phase: "looking" });
    const next: Picker = await matterBotCalendarApi.discover(config).then(
      (result) => ({ phase: "ready", result }),
      (error: unknown) => ({ phase: "failed", error }),
    );
    if (attempt === attempts.current) setPicker(next);
  };

  const legacy = calendarErrorCode(state.error) === "missing_route";
  const accounts = state.data?.accounts ?? [];
  const bound = new Set(accounts.map((account) => account.id));
  const choices =
    picker?.phase === "ready"
      ? picker.result.accounts.filter((choice) => !bound.has(`google:${choice.email}`))
      : [];
  const alreadyBound = picker?.phase === "ready" && choices.length < picker.result.accounts.length;
  const idle = busy === null && picker?.phase !== "looking";

  const actions = (
    <span className="flex gap-2">
      <Button
        size="xs"
        variant="outline"
        disabled={!idle || feed !== null}
        onClick={() => {
          attempts.current += 1;
          setPicker(null);
          setFeed({ url: "", label: "" });
        }}
      >
        <T>Add subscription</T>
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={!idle || picker !== null}
        onClick={() => void discover()}
      >
        <T>Find calendars</T>
      </Button>
    </span>
  );

  return (
    <SettingsSection
      id={CALENDAR_TARGET}
      title={gt`Calendar`}
      description={gt`What ${{ name: bot.name }} can see on ${{ host }}. Events are added only when you click Add.`}
    >
      {legacy || !state.data ? (
        legacy || state.error ? (
          <SettingsRow
            title={gt`Calendar access unavailable`}
            description={calendarErrorText(gt, state.error, "load")}
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={state.loading}
                onClick={() => setReloads((count) => count + 1)}
              >
                <T>Retry</T>
              </Button>
            }
          />
        ) : (
          <SettingsRow
            title={gt`Calendars`}
            description={gt`Loading…`}
            control={<Spinner className="size-4" aria-label={gt`Loading calendars`} />}
          />
        )
      ) : accounts.length === 0 ? (
        <SettingsRow
          title={gt`No calendars on ${{ host }}`}
          description={gt`Connect Google Calendar through Claude Code or an MCP server, or subscribe to any calendar's .ics address.`}
          control={actions}
        />
      ) : (
        [
          ...accounts.map((account) => {
            const access = calendarAccess(account, bot.id);
            const pending = busy === `access:${account.id}`;
            return (
              <SettingsRow
                key={account.id}
                data-matter-bot-calendar={account.kind}
                title={<span className="break-all">{account.label}</span>}
                description={<span className="wrap-anywhere">{connectorText(gt, account)}</span>}
                control={
                  <span className="flex items-center gap-2">
                    {pending ? <Spinner className="size-3" aria-hidden /> : null}
                    <Select<MatterBotCalendarAccess | "remove">
                      value={access}
                      disabled={!idle}
                      onValueChange={(next) => {
                        if (next === "remove") setRemoving(account);
                        else if (next && next !== access)
                          void run(`access:${account.id}`, "access", () =>
                            matterBotCalendarApi.setAccess(config, account.id, bot.id, next),
                          );
                      }}
                    >
                      <SelectTrigger
                        size="sm"
                        className="w-32 shrink-0"
                        aria-label={gt`${{ name: bot.name }}'s access to ${{ calendar: account.label }}`}
                      >
                        <SelectValue>{copy[access].label}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false} align="end" className="w-64">
                        {calendarAccessLevels(account.maxMode).map((level) => (
                          <SelectItem key={level} value={level}>
                            <span className="flex flex-col py-0.5">
                              <span>{copy[level].label}</span>
                              <span className="text-xs text-muted-foreground">
                                {copy[level].description}
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                        <SelectSeparator />
                        <SelectItem value="remove">
                          <span className="text-destructive-foreground">{gt`Remove calendar…`}</span>
                        </SelectItem>
                      </SelectPopup>
                    </Select>
                  </span>
                }
              />
            );
          }),
          <SettingsRow
            key="add"
            title={gt`Add a calendar`}
            description={gt`Google Calendar or any .ics address.`}
            control={actions}
          />,
        ]
      )}

      {state.data && feed ? (
        <form
          className="space-y-2 px-3 py-3 text-xs text-muted-foreground sm:px-4"
          aria-label={gt`Add a calendar subscription`}
          onSubmit={(event) => {
            event.preventDefault();
            void run("subscribe", "subscribe", () =>
              matterBotCalendarApi.subscribe(config, feed.url.trim(), feed.label.trim()),
            ).then((ok) => {
              if (ok) setFeed(null);
            });
          }}
        >
          <label className="block space-y-1">
            <span className="text-foreground">{gt`Calendar address (.ics)`}</span>
            <Input
              nativeInput
              size="sm"
              type="url"
              required
              autoFocus
              value={feed.url}
              placeholder="https://calendar.google.com/calendar/ical/…/basic.ics"
              onChange={(event) => setFeed({ ...feed, url: event.target.value })}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-foreground">{gt`Name (optional)`}</span>
            <Input
              nativeInput
              size="sm"
              value={feed.label}
              onChange={(event) => setFeed({ ...feed, label: event.target.value })}
            />
          </label>
          <p>{gt`Read only. The address stays on ${{ host }}; anyone who has it can read the calendar. New calendars start Off for every bot.`}</p>
          <div className="flex justify-end gap-2">
            <Button
              size="xs"
              variant="ghost"
              type="button"
              disabled={busy === "subscribe"}
              onClick={() => setFeed(null)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              size="xs"
              type="submit"
              disabled={busy !== null || feed.url.trim().length === 0}
            >
              {busy === "subscribe" ? <Spinner size="xs" aria-hidden /> : null}
              <T>Add</T>
            </Button>
          </div>
        </form>
      ) : null}

      {state.data && picker ? (
        <div
          className="space-y-2 px-3 py-3 text-xs text-muted-foreground sm:px-4"
          role="group"
          aria-label={gt`Calendar connectors on ${{ host }}`}
        >
          {picker.phase === "looking" ? (
            <p role="status" className="flex items-center gap-2">
              <Spinner size="xs" />
              <T>Looking for calendar connectors…</T>
            </p>
          ) : picker.phase === "failed" ? (
            <p role="alert">{calendarErrorText(gt, picker.error, "discover")}</p>
          ) : (
            <>
              {choices.length > 0 ? (
                <>
                  <p>{gt`Connect a calendar on ${{ host }}, then choose ${{ name: bot.name }}'s access. New calendars start Off.`}</p>
                  <ul className="divide-y">
                    {choices.map((choice) => (
                      <li
                        key={JSON.stringify([choice.email, choice.source])}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <span className="min-w-0 wrap-anywhere">
                          <span className="block text-sm font-medium text-foreground">
                            {choice.email}
                          </span>
                          {connectorText(gt, { ...choice, kind: "google" })}
                        </span>
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy !== null}
                          aria-label={gt`Connect ${{ email: choice.email }} via ${{ connector: choice.connector }}`}
                          onClick={() =>
                            void run(`connect:${choice.source}:${choice.email}`, "connect", () =>
                              matterBotCalendarApi.connect(config, choice.email, choice.source),
                            ).then((ok) => {
                              if (ok) setPicker(null);
                            })
                          }
                        >
                          {busy === `connect:${choice.source}:${choice.email}` ? (
                            <Spinner size="xs" aria-hidden />
                          ) : null}
                          <T>Connect</T>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p role="status">{gt`No new calendars found on ${{ host }}.`}</p>
              )}
              {picker.result.incomplete ? (
                <p role="status">
                  <T>Some calendar connectors couldn't be checked.</T>
                </p>
              ) : null}
              {alreadyBound ? (
                <p>{gt`Calendars already listed above aren't shown again.`}</p>
              ) : null}
            </>
          )}
          {picker.phase !== "looking" ? (
            <p>{gt`Connect Google Calendar in Claude Code on ${{ host }}, or enable an MCP server named google-calendar or workspace-mcp in Settings → Tools. It must list your calendars and their events.`}</p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2">
            {picker.phase !== "looking" ? (
              <>
                <HostToolsLink environmentId={environmentId} />
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void discover()}
                >
                  <T>Look again</T>
                </Button>
              </>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy !== null && busy.startsWith("connect:")}
              onClick={() => {
                attempts.current += 1;
                setPicker(null);
              }}
            >
              {picker.phase === "looking" ? gt`Cancel` : gt`Done`}
            </Button>
          </div>
        </div>
      ) : null}

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogPopup className="max-w-md" data-matter-alert="">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {gt`Remove ${{ calendar: removing?.label ?? "" }}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Every bot on ${{ host }} loses access to it. Events already added stay on the calendar.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              render={<Button variant="outline" size="sm-multiline" data-mns-cancel="" />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              size="sm-multiline"
              onClick={() => {
                const target = removing;
                setRemoving(null);
                if (target)
                  void run(`remove:${target.id}`, "disconnect", () =>
                    matterBotCalendarApi.disconnect(config, target.id),
                  );
              }}
            >
              <T>Remove</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsSection>
  );
}
