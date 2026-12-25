import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";

import { textEms } from "../ui/textEms";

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

/** A footnote's width at `textScale`, on the wide side. */
export function draftContextTextWidth(text: string, textScale: number): number {
  return Math.ceil(textEms(text) * FOOTNOTE * textScale);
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
  const short = shortHostLabel(machine);
  return others.some((other) => shortHostLabel(other.name) === short) ? machine : short;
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
