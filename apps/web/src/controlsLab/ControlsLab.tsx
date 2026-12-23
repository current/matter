// THROWAWAY: the switcher (Current / A / B / C) and the control sheet.
/* oxlint-disable t3code/no-untranslated-copy, shadcn/no-unknown-classes -- never ships */
import { ArrowUpIcon, PlusIcon, SettingsIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import { Button, type ButtonSize, type ButtonVariant } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { I18nProvider } from "../i18n/I18nProvider";

const OPTIONS = { current: "Current", a: "A · Mac push", b: "B · Ink", c: "C · Block" } as const;
type Option = keyof typeof OPTIONS;
const NOTES: Record<Option, string> = {
  current: "T3 Code's button as it falls back today: 16 variants, 20 sizes.",
  a: "Matter's push button everywhere. White bezel, a hairline and a short shadow; the accent only on the one primary. Hover holds, press darkens.",
  b: "The mark's own ink. Near-black in light, near-white in dark; everything else is a tint of the page's ink. A theme tints the ink. Colour means state.",
  c: "A top and a front, lit from above like the cube. What stands up can be pressed; a quiet button is flush and rises under the pointer; a press drops the top onto its base.",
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
const ALL_SIZES: ReadonlyArray<readonly [ButtonSize, string]> = [
  ["micro", "20"],
  ["xs-pill", "20"],
  ["xs", "24"],
  ["compact", "28"],
  ["sm", "28"],
  ["sm-pill", "28"],
  ["sm-touch", "28"],
  ["default", "32"],
  ["multiline", "32+"],
  ["lg", "36"],
  ["xl", "40"],
];
const ICON_SIZES: ReadonlyArray<ButtonSize> = [
  "icon-tiny",
  "icon-micro",
  "icon-xs-pill",
  "icon-xs",
  "icon-sm",
  "icon-sm-pill",
  "icon",
  "icon-lg",
  "icon-xl",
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
        <h2>{option === "current" ? "Sizes: twenty" : "Sizes: four"}</h2>
        {option === "current" ? (
          <>
            <div className="cl-row">
              {ALL_SIZES.map(([size, px]) => (
                <div key={size} className="cl-item">
                  <Button size={size}>Open</Button>
                  <span className="cl-lab">
                    {size} {px}
                  </span>
                </div>
              ))}
            </div>
            <div className="cl-row" style={{ marginTop: 16 }}>
              {ICON_SIZES.map((size) => (
                <div key={size} className="cl-item">
                  <Button size={size} variant="outline" aria-label="Add">
                    <PlusIcon />
                  </Button>
                  <span className="cl-lab">{size}</span>
                </div>
              ))}
            </div>
          </>
        ) : (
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
        )}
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
