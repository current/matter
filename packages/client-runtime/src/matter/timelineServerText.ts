import { rebrandMachineServerText } from "../../../../matter/machineCopy.ts";

/**
 * Rebrands server-emitted timeline copy (notifications, system notices, errors) at display time so
 * both newly emitted and persisted SQLite history rows show "Matter" and "machine" while agents and
 * logs keep the server's words.
 */
export function rebrandTimelineServerText(text: string): string {
  const shown = rebrandMachineServerText(text);
  if (!shown.includes("T3")) return shown;
  return shown
    .replace(/\bT3(\s+)Connect\b/g, "Matter$1Connect")
    .replace(/\bT3\s+Code(?! for GitHub)/g, "Matter")
    .replace(/\bT3(\s+)Chat\b/g, "Matter$1Chat")
    .replace(/\bT3(\s+)Tools([’'])/g, "Matter$2s")
    .replace(/\bT3(\s+)Tools\b/g, "Matter")
    .replace(/\bT3([’'])s\b/g, "Matter$1s")
    .replace(
      /\bT3(\s+)(Accounts?|accounts?|team|threads?|[Ss]erver|home|desktop|tools?|process|environments?|runtime|backend|worktree|relay|could not|couldn['’]t|cannot|can['’]t)\b/g,
      "Matter$1$2",
    )
    .replace(
      /\b(Open|Start|Restart|in|from|run)(\s+)T3\b(?!(?:\s*(?:Code|Connect|Chat|Account|account|team|Tools|thread|desktop|home|process|tool|[Ss]erver|environment|runtime|backend|worktree|relay)\b)|['’.]|-)/g,
      "$1$2Matter",
    );
}
