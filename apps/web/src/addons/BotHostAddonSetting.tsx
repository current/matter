import { awayBotHosts, defaultBotHost } from "@t3tools/client-runtime/matter/bot-host";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";

import { useMatterBotHostIds } from "../components/bots/matter/matterBotHosts";
import { useBotHostCandidates, useSavedBotHost } from "../components/bots/matter/useDefaultBotHost";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";

/**
 * Where this device creates new bots. Shown only while a cloud or always-on computer with Matter
 * Bots is connected; existing bots stay where they are.
 */
export function BotHostAddonSetting() {
  const gt = useGT();
  const ids = useMatterBotHostIds();
  const primary = usePrimaryEnvironmentId();
  const candidates = useBotHostCandidates(ids);
  const [saved, setSaved] = useSavedBotHost();
  const { environments } = useEnvironments();
  const away = awayBotHosts(candidates).map((host) => host.environmentId);
  if (away.length === 0) return null;
  const options: EnvironmentId[] = [
    ...away,
    ...(primary && ids.includes(primary) && !away.includes(primary) ? [primary] : []),
  ];
  const current = defaultBotHost(candidates, saved);
  const local =
    environments.find((env) => env.environmentId === primary)?.serverConfig?.environment.platform
      .os === "darwin"
      ? gt`This Mac`
      : gt`This machine`;
  const label = (id: string) =>
    id === primary ? local : (environments.find((env) => env.environmentId === id)?.label ?? id);
  return (
    <section className="flex flex-col gap-1.5" data-matter-bot-host="">
      <span className="text-xs text-muted-foreground">
        <T>Run bots on</T>
      </span>
      <Select
        value={current}
        onValueChange={(value) => {
          if (typeof value !== "string" || !options.includes(value as EnvironmentId)) return;
          // The best away computer is the automatic choice, so stay automatic when it is picked.
          setSaved(value === away[0] ? null : value);
        }}
      >
        <SelectTrigger size="sm" className="sm:w-56" aria-label={gt`Run bots on`}>
          <SelectValue>{current ? label(current) : null}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {options.map((id) => (
            <SelectItem key={id} value={id}>
              {label(id)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <p className="max-w-prose text-xs text-muted-foreground">
        {current === primary ? (
          <T>New bots run here and pause while this machine sleeps.</T>
        ) : (
          <T>
            New bots run on a machine that stays on, so routines keep going while this one sleeps.
          </T>
        )}{" "}
        <T>Bots you already have stay where they are. Move one from its settings.</T>
      </p>
    </section>
  );
}
