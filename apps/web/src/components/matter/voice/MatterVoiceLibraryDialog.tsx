import {
  MATTER_VOICE_LIBRARY_PATH,
  MATTER_VOICE_VOICES_PATH,
  type MatterVoiceLibraryGender,
  type MatterVoiceLibraryPage,
  type MatterVoiceLibrarySort,
  type MatterVoiceLibraryVoice,
  type MatterVoiceList,
} from "@t3tools/contracts/matterVoice";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { CheckIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { Badge } from "../../ui/badge";
import { Button } from "../../ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "../../ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { MenuSearchInput } from "../../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { MatterContentUnavailableGlyph } from "../nativeMac/MatterContentUnavailableGlyph";

/** "american · male · middle aged" with its first letter raised. */
function voiceTraitLine(traits: ReadonlyArray<string> | undefined): string | null {
  const line = (traits ?? []).join(" · ");
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : null;
}

/** The name a picked library voice is saved under, so same-named voices stay apart. */
export function libraryVoiceLabel(voice: MatterVoiceLibraryVoice): string {
  return voice.description ? `${voice.name} (${voice.description})` : voice.name;
}

/**
 * The voices a machine's Voice Mode offers. `include` names one more voice the server describes
 * too (a bot's own, which may come from the Voice Library).
 */
export function useMatterVoiceList(
  config: MatterApiConfig | null,
  include: string | null = null,
  refresh = "",
): MatterVoiceList | null {
  const [state, setState] = useState<{ key: string; list: MatterVoiceList } | null>(null);
  // `refresh` reads the list again, after a key is saved say.
  const key = config ? `${config.baseUrl}|${include ?? ""}|${refresh}` : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the voice list from the machine the picker writes to
  useEffect(() => {
    if (!config || key === null) return;
    const abort = new AbortController();
    const path = include
      ? `${MATTER_VOICE_VOICES_PATH}?include=${encodeURIComponent(include)}`
      : MATTER_VOICE_VOICES_PATH;
    matterApiRequest<MatterVoiceList>(config, path, { signal: abort.signal }).then(
      (list) => !abort.signal.aborted && setState({ key, list }),
      () => undefined,
    );
    return () => abort.abort();
  }, [config, include, key]);
  return state?.list ?? null;
}

/** One sample at a time; `stop` ends it (closing the dialog, choosing a voice). */
function useVoiceSamplePlayer() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const stop = () => {
    audio.current?.pause();
    audio.current = null;
    setPlayingId(null);
  };
  const toggle = (id: string, url: string | null) => {
    const wasPlaying = playingId === id;
    stop();
    if (wasPlaying || !url) return;
    const clip = new Audio(url);
    audio.current = clip;
    const end = () => {
      if (audio.current === clip) {
        audio.current = null;
        setPlayingId(null);
      }
    };
    clip.onended = end;
    clip.onerror = end;
    setPlayingId(id);
    void clip.play().catch(end);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sample still playing stops when its owner goes away
  useEffect(
    () => () => {
      audio.current?.pause();
      audio.current = null;
    },
    [],
  );
  return { playingId, toggle, stop };
}

const ANY = "any";

const GENDER_OPTIONS: ReadonlyArray<{
  value: MatterVoiceLibraryGender | typeof ANY;
  label: string;
}> = [
  { value: ANY, label: msg("Any gender") },
  { value: "female", label: msg("Female") },
  { value: "male", label: msg("Male") },
  { value: "neutral", label: msg("Neutral") },
];

const ACCENT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: ANY, label: msg("Any accent") },
  { value: "american", label: msg("American") },
  { value: "british", label: msg("British") },
  { value: "australian", label: msg("Australian") },
  { value: "canadian", label: msg("Canadian") },
  { value: "irish", label: msg("Irish") },
  { value: "scottish", label: msg("Scottish") },
  { value: "indian", label: msg("Indian") },
  { value: "south african", label: msg("South African") },
];

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: ANY, label: msg("Any language") },
  { value: "en", label: msg("English") },
  { value: "es", label: msg("Spanish") },
  { value: "fr", label: msg("French") },
  { value: "de", label: msg("German") },
  { value: "it", label: msg("Italian") },
  { value: "pt", label: msg("Portuguese") },
  { value: "nl", label: msg("Dutch") },
  { value: "pl", label: msg("Polish") },
  { value: "hi", label: msg("Hindi") },
  { value: "ja", label: msg("Japanese") },
  { value: "ko", label: msg("Korean") },
  { value: "zh", label: msg("Chinese") },
  { value: "ar", label: msg("Arabic") },
];

const SORT_OPTIONS: ReadonlyArray<{ value: MatterVoiceLibrarySort; label: string }> = [
  { value: "trending", label: msg("Trending") },
  { value: "popular", label: msg("Most used") },
  { value: "newest", label: msg("Newest") },
];

