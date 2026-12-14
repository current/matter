import type { MatterBotWeatherCondition } from "@t3tools/contracts";
import { weatherGlyph, type WeatherGlyph } from "@t3tools/client-runtime/matter/bot-cards";
import { useGT } from "gt-react";
import {
  CloudDrizzleIcon,
  CloudFogIcon,
  CloudHailIcon,
  CloudIcon,
  CloudLightningIcon,
  CloudMoonIcon,
  CloudRainIcon,
  CloudRainWindIcon,
  CloudSnowIcon,
  CloudSunIcon,
  MoonIcon,
  SunIcon,
  WindIcon,
  type LucideIcon,
} from "lucide-react";

import type { BotCardViewProps } from "./botCardParts";

type Gt = ReturnType<typeof useGT>;

const GLYPHS: Record<WeatherGlyph, LucideIcon> = {
  sun: SunIcon,
  moon: MoonIcon,
  "cloud-sun": CloudSunIcon,
  "cloud-moon": CloudMoonIcon,
  cloud: CloudIcon,
  fog: CloudFogIcon,
  drizzle: CloudDrizzleIcon,
  rain: CloudRainIcon,
  "heavy-rain": CloudRainWindIcon,
  thunderstorm: CloudLightningIcon,
  snow: CloudSnowIcon,
  sleet: CloudHailIcon,
  hail: CloudHailIcon,
  wind: WindIcon,
};

function conditionLabel(condition: MatterBotWeatherCondition, gt: Gt): string {
  switch (condition) {
    case "clear":
      return gt({ context: "weather condition" })`Clear`;
    case "partly_cloudy":
      return gt({ context: "weather condition" })`Partly cloudy`;
    case "cloudy":
      return gt({ context: "weather condition" })`Cloudy`;
    case "fog":
      return gt({ context: "weather condition" })`Fog`;
    case "drizzle":
      return gt({ context: "weather condition" })`Drizzle`;
    case "rain":
      return gt({ context: "weather condition" })`Rain`;
    case "heavy_rain":
      return gt({ context: "weather condition" })`Heavy rain`;
    case "thunderstorm":
      return gt({ context: "weather condition" })`Thunderstorms`;
    case "snow":
      return gt({ context: "weather condition" })`Snow`;
    case "sleet":
      return gt({ context: "weather condition" })`Sleet`;
    case "hail":
      return gt({ context: "weather condition" })`Hail`;
    case "wind":
      return gt({ context: "weather condition" })`Windy`;
  }
}

const degrees = (value: number) => `${Math.round(value)}°`;

/** Now, today's range and a short forecast row. Display only. */
export function WeatherCard({ card }: BotCardViewProps<"weather">) {
  const gt = useGT();
  const { now, high, low, forecast, unit } = card.payload;
  const NowGlyph = now ? GLYPHS[weatherGlyph(now.condition, now.isDay)] : null;
  const unitLabel = unit === "c" ? "C" : "F";
  return (
    <div data-mbc-body="">
      {now || high !== undefined || low !== undefined ? (
        <div data-mbc-weather-now="">
          {NowGlyph && now ? (
            <span data-mbc-weather-glyph="" data-condition={now.condition} aria-hidden>
              <NowGlyph />
            </span>
          ) : null}
          {now ? (
            <span data-mbc-weather-temp="" aria-label={`${Math.round(now.temp)}°${unitLabel}`}>
              {degrees(now.temp)}
              <span data-mbc-weather-unit="" aria-hidden>
                {unitLabel}
              </span>
            </span>
          ) : null}
          <span data-mbc-weather-text="">
            {now ? (
              <span data-mbc-weather-condition="" dir="auto">
                {now.summary?.trim() || conditionLabel(now.condition, gt)}
              </span>
            ) : null}
            <span data-mbc-weather-range="">
              {[
                high !== undefined ? gt`H ${{ temp: degrees(high) }}` : null,
                low !== undefined ? gt`L ${{ temp: degrees(low) }}` : null,
                now?.feelsLike !== undefined
                  ? gt`Feels like ${{ temp: degrees(now.feelsLike) }}`
                  : null,
              ]
                .filter(Boolean)
                .join("  ·  ")}
            </span>
          </span>
        </div>
      ) : null}
      {forecast && forecast.length > 0 ? (
        <ul data-mbc-forecast="" aria-label={gt`Forecast`}>
          {forecast.map((entry, index) => {
            const Glyph = GLYPHS[weatherGlyph(entry.condition)];
            const temp =
              entry.temp !== undefined
                ? degrees(entry.temp)
                : entry.high !== undefined && entry.low !== undefined
                  ? `${degrees(entry.high)} / ${degrees(entry.low)}`
                  : entry.high !== undefined
                    ? degrees(entry.high)
                    : "";
            return (
              // oxlint-disable-next-line react/no-array-index-key -- forecast entries have no id; a revision replaces the row
              <li key={index} data-mbc-forecast-item="">
                <span data-mbc-forecast-label="" dir="auto">
                  {entry.label}
                </span>
                <span data-mbc-weather-glyph="" data-condition={entry.condition}>
                  <Glyph aria-hidden />
                  <span className="sr-only">{conditionLabel(entry.condition, gt)}</span>
                </span>
                <span data-mbc-forecast-temp="">{temp}</span>
                <span data-mbc-forecast-precip="">
                  {entry.precipChance !== undefined && entry.precipChance > 0
                    ? `${Math.round(entry.precipChance)}%`
                    : " "}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
