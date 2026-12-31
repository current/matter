import type { AddonEntry, AddonListResponse } from "@t3tools/contracts/matterAddons";

export interface AddonBoardView {
  readonly addons: ReadonlyArray<AddonEntry> | null;
  /** Why the add-ons couldn't be read, while there are none to show. */
  readonly error: unknown;
  /** Where each switch still on its way was put. */
  readonly moving: ReadonlyMap<string, boolean>;
}

/** One machine's add-ons: their live status, and each switch on its own. */
export function createAddonBoard(host: {
  readonly load: () => Promise<AddonListResponse>;
  readonly save: (id: string, enabled: boolean) => Promise<AddonListResponse>;
}) {
  let view: AddonBoardView = { addons: null, error: null, moving: new Map() };
  const listeners = new Set<() => void>();
  let reading = false;
  let answers = 0;

  const update = (patch: Partial<AddonBoardView>) => {
    view = { ...view, ...patch };
    for (const listener of listeners) listener();
  };
  const move = (id: string, enabled: boolean | null) => {
    const moving = new Map(view.moving);
    if (enabled === null) moving.delete(id);
    else moving.set(id, enabled);
    return moving;
  };

  const read = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    const before = answers;
    const result = await host.load().then(
      ({ addons }) => ({ addons, error: null }),
      (error: unknown) => ({ addons: view.addons, error: view.addons === null ? error : null }),
    );
    reading = false;
    // A switch answered meanwhile, so this list may be from before it.
    if (before !== answers) return read();
    update(result);
  };

  return {
    view: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read,
    /** Rejects when the machine didn't take it; the switch is then back where it was. */
    set: async (id: string, enabled: boolean): Promise<void> => {
      const moves = view.moving.has(id);
      update({ moving: move(id, enabled) });
      // The one on its way sends the newest position once it has its answer.
      if (moves) return;
      try {
        for (;;) {
          const wanted = view.moving.get(id)!;
          const { addons } = await host.save(id, wanted);
          answers += 1;
          const mine = addons.find((entry) => entry.manifest.id === id);
          const merged = view.addons?.map((entry) =>
            entry.manifest.id === id ? (mine ?? entry) : entry,
          );
          const done = view.moving.get(id) === wanted;
          update({
            addons: merged ?? addons,
            ...(done ? { moving: move(id, null) } : {}),
          });
          if (done) break;
        }
      } catch (error) {
        update({ moving: move(id, null) });
        throw error;
      } finally {
        void read();
      }
    },
  };
}
