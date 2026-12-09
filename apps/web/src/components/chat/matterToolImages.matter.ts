import type { ViewedImage } from "@t3tools/client-runtime/work-log/presentation";
import { createContext, type ReactNode } from "react";

/**
 * Draws a tool group's screenshots for a timeline with no environment thread behind it (an Aside
 * chat), whose images live behind its own routes rather than the environment's assets.
 */
export const MatterToolImagesContext = createContext<
  ((images: ReadonlyArray<ViewedImage>) => ReactNode) | null
>(null);
