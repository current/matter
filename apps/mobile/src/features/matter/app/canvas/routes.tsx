import type { ParamListBase } from "@react-navigation/native";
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

export type CanvasPagesParamList = {
  CanvasWork: CanvasWorkParams;
  CanvasFrame: CanvasFrameParams;
  CanvasComments: CanvasCommentsParams;
  /** A form sheet: one comment thread, or a new comment on a frame. */
  CanvasComment: CanvasCommentParams;
};

export type MatterCanvasStackParamList = {
  Canvas: undefined;
} & CanvasPagesParamList;

const CanvasStack = createV5StackNavigator<MatterCanvasStackParamList>();

/** A work, its frame viewer, and its comments, for any stack whose param list includes them. */
export function canvasPages<ParamList extends ParamListBase & CanvasPagesParamList>(
  Stack: ReturnType<typeof createV5StackNavigator<ParamList>>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return [
    <Stack.Screen
      key="CanvasWork"
      name="CanvasWork"
      component={WorkScreen}
      options={({ route }) =>
        rootPageOptions((route.params as CanvasWorkParams | undefined)?.title ?? "", large)
      }
    />,
    <Stack.Screen
      key="CanvasFrame"
      name="CanvasFrame"
      component={FrameScreen}
      options={({ route }) =>
        pageOptions((route.params as CanvasFrameParams | undefined)?.frameTitle ?? "", false)
      }
    />,
    <Stack.Screen
      key="CanvasComments"
      name="CanvasComments"
      component={CommentsScreen}
      options={pageOptions(gt({ context: "title of a design's comment list" })`Comments`)}
    />,
    <Stack.Screen
      key="CanvasComment"
      name="CanvasComment"
      component={CommentSheetScreen}
      options={({ route }) => {
        const commentParams = route.params as CanvasCommentParams | undefined;
        const options = sheetOptions(
          commentParams?.kind === "new"
            ? gt`New Comment`
            : gt({ context: "title of one design comment thread" })`Comment`,
        );
        // A new comment's field takes the keyboard at once, and a thread's reply field sits
        // under its messages, which the medium detent would cut off.
        return { ...options, sheetAllowedDetents: [1] } as NativeStackNavigationOptions;
      }}
    />,
  ];
}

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
      {canvasPages(CanvasStack, gt, large)}
    </CanvasStack.Navigator>
  );
}
