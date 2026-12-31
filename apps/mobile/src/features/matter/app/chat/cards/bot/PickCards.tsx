// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { faviconUrlForOrigin } from "@t3tools/shared/favicon";
import { productIllustration } from "./productArt";
/* oxlint-disable react/no-array-index-key -- Card payload rows carry no ids; a new revision replaces the whole list. */
import {
  formatPrice,
  placeDirectionsUrl,
  priceLevelText,
  telUrl,
} from "@t3tools/client-runtime/matter/bot-cards";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotCardActions,
  type MatterBotCard,
  type MatterBotComparisonOption,
  type MatterBotImage,
  type MatterBotPlace,
  type MatterBotPlacePayload,
  type MatterBotProduct,
} from "@t3tools/contracts/matterBotCards";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState, type ReactNode } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { NativeScrollView } from "../../../../../../native/NativeScrollViewMarker";
import { actOnBotCard, useBotCard } from "../../../api/matterBotCards";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../../../navigation/matterRoutes";
import { errorHaptic, selectionHaptic, successHaptic, tapHaptic } from "../../../ui/haptics";
import { MButton } from "../../../ui/MButton";
import { MEmptyState } from "../../../ui/MEmptyState";
import { MMeasured } from "../../../ui/MMeasured";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import { useMatterTextScale } from "../../../../kit/useMatterTextScale";
import { MatterColors, useAccessibilityTextSize, useMatterTint } from "../../../ui/tokens";
import { useChatGround } from "../../chatColors";
import { CardRow, CardSeparator } from "../cardSurface";
import {
  CardButtons,
  CardField,
  CardActions,
  CardLinkButton,
  CardMeta,
  RemoteImage,
  StatusPill,
  type BotCardViewProps,
  keepTogether,
  META_SEPARATOR,
  MetaText,
} from "./botCardParts";
import { openCardUrl } from "./cardFiles";
import { hostOf, RatingLine } from "./ResultCards";

type Gt = ReturnType<typeof useGT>;

const picked = (gt: Gt) => gt({ context: "the option the user picked" })`Picked`;

/** The pick a card's result names, if the user made one. */
const pickedId = (card: MatterBotCard) =>
  card.result?.action === "submit" ? (card.result.ids?.[0] ?? null) : null;

function NoneOfThese(props: Pick<BotCardViewProps<"product">, "actions" | "busy" | "act">) {
  const gt = useGT();
  if (!props.actions.includes("submit") || !props.actions.includes("dismiss")) return null;
  return (
    <CardButtons
      buttons={[
        {
          key: "none",
          title: gt({ context: "button that declines to pick any option" })`None of These`,
          variant: "plain",
          disabled: props.busy !== null,
          loading: props.busy === "dismiss",
          onPress: () => void props.act({ action: "dismiss" }),
        },
      ]}
    />
  );
}

function PriceLine({ item }: { readonly item: MatterBotProduct }) {
  if (item.price === undefined) return null;
  return (
    <MText variant="subheadline" weight="600" tabular numberOfLines={1}>
      {formatPrice(item.price, item.currency)}
      {item.oldPrice !== undefined && item.oldPrice > item.price ? (
        <>
          {/* The gap stays outside the strike, which would otherwise join the two prices. */}
          {"\u2002"}
          <MText variant="footnote" color="secondaryInk" style={styles.struck}>
            {formatPrice(item.oldPrice, item.currency)}
          </MText>
        </>
      ) : null}
    </MText>
  );
}

// ── Products ───────────────────────────────────────────────────────────────────────────────────