interface LibraryFilters {
  readonly gender: string;
  readonly accent: string;
  readonly language: string;
  readonly sort: MatterVoiceLibrarySort;
}

type LoadState = "loading" | "offline" | "ready" | "error" | "unavailable" | "outdated";

interface LibraryResults {
  readonly query: string;
  readonly state: LoadState;
  readonly voices: ReadonlyArray<MatterVoiceLibraryVoice>;
  readonly hasMore: boolean;
  readonly page: number;
}

const isMatterApiError = Schema.is(MatterApiError);

function libraryPath(search: string, filters: LibraryFilters, page: number) {
  const params = new URLSearchParams({ sort: filters.sort, page: String(page) });
  if (search) params.set("search", search);
  if (filters.gender !== ANY) params.set("gender", filters.gender);
  if (filters.accent !== ANY) params.set("accent", filters.accent);
  if (filters.language !== ANY) params.set("language", filters.language);
  return `${MATTER_VOICE_LIBRARY_PATH}?${params.toString()}`;
}

function readLibraryPage(
  config: MatterApiConfig,
  search: string,
  filters: LibraryFilters,
  page: number,
  signal?: AbortSignal,
): Promise<Omit<LibraryResults, "query">> {
  return matterApiRequest<MatterVoiceLibraryPage>(
    config,
    libraryPath(search, filters, page),
    signal ? { signal } : {},
  ).then(
    (result) =>
      result.available
        ? { state: "ready", voices: result.voices, hasMore: result.hasMore, page }
        : { state: "unavailable", voices: [], hasMore: false, page },
    (error: unknown) => ({
      state: isMatterApiError(error) && error.status === 404 ? "outdated" : "error",
      voices: [],
      hasMore: false,
      page,
    }),
  );
}

/**
 * ElevenLabs' public Voice Library, searched through the machine's key: each voice plays its free
 * sample and Use picks it. A library voice speaks by its ID, so nothing is added to the account.
 */
