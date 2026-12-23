import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { createContext } from "react";

export const ArtifactOwnerContext = createContext<{
  threadRef: ScopedThreadRef;
  projectId: ProjectId | null;
  returnToChat: () => void;
} | null>(null);
