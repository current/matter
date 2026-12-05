import type { ReactNode } from "react";

export interface SheetProps {
  readonly title: string;
  readonly children: ReactNode;
  readonly onClose: () => void;
  /** Blocks the close button and the swipe, such as while a submit is in flight. */
  readonly dismissDisabled?: boolean;
  /** iOS: Cancel leads the header and this commits from its trailing edge, in place of the close button. */
  readonly confirmAction?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  };
}
