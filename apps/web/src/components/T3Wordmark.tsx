import { MATTER_MARK_PATH, MATTER_MARK_VIEW_BOX } from "@t3tools/shared/matterMark";
import type { SVGProps } from "react";

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox={MATTER_MARK_VIEW_BOX} xmlns="http://www.w3.org/2000/svg">
      <path fill="currentColor" fillRule="evenodd" d={MATTER_MARK_PATH} />
    </svg>
  );
}
