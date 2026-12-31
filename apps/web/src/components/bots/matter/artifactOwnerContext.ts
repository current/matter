import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext } from "react";

export const ArtifactOwnerContext = createContext<{
  threadRef: ScopedThreadRef;
  projectId: ProjectId | null;
  returnToChat: () => void;
} | null>(null);
