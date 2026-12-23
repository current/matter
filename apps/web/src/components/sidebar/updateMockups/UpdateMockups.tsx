/* oxlint-disable t3code/no-untranslated-copy, shadcn/no-unknown-classes, shadcn/no-restyle -- a mockup that never ships */
// Throwaway: three designs for the update dialog, opened with ?update=a|b|c. Nothing here updates
// anything; `&state=ready|alone|updating|waiting|done` picks a moment and `&bar=0` hides the bar.
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import dark from "../../../../../../assets/matter/dark-192.png";
import darkQuartz from "../../../../../../assets/matter/dark-quartz-192.png";
import light from "../../../../../../assets/matter/light-192.png";
import lightInk from "../../../../../../assets/matter/light-ink-192.png";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { MatterSmoothHeight } from "../../chat/MatterSmoothHeight.matter";
import { Button } from "../../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../../ui/dialog";
import { ScrollArea } from "../../ui/scroll-area";
import { Spinner } from "../../ui/spinner";
import { useMatterTimelineGrouping } from "../matter/matterSidebarStore";
import foldDark from "./pictures/fold-dark.webp";
import foldLight from "./pictures/fold-light.webp";
import machineDark from "./pictures/machine-dark.webp";
import machineLight from "./pictures/machine-light.webp";
import projectDark from "./pictures/project-dark.webp";
import projectLight from "./pictures/project-light.webp";
import statusDark from "./pictures/status-dark.webp";
import statusLight from "./pictures/status-light.webp";
import waveDark from "./pictures/wave-dark.webp";
import waveLight from "./pictures/wave-light.webp";
import "./update-mockups.css";

type Variant = "a" | "b" | "c";
type Stage = "ready" | "updating" | "waiting" | "done" | "read";

const VERSION = "0.1.18-nightly.20261223.668302";
const RELEASES = "https://github.com/current/matter/releases";
const CHATS = ["Write the import tests", "Tidy the exports", "Fix the scroll pill"];

const MAC = [
  "Long chats no longer go blank while you scroll up",
  "Switching chats is quicker",
  "Failed steps fold with the rest again",
  "Voice Mode can show Matter’s own wave",
];
const IPHONE = [
  "Chats on iPhone Duo stay put when you fold, turn or close the sidebar",
  "Voice Mode shows what was said in the chat",
  "Bots stay connected",
];
const GROUPS = "Group the sidebar by project, status or machine";

const ICONS = { dark, "dark-quartz": darkQuartz, light, "light-ink": lightInk };

/** The icon this Mac shows in the Dock; the browser has none to ask for. */
function AppIcon({ size }: { readonly size: number }) {
  const [icon, setIcon] = useState<keyof typeof ICONS>("dark");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads a macOS preference
  useEffect(() => {
    void window.desktopBridge?.dockIcon?.().then(setIcon, () => undefined);
  }, []);
  return <img src={ICONS[icon]} alt="" width={size} height={size} className="um-icon" />;
}

interface Machine {
  readonly name: string;
  readonly gets: string;
  readonly at: (seconds: number) => {
    readonly says: string;
    readonly percent?: number;
    readonly state: "waiting" | "working" | "done";
  };
}

const provider = (names: ReadonlyArray<string>, each: number): Machine["at"] => {
  return (seconds) => {
    const name = names[Math.floor(seconds / each)];
    return name === undefined
      ? { says: "Up to date", state: "done" }
      : { says: `Updating ${name}`, state: "working" };
  };
};

const thisMac = (others: number): Machine => ({
  name: "This Mac",
  gets: "Matter",
  at: (seconds) => {
    if (seconds < 7) {
      const percent = Math.min(99, Math.round((seconds / 7) * 100));
      return { says: `Downloading ${percent}%`, percent, state: "working" };
    }
    return seconds < others
      ? { says: "Restarts when the others are done", state: "waiting" }
      : { says: "Restarting", state: "working" };
  },
});

