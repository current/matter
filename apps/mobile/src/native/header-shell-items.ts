import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { createContext } from "react";

/**
 * A shell's own actions, added to the bar of each page under it (sheets and modals keep their
 * own): Matter's sidebar toggle on a stack's first page, and Search and New chat in the toolbar,
 * while its pages' bars sit in the iPhone Duo's vertical bar.
 */
export interface ShellBarItems {
  readonly leading: ReadonlyArray<NativeStackHeaderItem>;
  readonly toolbar: ReadonlyArray<NativeStackHeaderItem>;
  /** A pushed page's Back sits on the Duo's tabletop deck, so its bar draws none. */
  readonly backOnDeck: boolean;
}

export const ShellBarItemsContext = createContext<ShellBarItems | null>(null);
