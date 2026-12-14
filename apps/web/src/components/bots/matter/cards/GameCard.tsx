// @effect-diagnostics globalDate:off - Card times are formatted for the viewer's clock.
/* oxlint-disable shadcn/no-unknown-classes -- `mk-pill` comes from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import type { MatterBotGamePayload, MatterBotGameTeam } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ShieldIcon } from "lucide-react";

import { CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardLinkButton, hostOf, RemoteImage } from "./botResultParts";

function startText(startsAt: string | undefined) {
  if (!startsAt) return null;
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function StatusLine({ game }: { readonly game: MatterBotGamePayload }) {
  const gt = useGT();
  const starts = startText(game.startsAt);
  const pill =
    game.status === "live"
      ? { tone: "danger", label: gt({ context: "a game being played right now" })`Live` }
      : game.status === "final"
        ? { tone: "neutral", label: gt({ context: "a game that has ended" })`Final` }
        : game.status === "postponed"
          ? { tone: "warning", label: gt({ context: "a game moved to a later date" })`Postponed` }
          : game.status === "cancelled"
            ? { tone: "warning", label: gt({ context: "a game that won't be played" })`Cancelled` }
            : null;
  // "FT" or "Final" beside a Final pill says it twice; a clock like "OT" still adds something.
  const clock =
    game.status === "final" && game.clock && /^(ft|final|full[ -]?time)$/i.test(game.clock.trim())
      ? null
      : game.clock;
  const words = [
    game.status === "scheduled" || game.status === "postponed" ? starts : null,
    clock,
  ].filter(Boolean);
  if (!pill && words.length === 0) return null;
  return (
    <span data-mbc-game-status="">
      {pill ? (
        <span className="mk-pill" data-dot="" data-mbc-tone={pill.tone}>
          {pill.label}
        </span>
      ) : null}
      {words.length > 0 ? <span dir="auto">{words.join(" · ")}</span> : null}
    </span>
  );
}

function TeamRow({
  team,
  side,
  dimmed,
}: {
  readonly team: MatterBotGameTeam;
  readonly side: string;
  readonly dimmed: boolean;
}) {
  return (
    <li
      data-mbc-team=""
      data-winner={team.winner ? "" : undefined}
      data-dimmed={dimmed ? "" : undefined}
    >
      <RemoteImage
        src={team.logoUrl}
        ratio="1"
        fit="contain"
        fallback={<ShieldIcon aria-hidden />}
      />
      <span data-mbc-team-text="">
        <span data-mbc-team-name="" dir="auto">
          {team.name}
        </span>
        <span data-mbc-subtle="" dir="auto">
          {[side, team.record].filter(Boolean).join(" · ")}
        </span>
      </span>
      {team.score !== undefined ? (
        <span data-mbc-team-score="" dir="ltr">
          {team.score}
        </span>
      ) : null}
    </li>
  );
}

/** One game or match: status, both teams with their scores, a line score and where it's played. */
export function GameCard({ card }: BotCardViewProps<"game">) {
  const gt = useGT();
  const g = card.payload;
  const [away, home] = g.teams as readonly [MatterBotGameTeam, MatterBotGameTeam];
  const decided = g.status === "final" && g.teams.some((team) => team.winner);
  // A period neither team has a score for yet (the 4th quarter of a live game) is left out.
  const columns = (g.periods?.labels ?? []).flatMap((label, index) =>
    g.periods?.scores.some((row) => (row[index] ?? "").trim() !== "") ? [{ label, index }] : [],
  );
  const periods = g.periods && columns.length > 0 ? g.periods : null;
  return (
    <>
      <div data-mbc-body="">
        <StatusLine game={g} />
        <ol data-mbc-scoreboard="" aria-label={gt`Score`}>
          <TeamRow
            team={away}
            side={gt({ context: "the visiting team in a game" })`Away`}
            dimmed={decided && !away.winner}
          />
          <TeamRow
            team={home}
            side={gt({ context: "the team playing at its own venue" })`Home`}
            dimmed={decided && !home.winner}
          />
        </ol>
        {periods ? (
          <div data-mbc-table-scroll="" tabIndex={0} aria-label={gt`Line score`}>
            <table data-mbc-table="" data-mbc-line-score="">
              <thead>
                <tr>
                  <th scope="col">
                    <span className="sr-only">{gt({ context: "a sports team" })`Team`}</span>
                  </th>
                  {columns.map(({ label, index }) => (
                    <th key={index} scope="col" data-numeric="">
                      {label}
                    </th>
                  ))}
                  {away.score !== undefined || home.score !== undefined ? (
                    <th scope="col" data-numeric="">
                      {gt({ context: "abbreviation for a game's total score" })`T`}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {[away, home].map((team, row) => (
                  <tr key={row === 0 ? "away" : "home"}>
                    <th scope="row" dir="auto">
                      {team.short ?? team.name}
                    </th>
                    {columns.map(({ index }) => (
                      <td key={index} data-numeric="">
                        {periods.scores[row]?.[index] ?? ""}
                      </td>
                    ))}
                    {away.score !== undefined || home.score !== undefined ? (
                      <td data-numeric="" data-mbc-total="">
                        {team.score ?? ""}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {g.venue || g.note ? (
          <div data-mbc-fields="">
            {g.venue ? (
              <CardField label={gt({ context: "where a game is played" })`Venue`}>
                <span dir="auto">{g.venue}</span>
              </CardField>
            ) : null}
            {g.note ? (
              <CardField label={gt({ context: "noun, a short remark" })`Note`}>
                <span dir="auto">{g.note}</span>
              </CardField>
            ) : null}
          </div>
        ) : null}
      </div>
      {g.url ? (
        <CardFooter>
          <CardLinkButton href={g.url}>
            {gt({
              context: "button that opens a game's page on a site",
            })`Open ${{ site: hostOf(g.url) }}`}
          </CardLinkButton>
        </CardFooter>
      ) : null}
    </>
  );
}