const MACHINES: ReadonlyArray<Machine> = [
  thisMac(10),
  { name: "Devbox", gets: "Codex and Claude", at: provider(["Codex", "Claude"], 5) },
  { name: "Mac mini", gets: "Antigravity", at: provider(["Antigravity"], 3) },
];
const ALONE: ReadonlyArray<Machine> = [thisMac(0)];
const FROZEN_AT = 4.6;

interface Run {
  readonly stage: Stage;
  readonly alone: boolean;
  readonly seconds: number;
  readonly machines: ReadonlyArray<Machine>;
  readonly chatsDone: number;
  readonly start: () => void;
  readonly wait: () => void;
  readonly back: () => void;
  readonly close: () => void;
  readonly read: () => void;
}

function Picture({
  dark: darkSrc,
  light: lightSrc,
  alt,
}: {
  readonly dark: string;
  readonly light: string;
  readonly alt: string;
}) {
  return (
    <>
      <img src={darkSrc} alt={alt} className="um-dark" draggable={false} />
      <img src={lightSrc} alt={alt} className="um-light" draggable={false} />
    </>
  );
}

function GroupsPicture() {
  return (
    <div className="um-groups">
      <figure>
        <figcaption>Project</figcaption>
        <Picture dark={projectDark} light={projectLight} alt="The sidebar grouped by project" />
      </figure>
      <figure>
        <figcaption>Status</figcaption>
        <Picture dark={statusDark} light={statusLight} alt="The sidebar grouped by status" />
      </figure>
      <figure>
        <figcaption>Machine</figcaption>
        <Picture dark={machineDark} light={machineLight} alt="The sidebar grouped by machine" />
      </figure>
    </div>
  );
}

