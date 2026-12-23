import { useState, type DragEvent } from "react";

type Edge = "before" | "after";

/**
 * Drag to reorder in a list. The dragged item dims, and the one it lands beside shows a line on
 * that edge (sidebar.css). `source` goes on what is picked up, `target` on what it lands beside.
 */
export function useMatterReorderDrag(
  type: string,
  onMove: (moved: string, target: string, edge: Edge) => void,
) {
  const [drag, setDrag] = useState<{
    readonly key: string;
    readonly over: string | null;
    readonly edge: Edge;
  } | null>(null);
  return (key: string, draggable: boolean) => ({
    source: {
      draggable,
      onDragStart: (event: DragEvent) => {
        if (!draggable) return;
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(type, key);
        setDrag({ key, over: null, edge: "before" });
      },
      onDragEnd: () => setDrag(null),
    },
    target: {
      "data-matter-reorder": "",
      "data-dragging": drag?.key === key ? "" : undefined,
      "data-drop": drag !== null && drag.over === key && drag.key !== key ? drag.edge : undefined,
      onDragOver: (event: DragEvent) => {
        if (drag === null || !event.dataTransfer.types.includes(type)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        const bounds = event.currentTarget.getBoundingClientRect();
        const edge = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
        if (drag.over !== key || drag.edge !== edge) setDrag({ ...drag, over: key, edge });
      },
      onDrop: (event: DragEvent) => {
        if (drag === null || !event.dataTransfer.types.includes(type)) return;
        event.preventDefault();
        setDrag(null);
        if (drag.key !== key) onMove(drag.key, key, drag.edge);
      },
    },
  });
}
