/** What the line over New Chat's card says: whole, shortened to `width`, or left out. */
export interface DraftContextPieces {
  readonly machine: { readonly text: string; readonly width: number } | null;
  readonly model: { readonly text: string; readonly width: number } | null;
  /** The project and the permission can't share a row, so the permission takes a second one. */
  readonly stacked: boolean;
}

/** Room on each side of the words, between them, and the up-down chevron's at the default size. */
export const DRAFT_CONTEXT_PADDING = 12;
export const DRAFT_CONTEXT_GAP = 4;
export const DRAFT_CONTEXT_CHEVRON = 10;
const FOOTNOTE = 13;
/** Fewer letters than this say nothing, so the piece goes instead. */
const SHORTEST = "· Abcdef…";

// Geist's advance widths in ems, rounded up, so words estimated to fit do.
function charWidth(char: string): number {
  if (/[\s.,:;'’|iIjl·]/u.test(char)) return 0.3;
  if (/[frt()\-/]/u.test(char)) return 0.42;
  if (/[mwMW@—…]/u.test(char)) return 0.9;
  if (/[A-Z0-9_&%+#]/u.test(char)) return 0.68;
  return char.charCodeAt(0) < 0x250 ? 0.59 : 1;
}

/** A footnote's width at `textScale`, on the wide side. */
export function draftContextTextWidth(text: string, textScale: number): number {
  let ems = 0;
  for (const char of text) ems += charWidth(char);
  return Math.ceil(ems * FOOTNOTE * textScale);
}

const MAC = "(?:MacBook|iMac|Mac)\\b";
const OWNER_FIRST = /^.{1,40}?(?:['’]s|s['’])\s+(?=\S)/u;
const OWNER_LAST = new RegExp(`^(${MAC}.*?)\\s+(?:de|von|van|di|do|da)\\s+\\S.*$`, "u");
const HOST_NAME = new RegExp(`^[\\p{L}]+s-(?=${MAC})`, "u");

/** macOS names a computer after its owner, whom nobody needs named on their own phone. */
export function machineWithoutOwner(name: string): string {
  if (HOST_NAME.test(name)) return name.replace(HOST_NAME, "").replaceAll("-", " ");
  return name.replace(OWNER_FIRST, "").replace(OWNER_LAST, "$1");
}

/**
 * Which machine the line names: none when only one can be meant (one is turned on here, or no
 * other has this project), and without its owner unless another machine then reads the same.
 */
export function draftContextMachine(input: {
  readonly machine: string | undefined;
  readonly others: ReadonlyArray<{ readonly name: string; readonly hasProject: boolean }>;
}): string | null {
  const { machine, others } = input;
  if (!machine || !others.some((other) => other.hasProject)) return null;
  const short = machineWithoutOwner(machine);
  return others.some((other) => machineWithoutOwner(other.name) === short) ? machine : short;
}

/**
 * Who gives way as the line runs out of room: first the machine is shortened, then the model, then
 * the model goes, then the machine. The project and the permission stay whole, on two rows if need
 * be: a project cut to "ma…" says nothing, and nobody should miss that a chat has full access.
 */
export function fitDraftContext(input: {
  readonly room: number;
  readonly textScale: number;
  readonly project: string;
  readonly machine: string | null;
  readonly access: string | null;
  readonly model: string | null;
}): DraftContextPieces {
  const width = (text: string) => draftContextTextWidth(text, input.textScale);
  const piece = (text: string | null) =>
    text === null ? 0 : width(`· ${text}`) + DRAFT_CONTEXT_GAP;
  let left =
    input.room -
    DRAFT_CONTEXT_PADDING * 2 -
    DRAFT_CONTEXT_GAP -
    DRAFT_CONTEXT_CHEVRON * input.textScale -
    width(input.project) -
    piece(input.access);
  const stacked = left < 0;
  if (stacked) return { machine: null, model: null, stacked };
  const least = width(SHORTEST) + DRAFT_CONTEXT_GAP;
  const machine = piece(input.machine);
  const model = piece(input.model);
  const machineLeast = Math.min(machine, least);
  const showsMachine = machine > 0 && machineLeast <= left;
  if (showsMachine) left -= machineLeast;
  const modelLeast = Math.min(model, least);
  const showsModel = model > 0 && modelLeast <= left;
  if (showsModel) left -= modelLeast;
  // What is left over goes to the model first, so the machine is the first to be shortened.
  const modelWidth = showsModel ? Math.min(model, modelLeast + left) : 0;
  if (showsModel) left -= modelWidth - modelLeast;
  const machineWidth = showsMachine ? Math.min(machine, machineLeast + left) : 0;
  return {
    machine: showsMachine
      ? { text: input.machine!, width: machineWidth - DRAFT_CONTEXT_GAP }
      : null,
    model: showsModel ? { text: input.model!, width: modelWidth - DRAFT_CONTEXT_GAP } : null,
    stacked,
  };
}
