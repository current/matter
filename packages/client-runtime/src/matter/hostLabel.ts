const MAC = "(?:MacBook|iMac|Mac)\\b";
const OWNER_FIRST = /^.{1,40}?(?:['’]s|s['’])\s+(?=\S)/u;
const OWNER_LAST = new RegExp(`^(${MAC}.*?)\\s+(?:de|von|van|di|do|da)\\s+\\S.*$`, "u");
const HOST_NAME = new RegExp(`^[\\p{L}]+s-(?=${MAC})`, "u");

/** macOS names a computer after its owner, whom nobody needs named in their own app. */
export function shortHostLabel(label: string): string {
  const name = label.trim();
  if (HOST_NAME.test(name)) return name.replace(HOST_NAME, "").replaceAll("-", " ");
  return name.replace(OWNER_FIRST, "").replace(OWNER_LAST, "$1");
}

function normalized(text: string) {
  return text.trim().normalize().toLowerCase();
}

/**
 * What a list calls each machine: without its owner, unless another machine would then read the
 * same, and with the start of its id where even the whole names are the same.
 */
export function machineNames<Id extends string>(
  labels: ReadonlyMap<Id, string>,
): Map<Id, { readonly full: string; readonly short: string }> {
  const hosts = [...labels];
  return new Map(
    hosts.map(([id, label]) => {
      const others = hosts.filter(([other]) => other !== id);
      const duplicates = others.filter(([, name]) => normalized(name) === normalized(label));
      const short = shortHostLabel(label);
      const needsOwner = others.some(
        ([, name]) =>
          normalized(shortHostLabel(name)) === normalized(short) &&
          normalized(name) !== normalized(label),
      );
      let length = id.length > 8 ? 4 : id.length;
      while (
        length < id.length &&
        duplicates.some(([other]) => other.startsWith(id.slice(0, length)))
      )
        length++;
      const suffix = duplicates.length ? " · " + id.slice(0, length) : "";
      const fullSuffix = duplicates.length ? " · " + id.slice(0, Math.max(length, 8)) : "";
      return [id, { full: label + fullSuffix, short: (needsOwner ? label : short) + suffix }];
    }),
  );
}

/** The names a list's rows give these machines. */
export function shortMachineNames<Id extends string>(
  machines: readonly { readonly environmentId: Id; readonly label: string }[],
): Map<Id, string> {
  const names = machineNames(
    new Map(machines.map(({ environmentId, label }) => [environmentId, label])),
  );
  return new Map([...names].map(([id, { short }]) => [id, short]));
}
