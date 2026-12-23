import { CloudMachineIcon } from "../EnvironmentMachineIcon";

/**
 * The cloud on a Claude logo whose models run in Claude Cloud. It takes the top corner, since an
 * account's initials or dot take the bottom one; the instance's name says Claude Cloud in words.
 */
export function ClaudeCloudMark({ ring }: { readonly ring: string }) {
  return (
    <CloudMachineIcon
      aria-hidden
      data-matter-cloud-mark=""
      className="pointer-events-none absolute -top-[15%] -right-[20%] z-10 size-[65%] text-muted-foreground [paint-order:stroke]"
      fillOpacity={1}
      stroke={ring}
      strokeWidth={5}
    />
  );
}
