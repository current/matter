import { useGT } from "gt-react";
import {
  Component,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
} from "react";

import { toastManager } from "../components/ui/toast";
import { isChunkLoadError, loadOptionalChunk, trackRequiredChunkLoad } from "./chunkReloadGuard";

interface OnDemandProps {
  readonly fallback?: ReactNode;
  /** The code could not be fetched, so an owner that opened something can close it. */
  readonly onUnavailable?: (() => void) | undefined;
}

/**
 * A component whose code loads the first time it renders. Once loaded (or preloaded) it renders in
 * the same pass, so only the very first use can wait; `fallback` stands in meanwhile.
 *
 * If the code can't be fetched the app stays up and a toast offers a reload, since browsers keep a
 * failed import for the life of the page. `required` parts take the app's usual one reload instead.
 */
export function onDemand<P extends object>(
  load: () => Promise<ComponentType<P>>,
  { required = false }: { readonly required?: boolean } = {},
) {
  let ready: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  const request = () => {
    pending ??= (required ? trackRequiredChunkLoad(load) : loadOptionalChunk(load)).then(
      (component) => (ready = component),
      (error: unknown) => {
        pending = null;
        throw error;
      },
    );
    return pending;
  };
  // Held in state rather than suspended: React keeps a revealed boundary back for up to 300 ms,
  // which a person feels on the first open of a dialog.
  function View({ fallback, props }: { readonly fallback: ReactNode; readonly props: P }) {
    const [Loaded, setLoaded] = useState<ComponentType<P> | null>(() => ready);
    const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
    // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches this component's code
    useEffect(() => {
      if (Loaded !== null) return;
      let live = true;
      request().then(
        (component) => live && setLoaded(() => component),
        (error: unknown) => live && setFailure({ error }),
      );
      return () => {
        live = false;
      };
    }, [Loaded]);
    if (failure !== null) throw failure.error;
    return Loaded === null ? fallback : <Loaded {...props} />;
  }
  function OnDemand({ fallback = null, onUnavailable, ...props }: P & OnDemandProps) {
    const view = <View fallback={fallback} props={props as unknown as P} />;
    return required ? (
      view
    ) : (
      <LoadBoundary fallback={fallback} onUnavailable={onUnavailable}>
        {view}
      </LoadBoundary>
    );
  }
  return Object.assign(OnDemand, {
    /** Resolves to whether the code is here. */
    preload: () =>
      ready === null
        ? request().then(
            () => true,
            () => false,
          )
        : Promise.resolve(true),
    /** Hands over a component a route has already loaded with its own chunk. */
    provide: (component: ComponentType<P>) => {
      ready = component;
    },
  });
}

class LoadBoundary extends Component<
  OnDemandProps & { readonly children: ReactNode },
  { readonly error: unknown }
> {
  override state: { readonly error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    if (!isChunkLoadError(this.state.error)) throw this.state.error;
    return (
      <>
        {this.props.fallback}
        <LoadFailedToast onUnavailable={this.props.onUnavailable} />
      </>
    );
  }
}

let failureToast: string | null = null;

function LoadFailedToast({ onUnavailable }: Pick<OnDemandProps, "onUnavailable">) {
  const gt = useGT();
  const title = gt`Couldn't load this part of Matter`;
  const description = gt`Check your connection, then reload.`;
  const reload = gt`Reload`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one toast stands in for whatever could not load
  useEffect(() => {
    if (failureToast !== null) toastManager.close(failureToast);
    failureToast = toastManager.add({
      type: "error",
      title,
      description,
      timeout: 0,
      data: { hideCopyButton: true },
      actionProps: { children: reload, onClick: () => window.location.reload() },
    });
  }, [title, description, reload]);
  const tellOwner = useEffectEvent(() => onUnavailable?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the owner closes what it opened, once
  useEffect(() => tellOwner(), []);
  return null;
}

/** True from the first time `wanted` is, so a dialog stays mounted to play its close. */
export function useOnceWanted(wanted: boolean) {
  const [seen, setSeen] = useState(wanted);
  if (wanted && !seen) setSeen(true);
  return seen || wanted;
}

/** `open`, but false for the first frame, so a dialog that mounts open still plays its entrance. */
export function useOpenAfterMount(open: boolean) {
  const [mounted, setMounted] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the dialog's entrance starts from a committed closed state
  useEffect(() => {
    const frame = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return open && mounted;
}

const idleListeners = new Set<() => void>();
let idle: "unscheduled" | "waiting" | "reached" = "unscheduled";

function subscribeToIdle(listener: () => void) {
  idleListeners.add(listener);
  if (idle === "unscheduled") {
    idle = "waiting";
    const reach = () => {
      idle = "reached";
      for (const notify of idleListeners) notify();
    };
    // Safari has no requestIdleCallback.
    if (typeof requestIdleCallback === "undefined") setTimeout(reach, 300);
    else requestIdleCallback(reach, { timeout: 1_500 });
  }
  return () => {
    idleListeners.delete(listener);
  };
}

/**
 * Loads an on-demand part once the browser is idle after the first screen, and says when it is
 * here. A failed load is left for the first use to report.
 */
export function useLoadedAfterFirstScreen(part: { preload: () => Promise<boolean> }) {
  const afterFirstScreen = useSyncExternalStore(
    subscribeToIdle,
    () => idle === "reached",
    () => false,
  );
  const [loaded, setLoaded] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches code in the background
  useEffect(() => {
    if (!afterFirstScreen) return;
    let live = true;
    void part.preload().then((ready) => live && ready && setLoaded(true));
    return () => {
      live = false;
    };
  }, [afterFirstScreen, part]);
  return loaded;
}
