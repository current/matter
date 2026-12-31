import type { MatterBotWeatherCondition } from "@t3tools/contracts/matterBotCards";
import {
  forecastTemperature,
  forecastTemperatureBound,
  weatherDisplay,
  weatherGlyph,
  type WeatherGlyph,
} from "@t3tools/client-runtime/matter/bot-cards";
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

import { useState } from "react";
import { Button } from "../../../ui/button";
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
  const [unit, setUnit] = useState(card.payload.unit);
  const { now, high, low, hourly, daily } = weatherDisplay(card.payload, unit);
  const humidity = now?.humidity;
  const wind = now?.wind;
  const NowGlyph = now ? GLYPHS[weatherGlyph(now.condition, now.isDay)] : null;
  const unitLabel = unit === "c" ? "C" : "F";
  return (
    <div data-mbc-body="">
      {now || high !== undefined || low !== undefined ? (
        <div data-mbc-weather-now="">
          {NowGlyph && now ? (
            <span
              data-mbc-weather-glyph=""
              data-condition={now.condition}
              data-night={now.isDay === false}
              aria-hidden
            >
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
                [
                  high !== undefined ? gt`H ${{ temp: degrees(high) }}` : null,
                  low !== undefined ? gt`L ${{ temp: degrees(low) }}` : null,
                ]
                  .filter(Boolean)
                  .join(" / "),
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
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {humidity !== undefined ? (
          <span>
            {gt`Humidity`} {humidity}%
          </span>
        ) : null}
        {wind ? (
          <span>
            {gt`Wind`} {wind}
          </span>
        ) : null}
        <div className="ms-auto flex gap-1">
          {(["f", "c"] as const).map((u) => (
            <Button
              type="button"
              key={u}
              size="sm"
              variant={u === unit ? "secondary" : "ghost"}
              aria-pressed={unit === u}
              onClick={() => setUnit(u)}
            >{`°${u.toUpperCase()}`}</Button>
          ))}
        </div>
      </div>
      {[hourly, daily].map((forecast) =>
        forecast.length > 0 ? (
          <ul
            key={forecast === hourly ? "hourly" : "daily"}
            data-mbc-forecast=""
            aria-label={gt`Forecast`}
          >
            {forecast.map((entry, index) => {
              const Glyph = GLYPHS[weatherGlyph(entry.condition)];
              const tempText = forecastTemperature(entry, now ? undefined : unit);
              const bound = forecastTemperatureBound(entry);
              const formattedTemp =
                bound === "low"
                  ? gt`L ${{ temp: tempText }}`
                  : bound === "high"
                    ? gt`H ${{ temp: tempText }}`
                    : tempText;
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
                  <span data-mbc-forecast-temp="">{formattedTemp}</span>
                  {entry.precipChance !== undefined ? (
                    <span data-mbc-forecast-precip="">{Math.round(entry.precipChance)}%</span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null,
      )}
    </div>
  );
}
