import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import { useState } from "react";
import { createStore, useStore } from "zustand";

import type { ArtifactDraft } from "./matterBotArtifactsApi";

export interface ArtifactEdit extends ArtifactDraft {
  kind: MatterBotArtifact["kind"];
  base: Pick<MatterBotArtifact, "id" | "updatedAt" | "version" | "botReadOnly"> | null;
  issue?: "conflict" | "not_found";
}

// Only dirty editors survive navigation. Keep oversize pastes local to the mounted editor.
const MAX_DRAFTS = 16;
const MAX_CHARACTERS = 512 * 1024;
const createEditor = () => createStore<ArtifactEdit | null>(() => null);
const editors = new Map<string, ReturnType<typeof createEditor>>();

export function useArtifactDraft(scope: string | null) {
  const [editor] = useState(() => (scope && editors.get(scope)) || createEditor());
  const draft = useStore(editor);
  const setDraft = (next: ArtifactEdit | null) => {
    // A save started before reconnect must not clear edits made after the remount.
    if (editor.getState() !== draft) return;
    editor.setState(next, true);
    if (!scope) return;
    if (editors.get(scope) === editor) editors.delete(scope);
    if (!next || next.content.length > MAX_CHARACTERS) return;
    editors.set(scope, editor);
    if (editors.size > MAX_DRAFTS) editors.delete(editors.keys().next().value!);
  };
  return {
    draft,
    setDraft,
    canResume: !!scope && !!draft && draft.content.length <= MAX_CHARACTERS,
  };
}
