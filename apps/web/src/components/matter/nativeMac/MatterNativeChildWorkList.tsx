import type { OrchestrationV2NativeChildWork } from "@t3tools/contracts/orchestrationV2";
import { T, useGT } from "gt-react";

import { buildNativeChildActivityItems } from "../../chat/nativeChildWork.logic";
import { NativeChildActivityRow } from "../../chat/NativeChildWorkTimeline";
import { WorkLogList } from "../../chat/WorkLog";

/** Tests keep upstream's raw step list. */
export const MATTER_NATIVE_CHILD_WORK = import.meta.env.MODE !== "test";

/**
 * The Subagent work dialog's body: each child as a grouped inset list, its prompt heading the
 * group and its steps as the same work rows the inline feed draws, instead of raw step enums and
 * tool-call JSON.
 */
export function MatterNativeChildWorkList(props: {
  readonly items: ReadonlyArray<OrchestrationV2NativeChildWork>;
}) {
  return props.items.map((child) => <MatterNativeChild key={child.conversationId} child={child} />);
}

function MatterNativeChild(props: { readonly child: OrchestrationV2NativeChildWork }) {
  const { child } = props;
  const gt = useGT();
  const role = child.role || gt`Subagent`;
  const items = child.steps === null ? null : buildNativeChildActivityItems(child.steps);
  return (
    <section aria-label={role} data-matter-child-work>
      <h3 data-matter-child-work-label>{role}</h3>
      <div data-matter-child-work-group>
        {child.prompt.trim().length > 0 ? (
          <p data-matter-child-work-prompt>{child.prompt}</p>
        ) : null}
        {child.truncated ? (
          <p data-matter-child-work-note>
            <T>Earlier steps are not shown.</T>
          </p>
        ) : null}
        {items === null || items.length === 0 ? (
          <p data-matter-child-work-note>
            <T>No transcript yet.</T>
          </p>
        ) : (
          <div data-matter-child-work-rows>
            <WorkLogList>
              {items.map((item) => (
                <NativeChildActivityRow key={item.id} item={item} />
              ))}
            </WorkLogList>
          </div>
        )}
      </div>
    </section>
  );
}
