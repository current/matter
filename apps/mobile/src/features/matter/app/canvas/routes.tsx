import type { NativeStackNavigationOptions } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";

import { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import {
  pageOptions,
  rootPageOptions,
  sheetOptions,
  useLargeTitle,
} from "../navigation/matterScreenOptions";
import { CanvasScreen } from "./CanvasScreen";
import { CommentSheetScreen } from "./CommentSheetScreen";
import { CommentsScreen } from "./CommentsScreen";
import { FrameScreen } from "./FrameScreen";
import { WorkScreen } from "./WorkScreen";
import { pageSlideLayout } from "../navigation/PageSlideLayout";

export type CanvasWorkParams = {
  readonly environmentId: string;
  readonly workId: string;
  readonly title: string;
};
export type CanvasFrameParams = CanvasWorkParams & {
  readonly pageId: string;
  readonly frameId: string;
  readonly frameTitle: string;
};
export type CanvasCommentsParams = CanvasWorkParams & {
  /** Only this frame's threads. */
  readonly frameId?: string;
  readonly frameTitle?: string;
};
export type CanvasCommentParams =
  | (CanvasWorkParams & {
      readonly kind: "thread";
      readonly pageId: string;
      readonly threadId: string;
    })
  | (CanvasWorkParams & {
      readonly kind: "new";
      readonly pageId: string;
      readonly frameId: string;
      readonly x: number;
      readonly y: number;
    });

export type MatterCanvasStackParamList = {
  Canvas: undefined;
  CanvasWork: CanvasWorkParams;
  CanvasFrame: CanvasFrameParams;
  CanvasComments: CanvasCommentsParams;
  /** A form sheet: one comment thread, or a new comment on a frame. */
  CanvasComment: CanvasCommentParams;
};

const CanvasStack = createV5StackNavigator<MatterCanvasStackParamList>();

/** The Canvas section's stack: works, a work's frames, a frame, its comments. */
export function MatterCanvasTab() {
  const gt = useGT();
  const large = useLargeTitle();
  return (
    <CanvasStack.Navigator screenLayout={pageSlideLayout}>
      <CanvasStack.Screen
        name="Canvas"
        component={CanvasScreen}
        options={rootPageOptions(gt`Canvas`, large)}
      />
      <CanvasStack.Screen
        name="CanvasWork"
        component={WorkScreen}
        options={({ route }) => rootPageOptions(route.params.title, large)}
      />
      <CanvasStack.Screen
        name="CanvasFrame"
        component={FrameScreen}
        options={({ route }) => pageOptions(route.params.frameTitle, false)}
      />
      <CanvasStack.Screen
        name="CanvasComments"
        component={CommentsScreen}
        options={pageOptions(gt({ context: "title of a design's comment list" })`Comments`)}
      />
      <CanvasStack.Screen
        name="CanvasComment"
        component={CommentSheetScreen}
        options={({ route }) => {
          const options = sheetOptions(
            route.params.kind === "new"
              ? gt`New Comment`
              : gt({ context: "title of one design comment thread" })`Comment`,
          );
          // A new comment's field takes the keyboard at once, and a thread's reply field sits
          // under its messages, which the medium detent would cut off.
          return { ...options, sheetAllowedDetents: [1] } as NativeStackNavigationOptions;
        }}
      />
    </CanvasStack.Navigator>
  );
}
