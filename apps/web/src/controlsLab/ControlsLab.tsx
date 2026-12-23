// THROWAWAY: the switcher (B / C / B + cube) and the control sheet.
/* oxlint-disable t3code/no-untranslated-copy, shadcn/no-unknown-classes -- never ships */
import { ArrowUpIcon, PlusIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { Button, type ButtonSize, type ButtonVariant } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { I18nProvider } from "../i18n/I18nProvider";

const OPTIONS = {
  b: "B · Ink",
  c: "C · Block",
  "b-cube": "B + cube spinner",
} as const;
type Option = keyof typeof OPTIONS;
const NOTES: Record<Option, string> = {
  b: "The mark's own ink. Near-black in light, near-white in dark; everything else is a tint of the page's ink. A theme tints the ink. Colour means state.",
  c: "A top and a front, lit from above like the cube. What stands up can be pressed; a quiet button is flush and rises under the pointer; a press drops the top onto its base.",
  "b-cube": "B's buttons with C's spinner: the Matter cube, turning a third at a time.",
};
const STATES = ["Rest", "Hover", "Pressed", "Focus", "Disabled", "Loading"] as const;
const KINDS: ReadonlyArray<readonly [string, ButtonVariant, string]> = [
  ["Primary", "default", "Continue"],
  ["Secondary", "outline", "Choose…"],
  ["Quiet", "ghost", "Show all"],
  ["Destructive", "destructive", "Delete"],
  ["Destructive, quiet", "destructive-outline", "Remove"],
  ["Link", "link", "Learn more"],
];
const SIZES: ReadonlyArray<readonly [string, ButtonSize, ButtonSize]> = [
  ["Mini 20", "micro", "icon-micro"],
  ["Small 24", "xs", "icon-xs"],
  ["Regular 28", "default", "icon-sm"],
  ["Large 36", "lg", "icon-lg"],
];

function Sheet({ option }: { readonly option: Option }) {
  const cell = (
    state: (typeof STATES)[number],
    variant: ButtonVariant,
    label: string,
    icon = false,
  ) => (
    <div key={state}>
      <Button
        variant={variant}
        size={icon ? "icon-sm" : "default"}
        data-force={state}
        disabled={state === "Disabled" || state === "Loading"}
        aria-label={icon ? label : undefined}
      >
        {state === "Loading" ? <Spinner /> : icon ? <SettingsIcon /> : null}
        {icon ? null : label}
      </Button>
    </div>
  );
  return (
    <div className="cl-sheet">
      <div className="cl-sheet-in">
        <h1>{OPTIONS[option]}</h1>
        <p className="cl-note">{NOTES[option]}</p>
        <h2>Kinds and states</h2>
        <div className="cl-grid">
          <span />
          {STATES.map((state) => (
            <span key={state} className="cl-h">
              {state}
            </span>
          ))}
          {KINDS.map(([name, variant, label]) => [
            <span key={name}>{name}</span>,
            ...STATES.map((state) => cell(state, variant, label)),
          ])}
          <span>Icon, quiet</span>
          {STATES.map((state) => cell(state, "ghost", "Settings", true))}
          <span>Icon, secondary</span>
          {STATES.map((state) => cell(state, "outline", "Settings", true))}
        </div>
        <h2>Sizes: four</h2>
        <div className="cl-row" style={{ gap: "16px 44px" }}>
          {SIZES.map(([name, size, icon]) => (
            <div key={size} className="cl-item">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Button size={size}>Open</Button>
                <Button size={size} variant="outline">
                  Open
                </Button>
                <Button size={icon} variant="outline" aria-label="Add">
                  <PlusIcon />
                </Button>
              </div>
              <span className="cl-lab">{name}</span>
            </div>
          ))}
        </div>
        <h2>Together</h2>
        <div className="cl-row" style={{ alignItems: "center", gap: 28 }}>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="ghost">Not now</Button>
            <Button variant="outline">Save draft</Button>
            <Button>
              <ArrowUpIcon /> Send
            </Button>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="outline">Cancel</Button>
            <Button variant="destructive">
              <Trash2Icon /> Delete chat
            </Button>
          </div>
          <span className="cl-spin">
            <Spinner />
          </span>
          <span className="cl-lab">Spinner at 28px</span>
        </div>
      </div>
    </div>
  );
}

function Lab({
  initial,
  onPick,
}: {
  readonly initial: string;
  readonly onPick: (value: string) => void;
}) {
  const [option, setOption] = useState(initial as Option);
  const [view, setView] = useState("");
  const pick = (next: Option) => {
    setOption(next);
    onPick(next);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the capture script drives this page by events
  useEffect(() => {
    const onView = (event: Event) => setView((event as CustomEvent<string>).detail);
    const onSet = (event: Event) => pick((event as CustomEvent<Option>).detail);
    addEventListener("controls-lab-view", onView);
    addEventListener("controls-lab", onSet);
    return () => {
      removeEventListener("controls-lab-view", onView);
      removeEventListener("controls-lab", onSet);
    };
  });
  return (
    <>
      {view === "sheet" ? <Sheet option={option} /> : null}
      {view === "themes" ? (
        <div className="cl-sheet">
          <div className="cl-theme">
            <Button>Continue</Button>
            <Button variant="outline">Choose…</Button>
            <Button variant="ghost">Show all</Button>
            <Button variant="destructive">Delete</Button>
            <Button variant="destructive-outline">Remove</Button>
            <Button variant="link">Learn more</Button>
          </div>
        </div>
      ) : null}
      <div className="cl-switch mk-seg" role="radiogroup" aria-label="Button option">
        {(Object.keys(OPTIONS) as Option[]).map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === option}
            onClick={() => pick(id)}
          >
            {OPTIONS[id]}
          </button>
        ))}
        <button
          type="button"
          role="radio"
          aria-checked={view === "sheet"}
          onClick={() => setView(view === "sheet" ? "" : "sheet")}
        >
          Sheet
        </button>
      </div>
    </>
  );
}

export function mountControlsLab(initial: string, onPick: (value: string) => void) {
  const host = document.createElement("div");
  document.body.append(host);
  createRoot(host).render(
    <I18nProvider>
      <Lab initial={initial} onPick={onPick} />
    </I18nProvider>,
  );
}