/** Products found for the user, as rows or a carousel of tiles; each opens in full in a sheet. */
export function ProductCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"product">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const large = useAccessibilityTextSize();
  const { items, layout } = card.payload;
  const pickable = actions.includes("submit");
  const chosen = pickedId(card);
  const openItem = (id: string) => {
    tapHaptic();
    root.navigate("BotCardItem", {
      environmentId,
      botId: card.botId,
      cardId: card.id,
      itemId: id,
      canPick: pickable,
    });
  };
  const pickButton = (item: MatterBotProduct) =>
    pickable ? (
      <MButton
        size="small"
        variant="tinted"
        title={gt({ context: "button that picks this product" })`Pick`}
        accessibilityLabel={gt`Pick ${{ name: item.name }}`}
        disabled={busy !== null}
        loading={busy === "submit"}
        onPress={() => void act({ action: "submit", ids: [item.id] })}
      />
    ) : chosen === item.id ? (
      <StatusPill label={picked(gt)} tone="success" />
    ) : null;
  if (!large && (layout === "carousel" || (layout === undefined && items.length > 1)))
    return (
      <>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.bleed}
          contentContainerStyle={styles.carousel}
          decelerationRate="fast"
          snapToInterval={TILE + 10}
          snapToAlignment="start"
        >
          {items.map((item, index) => (
            <View key={item.id} style={styles.tile}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[
                  item.name,
                  item.price !== undefined ? formatPrice(item.price, item.currency) : null,
                  item.store,
                ]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() => openItem(item.id)}
                style={({ pressed }) => [{ gap: 8, opacity: pressed ? 0.7 : 1 }]}
              >
                <RemoteImage
                  url={item.imageUrl ?? item.images?.[0]}
                  illustration={productIllustration(item.isHotel, index)}
                  width={TILE}
                  height={item.isHotel ? 132 : TILE}
                  radius={16}
                  fallback="bag"
                  contentFit={item.isHotel ? "cover" : "contain"}
                />
                {item.inStock !== undefined ? (
                  <StatusPill
                    label={item.inStock ? gt`In stock` : gt`Out of stock`}
                    tone={item.inStock ? "success" : "neutral"}
                  />
                ) : null}
                <MText variant="headline" numberOfLines={2}>
                  {item.name}
                </MText>
                <PriceLine item={item} />
                {item.rating !== undefined ? (
                  <RatingLine value={item.rating} count={item.reviewCount} />
                ) : null}
                {item.store && !item.url ? (
                  <MText variant="caption1" color="secondaryInk" numberOfLines={1}>
                    {item.store}
                  </MText>
                ) : null}
              </Pressable>
              {item.url ? (
                <Pressable
                  accessibilityRole="link"
                  style={[styles.inline, { minHeight: 44 }]}
                  onPress={() => void openCardUrl(item.url!)}
                >
                  <RemoteImage
                    url={faviconUrlForOrigin(item.url) ?? undefined}
                    width={20}
                    height={20}
                    radius={5}
                    fallback="globe"
                  />
                  <MText
                    variant="footnote"
                    color="secondaryInk"
                    numberOfLines={1}
                    style={styles.flex}
                  >
                    {item.store ?? hostOf(item.url)}
                  </MText>
                  <MSymbol name="arrow.up.right" size={14} color="secondaryInk" />
                </Pressable>
              ) : null}
              {pickButton(item)}
            </View>
          ))}
        </ScrollView>
        <NoneOfThese actions={actions} busy={busy} act={act} />
      </>
    );
  return (
    <>
      <View>
        {items.map((item, index) => (
          <View key={item.id}>
            {index > 0 ? <CardSeparator inset={THUMB + 12} /> : null}
            <View style={large ? styles.itemRowStacked : styles.itemRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[
                  item.name,
                  item.price !== undefined ? formatPrice(item.price, item.currency) : null,
                  item.store,
                  item.note,
                ]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() => openItem(item.id)}
                style={({ pressed }) => [
                  large ? styles.itemPressStacked : styles.itemPress,
                  { opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <RemoteImage
                  url={item.imageUrl ?? item.images?.[0]}
                  illustration={productIllustration(item.isHotel, index)}
                  width={THUMB}
                  height={THUMB}
                  radius={10}
                  fallback="bag"
                  contentFit="cover"
                />
                <View style={styles.flex}>
                  <MText variant="subheadline" weight="600" numberOfLines={large ? 4 : 2}>
                    {item.name}
                  </MText>
                  <PriceLine item={item} />
                  <View style={styles.inline}>
                    {item.rating !== undefined ? (
                      <RatingLine value={item.rating} count={item.reviewCount} />
                    ) : null}
                    {item.store ? (
                      <MText
                        variant="footnote"
                        color="secondaryInk"
                        numberOfLines={1}
                        style={styles.flex}
                      >
                        {item.store}
                      </MText>
                    ) : null}
                  </View>
                  {item.note ? (
                    <MText variant="footnote" color="secondaryInk" numberOfLines={2}>
                      {item.note}
                    </MText>
                  ) : null}
                </View>
              </Pressable>
              {large ? (
                <View style={styles.accessoryStacked}>{pickButton(item)}</View>
              ) : (
                (pickButton(item) ?? (
                  <MSymbol
                    name="chevron.right"
                    size={13}
                    weight="semibold"
                    tintColor={MatterColors.tertiaryLabel}
                  />
                ))
              )}
            </View>
          </View>
        ))}
      </View>
      <NoneOfThese actions={actions} busy={busy} act={act} />
    </>
  );
}

const TILE = 208;
const THUMB = 64;

// ── Places ─────────────────────────────────────────────────────────────────────────────────────

function placeFacts(place: MatterBotPlacePayload, gt: Gt): string {
  return [
    place.category,
    place.priceText ?? (place.priceLevel ? priceLevelText(place.priceLevel) : null),
    place.openNow === undefined
      ? null
      : place.openNow
        ? gt({ context: "a business is open now" })`Open`
        : gt({ context: "a business is closed now" })`Closed`,
    place.openNote,
  ]
    .filter(Boolean)
    .map(keepTogether)
    .join(META_SEPARATOR);
}

/** One place as Maps' place card: photo, rating, open now, and the ways to reach it. */
export function PlaceCard({ card }: BotCardViewProps<"place">) {
  return <PlaceDetail place={card.payload} compact />;
}

function PlaceDetail({
  place,
  compact,
}: {
  readonly place: MatterBotPlacePayload;
  readonly compact: boolean;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const [allHours, setAllHours] = useState(!compact);
  const call = place.phone ? telUrl(place.phone) : null;
  const hours = place.hours ?? [];
  const shownHours = allHours ? hours : hours.slice(0, 2);
  return (
    <>
      {place.imageUrl ? (
        <RemoteImage
          url={place.imageUrl}
          width="100%"
          height={compact ? 150 : 200}
          radius={14}
          fallback="mappin.and.ellipse"
        />
      ) : null}
      <View style={styles.inline}>
        {place.rating !== undefined ? (
          <RatingLine value={place.rating} count={place.reviewCount} />
        ) : null}
        <MetaText style={styles.flex}>{placeFacts(place, gt)}</MetaText>
      </View>
      <CardActions
        actions={[
          {
            key: "a0",
            title: gt`Directions`,
            symbol: "car.fill",
            onPress: () => void openCardUrl(placeDirectionsUrl(place)),
          },
          call && {
            key: "a1",
            title: gt({ context: "button that phones this contact" })`Call`,
            symbol: "phone.fill",
            onPress: () => void openCardUrl(call),
          },
          place.website && {
            key: "a2",
            title: gt({ context: "a web site" })`Website`,
            symbol: "safari",
            onPress: () => void openCardUrl(place.website!),
          },
          place.menuUrl && {
            key: "a3",
            title: gt({ context: "button that opens a restaurant's menu" })`Menu`,
            symbol: "menucard",
            onPress: () => void openCardUrl(place.menuUrl!),
          },
          place.bookingUrl && {
            key: "a4",
            title: hostOf(place.bookingUrl),
            symbol: "calendar",
            onPress: () => void openCardUrl(place.bookingUrl!),
          },
        ]}
      />
      <View style={styles.fields}>
        {place.address ? (
          <CardField label={gt({ context: "a street address" })`Address`}>
            <MText variant="subheadline" selectable>
              {place.address}
            </MText>
          </CardField>
        ) : null}
        {place.phone ? (
          <CardField
            label={gt({ context: "a phone number" })`Phone`}
            onPress={call ? () => void openCardUrl(call) : undefined}
          >
            <MText
              variant="subheadline"
              style={call ? { color: tint, textDecorationLine: "underline" } : undefined}
            >
              {place.phone}
            </MText>
          </CardField>
        ) : null}
        {hours.length > 0 ? (
          <CardField label={gt({ context: "opening hours" })`Hours`}>
            {shownHours.map((row) => (
              <View key={row.days} style={styles.hoursRow}>
                <MText variant="subheadline" color="secondaryInk">
                  {row.days}
                </MText>
                <MText variant="subheadline">{row.hours}</MText>
              </View>
            ))}
            {hours.length > 2 && compact ? (
              <Pressable accessibilityRole="button" onPress={() => setAllHours((value) => !value)}>
                <MText variant="footnote" weight="600" style={{ color: tint }}>
                  {allHours ? gt`Fewer hours` : gt`All hours`}
                </MText>
              </Pressable>
            ) : null}
          </CardField>
        ) : null}
        {place.amenities && place.amenities.length > 0 && !compact ? (
          <CardField label={gt`Amenities`}>
            <MText variant="subheadline">{place.amenities.join(", ")}</MText>
          </CardField>
        ) : null}
      </View>
    </>
  );
}

/** Several places to compare, each opening as its own sheet. */
export function PlacesCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"places">) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const large = useAccessibilityTextSize();
  const pickable = actions.includes("submit");
  const chosen = pickedId(card);
  const placeAccessory = (place: MatterBotPlace, chevron: boolean) =>
    pickable ? (
      <MButton
        size="small"
        variant="tinted"
        title={gt({ context: "button that picks this place" })`Pick`}
        accessibilityLabel={gt`Pick ${{ name: place.name }}`}
        disabled={busy !== null}
        loading={busy === "submit"}
        onPress={() => void act({ action: "submit", ids: [place.id] })}
      />
    ) : chosen === place.id ? (
      <StatusPill label={picked(gt)} tone="success" />
    ) : chevron ? (
      <MSymbol
        name="chevron.right"
        size={13}
        weight="semibold"
        tintColor={MatterColors.tertiaryLabel}
      />
    ) : null;
  return (
    <>
      <View style={styles.places}>
        {card.payload.items.map((place) => (
          <View key={place.id} style={{ gap: 8 }}>
            <View style={[large ? styles.itemRowStacked : styles.itemRow, styles.place]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[place.name, placeFacts(place, gt), place.address]
                  .filter(Boolean)
                  .join(", ")}
                onPress={() => {
                  tapHaptic();
                  root.navigate("BotCardItem", {
                    environmentId,
                    botId: card.botId,
                    cardId: card.id,
                    itemId: place.id,
                    canPick: actions.includes("submit"),
                  });
                }}
                style={({ pressed }) => [
                  large ? styles.itemPressStacked : styles.itemPress,
                  { opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <RemoteImage
                  url={place.imageUrl}
                  width={76}
                  height={76}
                  radius={12}
                  fallback="mappin.and.ellipse"
                />
                <View style={styles.flex}>
                  <MText
                    variant="subheadline"
                    weight="500"
                    style={styles.placeTitle}
                    numberOfLines={large ? 4 : 2}
                  >
                    {place.name}
                  </MText>
                  {place.rating !== undefined ? (
                    <RatingLine value={place.rating} count={place.reviewCount} />
                  ) : null}
                  <MetaText variant="footnote">{placeFacts(place, gt)}</MetaText>
                </View>
              </Pressable>
              {large ? (
                <View style={styles.placeAction}>{placeAccessory(place, false)}</View>
              ) : (
                placeAccessory(place, true)
              )}
            </View>
            {place.address ? (
              <MText variant="subheadline" selectable>
                {place.address}
              </MText>
            ) : null}
            {place.hours?.map((row) => (
              <MText key={row.days + row.hours} variant="footnote" color="secondaryInk">
                {row.days} · {row.hours}
              </MText>
            ))}
            <CardActions
              actions={[
                {
                  key: "directions",
                  title: gt`Directions`,
                  symbol: "car.fill",
                  onPress: () => void openCardUrl(placeDirectionsUrl(place)),
                },
                place.website && {
                  key: "website",
                  title: gt({ context: "a web site" })`Website`,
                  symbol: "safari",
                  onPress: () => void openCardUrl(place.website!),
                },
              ]}
            />
          </View>
        ))}
      </View>
      <NoneOfThese actions={actions} busy={busy} act={act} />
    </>
  );
}

// ── Comparison ─────────────────────────────────────────────────────────────────────────────────

function comparisonValue(value: string | number | boolean | undefined, gt: Gt): string {
  if (value === undefined) return "–";
  if (typeof value === "boolean") return value ? gt`Yes` : gt`No`;
  return typeof value === "number" ? value.toLocaleString() : value;
}

/** Each block of a comparison column takes the tallest height its peers reach, so rows line up. */
function useAlignedHeights() {
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  return {
    measure: (key: string) => (size: { readonly height: number }) => {
      const height = Math.ceil(size.height);
      setHeights((known) => (height > (known[key] ?? 0) ? { ...known, [key]: height } : known));
    },
    height: (key: string) => (heights[key] ? { minHeight: heights[key] } : null),
  };
}

/** Options side by side: a column each that scrolls sideways, rows aligned across them. */
export function ComparisonCard({ card, actions, busy, act }: BotCardViewProps<"comparison">) {
  const gt = useGT();
  const tint = useMatterTint();
  const ground = useChatGround();
  const dark = useColorScheme() === "dark";
  const aligned = useAlignedHeights();
  const { width } = useWindowDimensions();
  const large = useAccessibilityTextSize();
  // Pros and cons marks grow with the text and sit centred on their first line (footnote, 18pt).
  const textScale = useMatterTextScale(4);
  const glyph = Math.min(textScale, 1.5);
  const bulletGlyph = { marginTop: Math.max(0, (18 * textScale - 14 * glyph) / 2) };
  const { options, rows, summary, recommendedId } = card.payload;
  const pickable = actions.includes("submit");
  const chosen = pickedId(card);
  const anyPros = options.some((option) => (option.pros?.length ?? 0) > 0);
  const anyCons = options.some((option) => (option.cons?.length ?? 0) > 0);
  const anyImage = options.some((option) => Boolean(option.imageUrl));
  const columnWidth = large
    ? Math.min(width - 80, 300)
    : options.length === 2
      ? Math.max(140, (Math.min(width, 700) - 92) / 2)
      : 170;
  const column = (option: MatterBotComparisonOption) => {
    const recommended = option.id === recommendedId;
    const isPicked = chosen === option.id;
    return (
      <View
        key={option.id}
        style={[
          styles.column,
          // On a dark card the chat's black ground would read as a hole; the next grey up lifts it.
          { width: columnWidth, backgroundColor: dark ? "#2C2C2E" : ground.hex },
          (recommended || isPicked) && { borderColor: tint, borderWidth: 1.5 },
        ]}
      >
        {option.imageUrl ? (
          <RemoteImage
            url={option.imageUrl}
            width="100%"
            height={90}
            radius={10}
            fallback="square.grid.2x2"
            contentFit="cover"
          />
        ) : anyImage ? (
          <View style={styles.imageSpace} />
        ) : null}
        <MMeasured onSize={aligned.measure("head")} style={aligned.height("head")}>
          {recommended ? (
            <MText variant="caption1" weight="700" style={{ color: tint }}>
              {gt`Recommended`}
            </MText>
          ) : null}
          <MText variant="headline">{option.name}</MText>
          {option.subtitle ? (
            <MText variant="footnote" color="secondaryInk">
              {option.subtitle}
            </MText>
          ) : null}
        </MMeasured>
        {(rows ?? []).map((row) => {
          const value = option.values?.[row.key];
          return (
            <MMeasured
              key={row.key}
              accessible
              accessibilityLabel={`${row.label}, ${comparisonValue(value, gt)}`}
              onSize={aligned.measure(`r:${row.key}`)}
              style={aligned.height(`r:${row.key}`)}
            >
              <MText variant="caption1" color="secondaryInk">
                {row.label}
              </MText>
              {typeof value === "boolean" ? (
                <MSymbol
                  name={value ? "checkmark.circle.fill" : "minus"}
                  size={16}
                  tintColor={value ? MatterColors.green : MatterColors.tertiaryLabel}
                />
              ) : (
                <MText variant="subheadline" weight="600">
                  {comparisonValue(value, gt)}
                </MText>
              )}
            </MMeasured>
          );
        })}
        {anyPros ? (
          <MMeasured
            onSize={aligned.measure("pros")}
            style={[styles.bullets, aligned.height("pros")]}
            accessibilityLabel={gt({ context: "advantages of an option" })`Pros`}
          >
            {(option.pros ?? []).map((pro) => (
              <View key={pro} style={styles.bullet}>
                <View style={bulletGlyph}>
                  <MSymbol
                    name="plus.circle.fill"
                    size={14 * glyph}
                    tintColor={MatterColors.green}
                  />
                </View>
                <MText variant="footnote" style={styles.flex}>
                  {pro}
                </MText>
              </View>
            ))}
          </MMeasured>
        ) : null}
        {anyCons ? (
          <MMeasured
            onSize={aligned.measure("cons")}
            style={[styles.bullets, aligned.height("cons")]}
            accessibilityLabel={gt({ context: "drawbacks of an option" })`Cons`}
          >
            {(option.cons ?? []).map((con) => (
              <View key={con} style={styles.bullet}>
                <View style={bulletGlyph}>
                  <MSymbol
                    name="minus.circle.fill"
                    size={14 * glyph}
                    tintColor={MatterColors.red}
                  />
                </View>
                <MText variant="footnote" style={styles.flex}>
                  {con}
                </MText>
              </View>
            ))}
          </MMeasured>
        ) : null}
        <View style={styles.columnFoot}>
          {option.url ? (
            <CardLinkButton
              title={hostOf(option.url)}
              symbol="arrow.up.right"
              onPress={() => void openCardUrl(option.url!)}
            />
          ) : null}
          {pickable ? (
            <MButton
              size="small"
              variant={recommended ? "filled" : "tinted"}
              title={gt({ context: "button that picks this option" })`Pick`}
              accessibilityLabel={gt`Pick ${{ name: option.name }}`}
              disabled={busy !== null}
              loading={busy === "submit"}
              onPress={() => void act({ action: "submit", ids: [option.id] })}
            />
          ) : isPicked ? (
            <StatusPill label={picked(gt)} tone="success" />
          ) : null}
        </View>
      </View>
    );
  };
  return (
    <>
      {summary ? <MText variant="subheadline">{summary}</MText> : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.columns}
      >
        {options.map(column)}
      </ScrollView>
      <NoneOfThese actions={actions} busy={busy} act={act} />
    </>
  );
}

// ── Detail sheet ───────────────────────────────────────────────────────────────────────────────

/** A product, a place or a picture of a card, in full, as its own sheet. */
export function BotCardItemSheet() {
  const gt = useGT();
  const { params } = useMatterRoute<MatterRootParamList, "BotCardItem">();
  const environmentId = params.environmentId as EnvironmentId;
  const { card, load } = useBotCard(environmentId, params.botId, params.cardId);
  if (!card)
    return (
      <View style={styles.page}>
        <MEmptyState
          symbol="rectangle.on.rectangle.slash"
          title={load === "loading" ? gt`Loading…` : gt`Unavailable`}
          page
        />
      </View>
    );
  if (card.kind === "images") return <ImagePager card={card} start={Number(params.itemId) || 0} />;
  if (card.kind === "product") {
    const item = card.payload.items.find((entry) => entry.id === params.itemId);
    if (item)
      return (
        <ProductSheet
          card={card}
          item={item}
          environmentId={environmentId}
          canPick={params.canPick === true}
        />
      );
  }
  if (card.kind === "places") {
    const place = card.payload.items.find((entry) => entry.id === params.itemId);
    if (place)
      return (
        <PlaceSheet
          card={card}
          place={place}
          environmentId={environmentId}
          canPick={params.canPick === true}
        />
      );
  }
  return (
    <View style={styles.page}>
      <MEmptyState symbol="rectangle.on.rectangle.slash" title={gt`Unavailable`} page />
    </View>
  );
}

/** The sheet's Pick, in its bar, for a card that still takes one. */
function useSheetPick(
  card: MatterBotCard,
  id: string,
  name: string,
  environmentId: EnvironmentId,
  canPick: boolean,
) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tint = useMatterTint();
  const [busy, setBusy] = useState(false);
  const can = canPick && matterBotCardActions(card).includes("submit");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Pick button lives in the native sheet header.
  useLayoutEffect(() => {
    navigation.setOptions({
      // The name leads the page as its heading, as the App Store's product pages do, so the bar stays bare.
      title: "",
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Done`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        can
          ? [
              {
                type: "button",
                label: gt({ context: "button that picks this option" })`Pick`,
                accessibilityLabel: gt`Pick ${{ name }}`,
                variant: "prominent",
                tintColor: tint,
                disabled: busy,
                onPress: async () => {
                  setBusy(true);
                  const outcome = await actOnBotCard(environmentId, card, {
                    action: "submit",
                    ids: [id],
                  });
                  setBusy(false);
                  if (outcome.kind === "ok") successHaptic();
                  else errorHaptic();
                },
              },
            ]
          : [],
    });
  }, [navigation, gt, can, busy, card, id, name, environmentId, tint]);
  return pickedId(card) === id;
}

function ProductSheet({
  card,
  item,
  environmentId,
  canPick,
}: {
  readonly card: MatterBotCard;
  readonly item: MatterBotProduct;
  readonly environmentId: EnvironmentId;
  readonly canPick: boolean;
}) {
  const gt = useGT();
  const isPicked = useSheetPick(card, item.id, item.name, environmentId, canPick);
  const { width, height } = useWindowDimensions();
  const images = [
    ...new Set(
      [item.imageUrl, ...(item.images ?? [])].filter((url): url is string => Boolean(url)),
    ),
  ];
  // A short window (the Duo held as a book) keeps the name and Pick under the pictures in view.
  const side = Math.min(width - 32, 420, Math.round(height * 0.45));
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={styles.page}
      contentContainerStyle={styles.sheetBody}
    >
      {images.length > 0 ? (
        <ScrollView
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={images.length > 1}
          style={[styles.gallery, { width: side, height: side }]}
          accessibilityLabel={gt`Pictures`}
        >
          {images.map((url, index) => (
            <RemoteImage
              key={url}
              url={url}
              width={side}
              height={side}
              radius={0}
              fallback="bag"
              contentFit="cover"
              alt={
                images.length > 1
                  ? gt`Picture ${{ number: index + 1 }} of ${{ count: images.length }}`
                  : item.name
              }
            />
          ))}
        </ScrollView>
      ) : null}
      <View style={styles.section}>
        <MText variant="title2" weight="700" accessibilityRole="header">
          {item.name}
        </MText>
        <PriceLine item={item} />
        <View style={styles.inline}>
          {item.rating !== undefined ? (
            <RatingLine value={item.rating} count={item.reviewCount} />
          ) : null}
          {item.store ? (
            <MText variant="footnote" color="secondaryInk">
              {item.store}
            </MText>
          ) : null}
        </View>
        {isPicked ? (
          <StatusPill
            label={gt({ context: "the product the user picked" })`Picked`}
            tone="success"
          />
        ) : null}
        {item.note ? (
          <MText variant="subheadline" color="secondaryInk">
            {item.note}
          </MText>
        ) : null}
        {item.description ? <MText variant="body">{item.description}</MText> : null}
      </View>
      {item.offers && item.offers.length > 0 ? (
        <Group title={gt`Where to buy`}>
          {item.offers.map((offer, index) => (
            <View key={`${offer.seller}-${index}`}>
              {index > 0 ? <CardSeparator inset={16} /> : null}
              <CardRow
                accessibilityLabel={[
                  offer.seller,
                  offer.price !== undefined ? formatPrice(offer.price, offer.currency) : null,
                  offer.inStock === false ? gt`Out of stock` : null,
                  offer.note,
                ]
                  .filter(Boolean)
                  .join(", ")}
                accessibilityHint={offer.url ? gt`View at ${{ seller: offer.seller }}` : undefined}
                onPress={offer.url ? () => void openCardUrl(offer.url!) : undefined}
                style={styles.groupRow}
              >
                <View style={styles.flex}>
                  <MText variant="body">{offer.seller}</MText>
                  {offer.note || offer.inStock !== undefined ? (
                    <MetaText>
                      {[
                        offer.inStock === undefined
                          ? null
                          : offer.inStock
                            ? gt`In stock`
                            : gt`Out of stock`,
                        offer.note,
                      ]
                        .filter(Boolean)
                        .map(keepTogether)
                        .join(META_SEPARATOR)}
                    </MetaText>
                  ) : null}
                </View>
                {offer.price !== undefined ? (
                  <MText variant="body" weight="600" tabular>
                    {formatPrice(offer.price, offer.currency)}
                  </MText>
                ) : null}
                {offer.url ? (
                  <MSymbol name="arrow.up.right" size={12} tintColor={MatterColors.tertiaryLabel} />
                ) : null}
              </CardRow>
            </View>
          ))}
        </Group>
      ) : null}
      {item.specs && item.specs.length > 0 ? (
        <Group title={gt`Details`}>
          {item.specs.map((row, index) => (
            <View key={`${row.label}-${index}`}>
              {index > 0 ? <CardSeparator inset={16} /> : null}
              <View
                style={styles.specRow}
                accessible
                accessibilityLabel={`${row.label}, ${row.value}`}
              >
                <MText variant="body" color="secondaryInk" style={styles.specLabel}>
                  {row.label}
                </MText>
                <MText variant="body" style={styles.specValue}>
                  {row.value}
                </MText>
              </View>
            </View>
          ))}
        </Group>
      ) : null}
      {item.url ? (
        <View style={styles.section}>
          <MButton
            size="large"
            variant="tinted"
            icon="bag"
            title={gt({
              context: "button that opens the store's page for a product",
            })`View in Store`}
            onPress={() => void openCardUrl(item.url!)}
          />
        </View>
      ) : null}
    </NativeScrollView>
  );
}

function PlaceSheet({
  card,
  place,
  environmentId,
  canPick,
}: {
  readonly card: MatterBotCard;
  readonly place: MatterBotPlacePayload & { readonly id: string };
  readonly environmentId: EnvironmentId;
  readonly canPick: boolean;
}) {
  const gt = useGT();
  const isPicked = useSheetPick(card, place.id, place.name, environmentId, canPick);
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      style={styles.page}
      contentContainerStyle={[styles.sheetBody, styles.section]}
    >
      <MText variant="title2" weight="700" accessibilityRole="header">
        {place.name}
      </MText>
      {isPicked ? (
        <StatusPill label={gt({ context: "the place the user picked" })`Picked`} tone="success" />
      ) : null}
      <PlaceDetail place={place} compact={false} />
    </NativeScrollView>
  );
}

function Group(props: { readonly title: string; readonly children: ReactNode }) {
  return (
    <View style={styles.groupWrap}>
      <MText
        variant="footnote"
        weight="600"
        color="secondaryInk"
        accessibilityRole="header"
        style={styles.groupTitle}
      >
        {props.title.toLocaleUpperCase()}
      </MText>
      <View style={styles.group}>{props.children}</View>
    </View>
  );
}

/** Pictures one at a time, swiped like Photos, with each one's caption and source under it. */
function ImagePager({
  card,
  start,
}: {
  readonly card: Extract<MatterBotCard, { kind: "images" }>;
  readonly start: number;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const { width, height } = useWindowDimensions();
  const { items } = card.payload;
  const [index, setIndex] = useState(Math.min(start, items.length - 1));
  const image: MatterBotImage | undefined = items[index];
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the title shows the picture's place in the sheet's native bar.
  useLayoutEffect(() => {
    navigation.setOptions({ title: gt`${{ number: index + 1 }} of ${{ count: items.length }}` });
  }, [navigation, gt, index, items.length]);
  const frame = Math.min(height * 0.6, width);
  return (
    <View style={styles.pagerPage}>
      <ScrollView
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        contentOffset={{ x: index * width, y: 0 }}
        onMomentumScrollEnd={(event) => {
          const next = Math.round(event.nativeEvent.contentOffset.x / width);
          if (next !== index) {
            selectionHaptic();
            setIndex(next);
          }
        }}
      >
        {items.map((entry, entryIndex) => (
          <View
            key={`${entry.url}-${entryIndex}`}
            style={{ width, height: frame, justifyContent: "center" }}
          >
            <RemoteImage
              url={entry.url}
              width={width}
              height={frame}
              radius={0}
              fallback="photo"
              contentFit="contain"
              alt={entry.alt}
            />
          </View>
        ))}
      </ScrollView>
      {image ? (
        <View style={styles.caption}>
          {image.caption ? <MText variant="body">{image.caption}</MText> : null}
          {image.source ? <CardMeta>{image.source}</CardMeta> : null}
          {image.pageUrl ? (
            <View style={styles.linkRow}>
              <CardLinkButton
                title={gt({
                  context: "button that opens the web page a picture came from",
                })`Open Page`}
                symbol="safari"
                onPress={() => void openCardUrl(image.pageUrl!)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  struck: { textDecorationLine: "line-through" },
  bleed: { marginHorizontal: -16 },
  places: { gap: 8 },
  place: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: MatterColors.secondaryFill,
  },
  placeTitle: { fontSize: 14 },
  placeAction: { alignItems: "flex-start" },
  carousel: { paddingHorizontal: 16, gap: 10 },
  tile: { width: TILE, gap: 8 },
  itemRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  itemPress: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  // At accessibility sizes the row's Pick or Picked goes under its text, as the text needs the width.
  itemRowStacked: { gap: 8, paddingVertical: 10 },
  itemPressStacked: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  accessoryStacked: { alignItems: "flex-start", paddingLeft: THUMB + 12 },
  linkRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  fields: { gap: 8 },
  columns: { paddingHorizontal: 16, gap: 10 },
  column: {
    padding: 12,
    gap: 10,
    borderRadius: 16,
    borderCurve: "continuous",
    borderWidth: 1.5,
    borderColor: "transparent",
  },
  columnFoot: { marginTop: "auto", gap: 8, alignItems: "flex-start" },
  imageSpace: { height: 90 },
  bullets: { gap: 4 },
  bullet: { flexDirection: "row", gap: 6, alignItems: "flex-start" },
  page: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  sheetBody: { paddingBottom: 40, gap: 20 },
  section: { paddingHorizontal: 16, gap: 8 },
  hoursRow: { flexDirection: "row", flexWrap: "wrap", columnGap: 8 },
  gallery: {
    alignSelf: "center",
    borderRadius: 16,
    overflow: "hidden",
  },
  groupWrap: { paddingHorizontal: 16, gap: 6 },
  groupTitle: { paddingHorizontal: 16 },
  group: {
    borderRadius: 26,
    borderCurve: "continuous",
    paddingHorizontal: 16,
    backgroundColor: MatterColors.groupedCell,
  },
  groupRow: { marginHorizontal: -4 },
  specRow: { flexDirection: "row", gap: 12, paddingVertical: 11 },
  specLabel: { flex: 1 },
  specValue: { flex: 1.4, textAlign: "right" },
  pagerPage: { flex: 1, backgroundColor: MatterColors.background, gap: 16 },
  caption: { paddingHorizontal: 16, gap: 6 },
});
