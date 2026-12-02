import type { ReactNode } from "react";
import { Platform, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { MOBILE_SHAPE } from "../../../lib/designTokens";
import { useMatterTextScale } from "./useMatterTextScale";

export interface MatterContentUnavailableProps {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
  readonly symbol?: AppSymbolName;
}

/**
 * iOS's ContentUnavailableView: a symbol over a centred title and detail. `plain` fills a screen;
 * `card` sits in a grouped list's group, borderless at the group radius.
 */
export function MatterContentUnavailable(props: MatterContentUnavailableProps) {
  const plain = props.variant === "plain";
  const scale = useMatterTextScale();
  const action =
    props.action ??
    (props.actionLabel && props.onAction ? (
      <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
    ) : null);
  const body = (
    <>
      {props.symbol ? (
        <View
          testID="matter-content-unavailable-symbol"
          className={plain ? "mb-4" : "mb-3"}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <SymbolView
            name={props.symbol}
            size={Math.round((plain ? 44 : 36) * scale)}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </View>
      ) : null}
      <Text
        accessibilityRole="header"
        textRole={plain ? "title" : "headline"}
        className="text-center font-t3-bold text-foreground"
      >
        {props.title}
      </Text>
      <Text
        textRole={plain ? "body" : "footnote"}
        className={cn(
          "mt-2 text-center font-sans text-foreground-muted",
          plain ? "leading-normal" : "leading-relaxed",
        )}
      >
        {props.detail}
      </Text>
      {action ? <View className={plain ? "mt-5" : "mt-4"}>{action}</View> : null}
    </>
  );

  if (plain) return <View className="items-center px-8 py-8">{body}</View>;
  return (
    <View
      className="items-center border-continuous bg-grouped-card p-6"
      style={{
        borderRadius:
          Platform.OS === "android" ? MOBILE_SHAPE.group.android : MOBILE_SHAPE.group.ios,
      }}
    >
      {body}
    </View>
  );
}
