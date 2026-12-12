/* oxlint-disable shadcn/no-unknown-classes -- mk-row comes from matter/kit.css. */
import type { MatterBotArtifact } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  AppWindowIcon,
  ChevronRightIcon,
  CodeXmlIcon,
  FileTextIcon,
  LibraryBigIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { observeIntersection } from "../../../lib/observeIntersection";
import { cn } from "../../../lib/utils";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import type { ArtifactSelection } from "./MatterBotArtifactEditor";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { useMatterBotsQuery } from "./matterBotsApi";

type Kind = MatterBotArtifact["kind"];
const formats = { doc: "md markdown", html: "html", react: "react jsx" };

export function NewArtifactMenu({
  onSelect,
}: {
  onSelect: (selection: ArtifactSelection) => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" aria-label={gt`New artifact`} />}>
        <PlusIcon />
        <T>New</T>
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={() => onSelect({ kind: "doc" })}>
          <FileTextIcon />
          <T>Document</T>
        </MenuItem>
        <MenuItem onClick={() => onSelect({ kind: "html" })}>
          <CodeXmlIcon />
          <T>HTML page</T>
        </MenuItem>
        <MenuItem onClick={() => onSelect({ kind: "react" })}>
          <AppWindowIcon />
          <T>React app</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

// A scroll through the library must never mount app code or request external resources.
function excerpt({ kind, title }: MatterBotArtifact, content: string) {
  const start = content.slice(0, 4096);
  const lines =
    kind === "doc"
      ? start
          .replace(/^#{1,6}[ \t]+/gm, "")
          .replace(/[*_\x60]/g, "")
          .split("\n")
      : Array.from(start.matchAll(/>([^<>{}]+)</g), (match) => match[1] ?? "");
  const text = lines.map((line) => line.trim()).filter((line) => line && line !== title);
  return (text.join(" · ") || start).replace(/\s+/g, " ").trim().slice(0, 280);
}

function ArtifactExcerpt({ item, config }: { item: MatterBotArtifact; config: MatterApiConfig }) {
  const gt = useGT();
  const [visible, setVisible] = useState(false);
  const snippet = item.turns?.find((turn) => turn.version === item.version)?.excerpt;
  const preview = useMatterBotsQuery(visible && !snippet ? item.id : null, async (signal) => {
    const detail = await matterBotArtifactsApi.read(
      config,
      item.botId,
      item.id,
      signal,
      item.version,
    );
    return excerpt(item, detail.content);
  });
  return (
    <span
      ref={(node) => {
        if (!node || visible || snippet) return;
        return observeIntersection(node, (entry) => {
          if (entry.isIntersecting) setVisible(true);
        });
      }}
      className="line-clamp-2 min-h-4 leading-4.5 wrap-anywhere text-secondary-label"
    >
      {snippet
        ? excerpt(item, snippet)
        : preview.error
          ? gt`Preview unavailable`
          : preview.data === ""
            ? gt`Nothing to preview`
            : preview.data}
    </span>
  );
}

const icons = { doc: FileTextIcon, html: CodeXmlIcon, react: AppWindowIcon };

export function ArtifactRow({
  item,
  onOpen,
  config,
  created,
}: {
  item: MatterBotArtifact;
  onOpen: () => void;
  config?: MatterApiConfig;
  created?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const Icon = icons[item.kind];
  const timestamp = created ? item.createdAt : item.updatedAt;
  const kind =
    item.kind === "doc" ? gt`Document` : item.kind === "html" ? gt`HTML page` : gt`React app`;
  return (
    <button
      type="button"
      className="mk-row flex w-full min-w-0 items-center gap-2 text-start"
      onClick={onOpen}
    >
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-lg bg-current/10",
          item.kind === "doc" && "text-(--mk-accent)",
          item.kind === "html" && "text-(--mk-warning)",
          item.kind === "react" && "text-(--mk-success)",
        )}
      >
        <Icon aria-hidden className="size-5.5" strokeWidth={1.6} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1 py-3 ps-1">
        <span className="truncate text-sm font-semibold">{item.title}</span>
        {config ? <ArtifactExcerpt key={item.version} item={item} config={config} /> : null}
        <span className="text-xs text-muted-foreground">
          {config ? kind : gt`Latest artifact`} · {gt`Version ${{ version: item.version }}`}
          {config ? (
            <>
              {" "}
              ·{" "}
              <time dateTime={timestamp}>
                {new Date(timestamp).toLocaleDateString(locale, {
                  month: "short",
                  day: "numeric",
                  year: "numeric",
                })}
              </time>
            </>
          ) : null}
        </span>
      </span>
      <ChevronRightIcon aria-hidden className="size-3.5" />
    </button>
  );
}

export function MatterBotArtifactLibrary({
  items,
  config,
  onSelect,
}: {
  items: readonly MatterBotArtifact[];
  config: MatterApiConfig;
  onSelect: (selection: ArtifactSelection) => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind | "all">("all");
  const [sort, setSort] = useState<"updated" | "title" | "created">("updated");
  const field = useRef<HTMLInputElement>(null);
  const labels = { doc: gt`Document`, html: gt`HTML page`, react: gt`React app` };
  const orders = [
    { value: "updated", label: gt`Last edited` },
    { value: "created", label: gt`Date created` },
    { value: "title", label: gt`Title` },
  ] as const;
  const terms = query.toLocaleLowerCase(locale).trim().split(/\s+/);
  const matches = items.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false;
    const searchable = [item.title, labels[item.kind], formats[item.kind], "v" + item.version]
      .join(" ")
      .toLocaleLowerCase(locale);
    return terms.every((word) => searchable.includes(word));
  });
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  if (sort === "title") matches.sort((a, b) => collator.compare(a.title, b.title));
  if (sort === "created") matches.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const clear = () => {
    setQuery("");
    field.current?.focus();
  };
  if (!items.length)
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <LibraryBigIcon />
          </EmptyMedia>
          <EmptyTitle>
            <T>No artifacts yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Documents and apps you create with this bot will appear here.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-3 px-4 pt-3 pb-2">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            ref={field}
            type="search"
            size="sm"
            aria-label={gt`Search artifacts`}
            placeholder={gt`Search by title or type`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                clear();
              }
            }}
          />
          {query ? (
            <InputGroupAddon align="inline-end">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Clear search`}
                onClick={clear}
              >
                <XIcon />
              </Button>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MatterSegmented<Kind | "all">
            label={gt`Artifact type`}
            value={kind}
            options={[
              { value: "all", label: gt`All` },
              { value: "doc", label: gt`Documents` },
              { value: "html", label: gt`HTML` },
              { value: "react", label: gt`React` },
            ]}
            onChange={setKind}
          />
          <Select items={orders} value={sort} onValueChange={(value) => value && setSort(value)}>
            <SelectTrigger size="xs" variant="ghost" aria-label={gt`Sort artifacts`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup align="end">
              {orders.map((order) => (
                <SelectItem key={order.value} value={order.value}>
                  {order.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
      </div>
      {matches.length ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {matches.map((item) => (
            <li key={item.id} className="border-b border-(--mk-line) last:border-0">
              <ArtifactRow
                item={item}
                config={config}
                created={sort === "created"}
                onOpen={() => onSelect({ id: item.id, updatedAt: item.updatedAt })}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Empty size="compact">
          <EmptyHeader>
            <EmptyTitle>
              <T>No matching artifacts</T>
            </EmptyTitle>
          </EmptyHeader>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setKind("all");
              clear();
            }}
          >
            <T>Clear filters</T>
          </Button>
        </Empty>
      )}
    </div>
  );
}