export function MatterVoiceLibraryDialog({
  open,
  onOpenChange,
  config,
  selectedVoiceId,
  onUse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: MatterApiConfig | null;
  selectedVoiceId: string | null;
  onUse: (voice: MatterVoiceLibraryVoice) => void;
}) {
  const gt = useGT();
  const sample = useVoiceSamplePlayer();
  const close = (next: boolean) => {
    if (!next) sample.stop();
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogPopup className="max-w-xl" data-matter-voice-library="">
        <DialogHeader>
          <DialogTitle>
            <T>Voice Library</T>
          </DialogTitle>
          <DialogDescription>
            {gt`ElevenLabs' public voices. Samples are free; voices marked with a credit multiplier cost more to speak.`}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <LibraryBrowser
            config={config}
            selectedVoiceId={selectedVoiceId}
            sample={sample}
            onUse={(voice) => {
              sample.stop();
              onUse(voice);
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function LibraryBrowser({
  config,
  selectedVoiceId,
  sample,
  onUse,
}: {
  config: MatterApiConfig | null;
  selectedVoiceId: string | null;
  sample: ReturnType<typeof useVoiceSamplePlayer>;
  onUse: (voice: MatterVoiceLibraryVoice) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const listId = useId();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<LibraryFilters>({
    gender: ANY,
    accent: ANY,
    language: ANY,
    sort: "trending",
  });
  const [results, setResults] = useState<LibraryResults | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const [activeState, setActive] = useState<{ query: string; index: number }>({
    query: "",
    index: 0,
  });
  const [retry, setRetry] = useState(0);
  const request = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces the search field before asking the machine
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const query = `${libraryPath(search, filters, 0)}#${retry}`;
  const current = results?.query === query ? results : null;
  // While a new query loads, the last results stay up under the field's busy mark.
  const voices = current ? current.voices : results?.state === "ready" ? results.voices : [];
  const loadState: LoadState = current?.state ?? (config ? "loading" : "offline");
  const active = activeState.query === query ? activeState.index : 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine for the first page whenever the query changes
  useEffect(() => {
    if (!config) return;
    const abort = new AbortController();
    const id = ++request.current;
    readLibraryPage(config, search, filters, 0, abort.signal).then((next) => {
      if (id !== request.current || abort.signal.aborted) return;
      listRef.current?.scrollTo({ top: 0 });
      setLoadingMore(false);
      setMoreFailed(false);
      setResults({ query, ...next });
    });
    return () => abort.abort();
  }, [config, query, search, filters]);

  const loadMore = () => {
    if (!config || !current || current.state !== "ready" || !current.hasMore || loadingMore) return;
    const id = request.current;
    const page = current.page + 1;
    setLoadingMore(true);
    setMoreFailed(false);
    void readLibraryPage(config, search, filters, page).then((next) => {
      if (id !== request.current) return;
      setLoadingMore(false);
      // A page past the first that fails keeps what loaded and offers Load more at the end.
      if (next.state !== "ready") {
        setMoreFailed(true);
        return;
      }
      setResults((latest) => {
        if (latest?.query !== query) return latest;
        const known = new Set(latest.voices.map((voice) => voice.id));
        return {
          ...latest,
          voices: [...latest.voices, ...next.voices.filter((voice) => !known.has(voice.id))],
          hasMore: next.hasMore,
          page,
        };
      });
    });
  };

  const moveTo = (index: number) => {
    const next = Math.max(0, Math.min(voices.length - 1, index));
    setActive({ query, index: next });
    document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    if (next >= voices.length - 3 && !moreFailed) loadMore();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>, fromList: boolean) => {
    if (event.key === "Escape" && !fromList && searchInput) {
      event.preventDefault();
      event.stopPropagation();
      setSearchInput("");
      return;
    }
    // The list on screen may still answer an older search: Enter searches now rather than pick it.
    if (event.key === "Enter" && (searchInput.trim() !== search || loadState !== "ready")) {
      event.preventDefault();
      setSearch(searchInput.trim());
      return;
    }
    if (voices.length === 0) return;
    const voice = voices[active];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveTo(active + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" && voice) {
      event.preventDefault();
      onUse(voice);
    } else if (event.key === " " && fromList && voice) {
      event.preventDefault();
      sample.toggle(voice.id, voice.previewUrl);
    }
  };

  const select = (
    label: string,
    value: string,
    options: ReadonlyArray<{ value: string; label: string }>,
    onChange: (value: string) => void,
  ) => (
    <Select value={value} onValueChange={(next) => next !== null && onChange(next)}>
      <SelectTrigger size="sm" aria-label={label} className="w-auto min-w-0">
        <SelectValue>
          {messages(options.find((option) => option.value === value)?.label ?? "")}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {messages(option.label)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );

  const state =
    loadState === "unavailable" ? (
      <LibraryNote
        glyph="key"
        title={gt`Add an ElevenLabs key first`}
        description={gt`Voice Mode searches the Voice Library with the ElevenLabs key in Settings → Voice.`}
      />
    ) : loadState === "outdated" ? (
      <LibraryNote
        glyph="warning"
        title={gt`Update Matter on this machine`}
        description={gt`The Matter server Voice Mode uses is too old to search the Voice Library.`}
      />
    ) : loadState === "offline" ? (
      <LibraryNote
        glyph="warning"
        title={gt`Couldn't search the Voice Library`}
        description={gt`Matter can't reach the machine Voice Mode uses. The voices show once it is back.`}
      />
    ) : loadState === "error" ? (
      <LibraryNote
        glyph="warning"
        title={gt`Couldn't search the Voice Library`}
        description={gt`ElevenLabs didn't answer. Check the connection and try again.`}
        action={
          <Button size="xs" variant="outline" onClick={() => setRetry((count) => count + 1)}>
            <T>Try again</T>
          </Button>
        }
      />
    ) : loadState === "loading" && voices.length === 0 ? (
      <div className="flex h-[min(28rem,55dvh)] items-center justify-center">
        <Spinner size="lg" tone="muted" aria-label={gt`Loading voices`} />
      </div>
    ) : voices.length === 0 ? (
      <LibraryNote
        glyph="search"
        title={gt`No voices match`}
        description={gt`Try another search or fewer filters.`}
      />
    ) : null;

  return (
    <div className="flex min-h-0 flex-col pb-4" data-matter-voice-library-body="">
      <div className="flex flex-col gap-2 px-5 pb-2">
        <MenuSearchInput
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder={gt`Search voices`}
          aria-label={gt`Search voices`}
          role="combobox"
          aria-expanded={state == null}
          aria-autocomplete="list"
          aria-controls={state == null ? listId : undefined}
          aria-activedescendant={
            loadState === "ready" && voices.length > 0 ? `${listId}-${active}` : undefined
          }
          busy={loadState === "loading" && voices.length > 0}
          autoFocus
          onKeyDown={(event) => onKeyDown(event, false)}
        />
        <div className="flex flex-wrap items-center gap-1.5">
          {select(gt`Gender`, filters.gender, GENDER_OPTIONS, (gender) =>
            setFilters((current) => ({ ...current, gender })),
          )}
          {select(gt`Accent`, filters.accent, ACCENT_OPTIONS, (accent) =>
            setFilters((current) => ({ ...current, accent })),
          )}
          {select(gt`Language`, filters.language, LANGUAGE_OPTIONS, (language) =>
            setFilters((current) => ({ ...current, language })),
          )}
          {select(gt`Sort`, filters.sort, SORT_OPTIONS, (sort) =>
            setFilters((current) => ({ ...current, sort: sort as MatterVoiceLibrarySort })),
          )}
        </div>
      </div>
      {state ?? (
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={0}
          aria-label={gt`Voices`}
          aria-activedescendant={`${listId}-${active}`}
          className="group/list h-[min(28rem,55dvh)] overflow-y-auto px-5 outline-none"
          onKeyDown={(event) => onKeyDown(event, true)}
          onScroll={(event) => {
            const list = event.currentTarget;
            if (!moreFailed && list.scrollHeight - list.scrollTop - list.clientHeight < 240) {
              loadMore();
            }
          }}
        >
          {voices.map((voice, index) => (
            <LibraryRow
              key={voice.id}
              id={`${listId}-${index}`}
              voice={voice}
              active={index === active}
              selected={voice.id === selectedVoiceId}
              playing={sample.playingId === voice.id}
              onHover={() => setActive({ query, index })}
              onPick={() => setActive({ query, index })}
              onPreview={() => sample.toggle(voice.id, voice.previewUrl)}
              onUse={() => onUse(voice)}
            />
          ))}
          {loadingMore ? (
            <div role="presentation" className="flex justify-center py-3">
              <Spinner size="md" tone="muted" aria-label={gt`Loading more voices`} />
            </div>
          ) : moreFailed ? (
            <div role="presentation" className="flex justify-center py-3">
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  listRef.current?.focus();
                  loadMore();
                }}
              >
                <T>Load more</T>
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function LibraryNote(props: {
  glyph: "key" | "search" | "warning";
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Empty
      size="compact"
      className="h-[min(28rem,55dvh)] flex-none"
      data-matter-content-unavailable={props.glyph === "warning" ? "warning" : ""}
    >
      <EmptyHeader>
        <MatterContentUnavailableGlyph kind={props.glyph} />
        <EmptyTitle>{props.title}</EmptyTitle>
        <EmptyDescription>{props.description}</EmptyDescription>
      </EmptyHeader>
      {props.action ? <EmptyContent>{props.action}</EmptyContent> : null}
    </Empty>
  );
}

function LibraryRow(props: {
  id: string;
  voice: MatterVoiceLibraryVoice;
  active: boolean;
  selected: boolean;
  playing: boolean;
  onHover: () => void;
  onPick: () => void;
  onPreview: () => void;
  onUse: () => void;
}) {
  const gt = useGT();
  const { voice } = props;
  const traits = voiceTraitLine(voice.traits);
  const detail = [traits, voice.description].filter(Boolean).join(" · ");
  const cost = voice.creditMultiplier;
  return (
    // Keyboard reaches rows through the listbox (arrows, Enter, Space), so the buttons skip Tab.
    <div
      id={props.id}
      role="option"
      aria-selected={props.active}
      aria-label={[
        voice.name,
        detail,
        cost ? gt`${{ rate: cost }}× credits` : null,
        props.selected ? gt`In use` : null,
      ]
        .filter(Boolean)
        .join(", ")}
      data-active={props.active ? "" : undefined}
      className="group/row flex items-center gap-2.5 rounded-md px-2 py-1.5 data-active:bg-accent group-focus-visible/list:data-active:ring-2 group-focus-visible/list:data-active:ring-ring group-focus-visible/list:data-active:ring-inset"
      onPointerMove={props.active ? undefined : props.onHover}
      // Keep focus in the search field, as the command palette does.
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onPick}
      onDoubleClick={(event) => {
        if (!(event.target as HTMLElement).closest("button")) props.onUse();
      }}
    >
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        tabIndex={-1}
        aria-hidden="true"
        disabled={!voice.previewUrl}
        aria-label={props.playing ? gt`Stop sample` : gt`Play sample`}
        onClick={props.onPreview}
      >
        {props.playing ? <PauseIcon /> : <PlayIcon />}
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-sm">{voice.name}</span>
          {cost ? (
            <Badge data-matter-pill="" variant="warning" size="sm">
              {gt`${{ rate: cost }}× credits`}
            </Badge>
          ) : null}
        </div>
        {detail ? <div className="truncate text-muted-foreground text-xs">{detail}</div> : null}
      </div>
      {props.selected ? (
        <span className="flex items-center gap-1 text-muted-foreground text-xs">
          <CheckIcon className="size-3.5" />
          <T>In use</T>
        </span>
      ) : (
        <span className="opacity-0 group-data-active/row:opacity-100 pointer-coarse:opacity-100">
          <Button
            type="button"
            size="xs"
            variant="outline"
            tabIndex={-1}
            aria-hidden="true"
            onClick={props.onUse}
          >
            <T>Use</T>
          </Button>
        </span>
      )}
    </div>
  );
}