function Changes({ all = false }: { readonly all?: boolean }) {
  return (
    <div className="um-changes">
      <section>
        <h3>Mac</h3>
        <ul>
          {(all ? [GROUPS, ...MAC] : MAC).map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </section>
      <section>
        <h3>iPhone</h3>
        <ul>
          {IPHONE.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Release() {
  return (
    <p className="um-release">
      <span>Version {VERSION}</span>
      <a href={RELEASES} target="_blank" rel="noreferrer">
        All releases
        <ArrowUpRightIcon aria-hidden />
      </a>
    </p>
  );
}

function StateMark({ now }: { readonly now: ReturnType<Machine["at"]> }) {
  if (now.state === "done") return <CheckIcon aria-hidden className="um-mark um-done" />;
  if (now.state === "waiting") return <span aria-hidden className="um-mark um-idle" />;
  if (now.percent === undefined)
    return <Spinner aria-hidden className="um-mark" role={undefined} />;
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="um-mark um-ring">
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="6" pathLength="100" strokeDasharray={`${now.percent} 100`} />
    </svg>
  );
}

function MachineRows({ run }: { readonly run: Run }) {
  return (
    <ul className="um-rows" aria-label="Machines">
      {run.machines.map((machine) => {
        const now = machine.at(run.seconds);
        return (
          <li key={machine.name}>
            {run.stage === "updating" ? <StateMark now={now} /> : null}
            <span className="um-name">{machine.name}</span>
            <span className="um-says">
              {run.stage === "updating"
                ? now.says
                : machine.name === "This Mac" && !run.alone
                  ? "Matter, restarts last"
                  : machine.gets}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Says each machine's end once; the rows themselves would read out every percent. */
function Announce({ run }: { readonly run: Run }) {
  const done = run.machines.filter((machine) => machine.at(run.seconds).state === "done").length;
  return (
    <p role="status" className="sr-only">
      {run.stage === "updating"
        ? `Updating. ${done} of ${run.machines.length} machines up to date.`
        : run.stage === "waiting"
          ? `Waiting. ${run.chatsDone} of ${CHATS.length} chats finished.`
          : ""}
    </p>
  );
}

interface SheetProps {
  readonly run: Run;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
}

function SheetA({ run, titleRef }: SheetProps) {
  const [open, setOpen] = useState(false);
  const detail = useId();
  const updating = run.stage === "updating";
  return (
    <>
      <ScrollArea scrollFade className="um-a-body">
        <GroupsPicture />
        <header className="um-a-head">
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {GROUPS}
          </DialogTitle>
          <DialogDescription>
            Pick one from the view menu above your chats. Each device keeps its own.
          </DialogDescription>
        </header>
        <Changes />
      </ScrollArea>
      <footer className="um-a-foot">
        <MatterSmoothHeight>
          {updating ? (
            <MachineRows run={run} />
          ) : (
            <div className="um-a-facts">
              {run.alone ? (
                <p>No chats are running. Matter closes and opens again.</p>
              ) : (
                <>
                  <p>
                    <strong>3 chats are running on this Mac.</strong> The restart stops them, and
                    you can resume each one afterwards.
                  </p>
                </>
              )}
              <button
                type="button"
                className="um-more"
                aria-expanded={open}
                aria-controls={detail}
                onClick={() => setOpen(!open)}
              >
                {run.alone
                  ? "About this update"
                  : "Also updates Codex, Claude and Antigravity on 2 other machines"}
                <ChevronRightIcon aria-hidden />
              </button>
              <div id={detail} hidden={!open} className="um-a-detail">
                {run.alone ? null : <MachineRows run={run} />}
                <Release />
              </div>
            </div>
          )}
        </MatterSmoothHeight>
        <div className="um-buttons">
          {updating ? (
            <Button variant="outline" onClick={run.close}>
              Hide
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={run.close}>
                Later
              </Button>
              <Button onClick={run.start}>Update Matter</Button>
            </>
          )}
        </div>
      </footer>
    </>
  );
}

interface Note {
  readonly when: string;
  readonly title: string;
  readonly body: ReactNode;
}

const NOTES: ReadonlyArray<Note> = [
  {
    when: "Today, 6:57 PM",
    title: "Failed steps fold with the rest again",
    body: (
      <>
        <p>
          A step that failed no longer keeps a row of its own. The folded line counts it in red, and
          a click opens every step.
        </p>
        <div className="um-picture">
          <Picture
            dark={foldDark}
            light={foldLight}
            alt="A folded line in a chat: 1 agent failed, 1 command failed, 1 agent finished"
          />
        </div>
        <h4>iPhone</h4>
        <ul>
          {IPHONE.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      </>
    ),
  },
  {
    when: "Today, 4:48 PM",
    title: "Matter has its own voice wave",
    body: (
      <>
        <p>
          It moves with your voice while you talk and with the answer while Matter speaks. Pick Wave
          in Settings, under Voice.
        </p>
        <div className="um-picture">
          <Picture
            dark={waveDark}
            light={waveLight}
            alt="The voice wave above the message field while Matter listens"
          />
        </div>
      </>
    ),
  },
  {
    when: "Today, 4:26 PM",
    title: GROUPS,
    body: (
      <>
        <p>Pick one from the view menu above your chats. Each device keeps its own.</p>
        <div className="um-picture">
          <GroupsPicture />
        </div>
        <h4>Also in this update</h4>
        <ul>
          <li>Long chats no longer go blank while you scroll up</li>
        </ul>
      </>
    ),
  },
  {
    when: "Today, 3:40 PM",
    title: "Switching chats is quicker",
    body: (
      <p>Matter used to draw the page about thirteen times to open a chat. Now it takes two.</p>
    ),
  },
];

function SheetB({ run, titleRef }: SheetProps) {
  const [selected, setSelected] = useState(0);
  const [reading, setReading] = useState(false);
  const [about, setAbout] = useState(false);
  const id = useId();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const noteTitle = useRef<HTMLHeadingElement>(null);
  const note = NOTES[selected]!;
  const updating = run.stage === "updating";
  const move = (event: KeyboardEvent) => {
    const last = NOTES.length - 1;
    const to =
      event.key === "ArrowDown"
        ? Math.min(last, selected + 1)
        : event.key === "ArrowUp"
          ? Math.max(0, selected - 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (to === null) return;
    event.preventDefault();
    setSelected(to);
    tabs.current[to]?.focus();
  };
  return (
    <>
      <div className="um-b-panes" data-reading={reading || undefined}>
        <div className="um-b-list">
          <DialogTitle ref={titleRef} tabIndex={-1}>
            What’s new in Matter
          </DialogTitle>
          <div role="tablist" aria-orientation="vertical" aria-label="Updates" onKeyDown={move}>
            {NOTES.map((entry, index) => (
              <button
                key={entry.when}
                ref={(element) => {
                  tabs.current[index] = element;
                }}
                type="button"
                role="tab"
                id={`${id}-tab-${index}`}
                aria-selected={index === selected}
                aria-controls={`${id}-note`}
                tabIndex={index === selected ? 0 : -1}
                onClick={() => {
                  setSelected(index);
                  setReading(true);
                }}
              >
                <span className="um-b-title">{entry.title}</span>
                <span className="um-b-when">{entry.when}</span>
                <ChevronRightIcon aria-hidden />
              </button>
            ))}
          </div>
        </div>
        <div className="um-b-note">
          <button type="button" className="um-b-back" onClick={() => setReading(false)}>
            <ChevronLeftIcon aria-hidden />
            What’s new
          </button>
          <ScrollArea scrollFade key={selected}>
            <article
              role="tabpanel"
              id={`${id}-note`}
              aria-labelledby={`${id}-tab-${selected}`}
              className="um-b-article"
            >
              <p className="um-b-when">{note.when}</p>
              <h3 ref={noteTitle}>{note.title}</h3>
              {note.body}
            </article>
          </ScrollArea>
        </div>
      </div>
      <footer className="um-b-foot">
        <div className="um-b-status">
          <ul className="um-b-machines" aria-label="Machines">
            {run.machines.map((machine) => {
              const now = machine.at(run.seconds);
              const mac = machine.name === "This Mac";
              return (
                <li key={machine.name}>
                  {updating ? <StateMark now={now} /> : null}
                  <div>
                    <span className="um-name">{machine.name}</span>
                    <span
                      className="um-says"
                      data-matters={mac && run.stage === "ready" && !run.alone ? "" : undefined}
                    >
                      {run.stage === "read"
                        ? "Up to date"
                        : updating
                          ? now.state === "waiting"
                            ? "Restarts last"
                            : now.says
                          : mac
                            ? run.alone
                              ? "No chats running"
                              : "Stops 3 running chats"
                            : machine.gets}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="um-more"
            aria-expanded={about}
            aria-controls={`${id}-about`}
            onClick={() => setAbout(!about)}
          >
            Details
            <ChevronRightIcon aria-hidden />
          </button>
        </div>
        <div className="um-buttons">
          {updating || run.stage === "read" ? (
            <Button variant="outline" onClick={run.close}>
              {updating ? "Hide" : "Close"}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={run.close}>
                Later
              </Button>
              <Button onClick={run.start}>Update Matter</Button>
            </>
          )}
        </div>
        <div id={`${id}-about`} hidden={!about} className="um-b-about">
          {run.alone || run.stage === "read" ? null : (
            <p>
              This Mac restarts after the others. The restart stops {CHATS[0]}, {CHATS[1]} and{" "}
              {CHATS[2]}; you can resume each one afterwards.
            </p>
          )}
          <Release />
        </div>
      </footer>
    </>
  );
}

const TOP_THREE = [GROUPS, MAC[0]!, MAC[1]!];

function SheetC({ run, titleRef }: SheetProps) {
  const [all, setAll] = useState(false);
  const detail = useId();
  const updating = run.stage === "updating";
  const waiting = run.stage === "waiting";
  return (
    <>
      <ScrollArea scrollFade className="um-c-body">
        <header className="um-c-head">
          <AppIcon size={64} />
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {updating
              ? "Updating Matter"
              : waiting
                ? "Matter will update when your chats finish"
                : "Matter is ready to update"}
          </DialogTitle>
          {run.stage === "ready" && !run.alone ? (
            <DialogDescription>
              Codex, Claude and Antigravity update on 2 other machines, too.
            </DialogDescription>
          ) : null}
        </header>
        <MatterSmoothHeight>
          {updating ? (
            <div className="um-c-block">
              <MachineRows run={run} />
            </div>
          ) : waiting ? (
            <div className="um-c-block">
              <ul className="um-rows" aria-label="Running chats">
                {CHATS.map((chat, index) => (
                  <li key={chat}>
                    {index < run.chatsDone ? (
                      <CheckIcon aria-hidden className="um-mark um-done" />
                    ) : (
                      <Spinner aria-hidden className="um-mark" role={undefined} />
                    )}
                    <span className="um-name">{chat}</span>
                    <span className="um-says">
                      {index < run.chatsDone ? "Finished" : "Running"}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="um-c-aside">
                You can keep working. Matter waits for anything you start meanwhile, too.
              </p>
            </div>
          ) : (
            <>
              <div className="um-c-news" id={detail}>
                {all ? (
                  <>
                    <Changes all />
                    <Release />
                  </>
                ) : (
                  <ul>
                    {TOP_THREE.map((change) => (
                      <li key={change}>{change}</li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="um-more"
                  aria-expanded={all}
                  aria-controls={detail}
                  onClick={() => setAll(!all)}
                >
                  {all ? "Show less" : "Everything new"}
                  <ChevronRightIcon aria-hidden />
                </button>
              </div>
            </>
          )}
        </MatterSmoothHeight>
      </ScrollArea>
      {run.stage !== "ready" || run.alone ? null : (
        <div className="um-c-ask">
          <p>
            <strong>3 chats are running</strong>
          </p>
          <ul>
            {CHATS.map((chat) => (
              <li key={chat}>{chat}</li>
            ))}
          </ul>
          <p>Updating now stops them. You can resume each one after the restart.</p>
        </div>
      )}
      <footer
        key={run.stage}
        className="um-c-foot"
        data-stack={run.stage === "ready" && !run.alone ? "" : undefined}
      >
        {updating ? (
          <Button variant="outline" onClick={run.close}>
            Hide
          </Button>
        ) : waiting ? (
          <>
            <Button variant="outline" onClick={run.back}>
              Don’t update
            </Button>
            <Button variant="outline" onClick={run.start}>
              Update now
            </Button>
          </>
        ) : run.alone ? (
          <>
            <Button variant="outline" onClick={run.close}>
              Later
            </Button>
            <Button onClick={run.start}>Update</Button>
          </>
        ) : (
          <>
            <Button onClick={run.wait}>Update when they finish</Button>
            <Button variant="outline" onClick={run.start}>
              Update now
            </Button>
            <Button variant="ghost" onClick={run.close}>
              Later
            </Button>
          </>
        )}
      </footer>
    </>
  );
}

function AfterCard({ variant, run }: { readonly variant: Variant; readonly run: Run }) {
  const [, setGrouping] = useMatterTimelineGrouping();
  const [all, setAll] = useState(false);
  const title = useId();
  return createPortal(
    <section className="um-after mk-pop" data-variant={variant} aria-labelledby={title}>
      {variant === "a" ? <GroupsPicture /> : null}
      <div className="um-after-head">
        {variant === "a" ? null : <AppIcon size={32} />}
        <div>
          <h2 id={title}>Matter is up to date</h2>
          {variant === "a" ? (
            <p>You can now group the sidebar by project, status or machine.</p>
          ) : null}
          {variant === "b" ? <p>4 updates since you last opened it.</p> : null}
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Dismiss"
          className="um-after-close"
          onClick={run.close}
        >
          <XIcon />
        </Button>
      </div>
      {variant === "c" ? (
        <div className="um-c-news">
          {all ? (
            <Changes all />
          ) : (
            <ul>
              {TOP_THREE.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="um-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show less" : "Everything new"}
            <ChevronRightIcon aria-hidden />
          </button>
        </div>
      ) : (
        <div className="um-after-act">
          {variant === "a" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setGrouping("project");
                run.close();
              }}
            >
              Group by project
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={run.read}>
              Read what’s new
            </Button>
          )}
        </div>
      )}
    </section>,
    document.body,
  );
}

const asVariant = (value: string | null): Variant => (value === "b" || value === "c" ? value : "a");

export function UpdateMockups({ search }: { readonly search: string }) {
  const params = new URLSearchParams(search);
  const asked = params.get("state");
  const [variant, setVariant] = useState<Variant>(() => asVariant(params.get("update")));
  const [alone, setAlone] = useState(asked === "alone");
  const [open, setOpen] = useState(true);
  const [stage, setStage] = useState<Stage>(
    asked === "updating" || asked === "waiting" || asked === "done" ? asked : "ready",
  );
  // A moment asked for in the address stands still; one reached with the buttons runs.
  const [live, setLive] = useState(false);
  const [seconds, setSeconds] = useState(FROZEN_AT);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const machines = alone ? ALONE : MACHINES;
  const chatsDone = live ? Math.min(3, Math.floor(seconds / 3)) : 1;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the pretend run's clock
  useEffect(() => {
    if (!live || (stage !== "updating" && stage !== "waiting")) return;
    const timer = setInterval(() => setSeconds((now) => now + 0.25), 250);
    return () => clearInterval(timer);
  }, [live, stage]);
  if (live && stage === "waiting" && seconds >= 10) {
    setSeconds(0);
    setStage("updating");
  }
  if (live && stage === "updating" && seconds >= (alone ? 9 : 12)) {
    setLive(false);
    setStage("done");
    setOpen(true);
  }

  const go = (next: Stage, running: boolean) => {
    // The pressed button goes away, so a second Enter must not reach whatever takes its place.
    titleRef.current?.focus();
    setSeconds(running ? 0 : FROZEN_AT);
    setLive(running);
    setStage(next);
    setOpen(true);
  };
  const run: Run = {
    stage,
    alone,
    seconds,
    machines,
    chatsDone,
    start: () => go("updating", true),
    wait: () => go("waiting", true),
    back: () => go("ready", false),
    close: () => setOpen(false),
    read: () => go("read", false),
  };
  const Sheet = variant === "a" ? SheetA : variant === "b" ? SheetB : SheetC;
  const view = stage === "read" ? "ready" : stage === "ready" && alone ? "alone" : stage;

  return (
    <>
      <Dialog
        open={open && stage !== "done"}
        onOpenChange={setOpen}
        modal="trap-focus"
        disablePointerDismissal
      >
        <DialogPopup
          key={variant}
          className="um-sheet"
          data-variant={variant}
          initialFocus={titleRef}
          showCloseButton={false}
        >
          <Announce run={run} />
          <Sheet run={run} titleRef={titleRef} />
        </DialogPopup>
      </Dialog>
      {open && stage === "done" ? <AfterCard variant={variant} run={run} /> : null}
      {params.get("bar") === "0"
        ? null
        : createPortal(
            <div className="um-bar mk-pop">
              <MatterSegmented
                label="Design"
                value={variant}
                onChange={(next: Variant) => {
                  setVariant(next);
                  setOpen(true);
                }}
                options={[
                  { value: "a", label: "A" },
                  { value: "b", label: "B" },
                  { value: "c", label: "C" },
                ]}
              />
              <MatterSegmented
                label="Moment"
                value={view}
                onChange={(next: string) => {
                  setAlone(next === "alone");
                  go(next === "alone" ? "ready" : (next as Stage), false);
                }}
                options={[
                  { value: "ready", label: "3 chats running" },
                  { value: "alone", label: "Nothing running" },
                  { value: "updating", label: "Updating" },
                  ...(variant === "c" ? [{ value: "waiting", label: "Waiting" }] : []),
                  { value: "done", label: "After restart" },
                ]}
              />
            </div>,
            document.body,
          )}
    </>
  );
}
