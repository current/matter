// "Machine" for upstream's "environment", in the languages Matter's catalogs hold, and the few
// messages that need their own wording. matter/machineCopy.ts holds the English word rules.
// Each language uses the word its catalogs already had for "machine", so a term whose gender
// differs changes the articles, adjectives and participles around it too.
import { CONNECT_WORDING } from "./connectTerms.ts";
import { rebrandMachineWords } from "./machineCopy.ts";

export interface OwnWording {
  readonly en: string;
  readonly translations?: Readonly<Record<string, string>>;
}

/**
 * Messages with their own wording, by upstream's English (as it reads once "T3 Code" is "Matter").
 * An entry does nothing once upstream changes its sentence.
 */
export const OWN_WORDING: Readonly<Record<string, OwnWording>> = {
  ...CONNECT_WORDING,
  Slop: {
    en: "Experimental",
    translations: {
      de: "Experimentell",
      es: "Experimental",
      fr: "Expérimental",
      ja: "試験機能",
      ko: "실험 기능",
      pl: "Eksperymentalne",
      "pt-BR": "Experimental",
      ru: "Экспериментально",
      sv: "Experimentellt",
      zh: "实验性",
    },
  },
  "Always allow this session": {
    en: "Always allow in this chat",
    translations: {
      de: "In diesem Chat immer erlauben",
      es: "Permitir siempre en este chat",
      fr: "Toujours autoriser dans ce chat",
      ja: "このチャットでは常に許可",
      ko: "이 채팅에서 항상 허용",
      pl: "Zawsze zezwalaj w tym czacie",
      "pt-BR": "Sempre permitir neste chat",
      ru: "Всегда разрешать в этом чате",
      sv: "Tillåt alltid i den här chatten",
      zh: "在此聊天中始终允许",
    },
  },
  "No in-app sign-in advertised. Follow the provider's docs to finish setup.": {
    en: "Not signed in. See the provider's docs.",
    translations: {
      de: "Nicht angemeldet. Siehe Dokumentation des Anbieters.",
      es: "Sin iniciar sesión. Consulta la documentación del proveedor.",
      fr: "Non connecté. Consultez la documentation du fournisseur.",
      ja: "サインインしていません。プロバイダーのドキュメントをご覧ください。",
      ko: "로그인되지 않았습니다. 제공업체 문서를 참고하세요.",
      pl: "Nie zalogowano. Zobacz dokumentację dostawcy.",
      "pt-BR": "Sem login. Consulte a documentação do provedor.",
      ru: "Вход не выполнен. См. документацию провайдера.",
      sv: "Inte inloggad. Se leverantörens dokumentation.",
      zh: "未登录。请查看提供商的文档。",
    },
  },
  "Turn off local environment?": {
    en: "Turn off agents on this machine?",
    translations: {
      de: "Agenten auf diesem Rechner ausschalten?",
      es: "¿Desactivar los agentes en esta máquina?",
      fr: "Désactiver les agents sur cette machine ?",
      ja: "このマシンのエージェントをオフにしますか？",
      ko: "이 머신의 에이전트를 끌까요?",
      pl: "Wyłączyć agentów na tym komputerze?",
      "pt-BR": "Desativar os agentes nesta máquina?",
      ru: "Выключить агентов на этом компьютере?",
      sv: "Stänga av agenter på den här datorn?",
      zh: "关闭此机器上的智能体？",
    },
  },
  "Turn on local environment?": {
    en: "Turn on agents on this machine?",
    translations: {
      de: "Agenten auf diesem Rechner einschalten?",
      es: "¿Activar los agentes en esta máquina?",
      fr: "Activer les agents sur cette machine ?",
      ja: "このマシンのエージェントをオンにしますか？",
      ko: "이 머신의 에이전트를 켤까요?",
      pl: "Włączyć agentów na tym komputerze?",
      "pt-BR": "Ativar os agentes nesta máquina?",
      ru: "Включить агентов на этом компьютере?",
      sv: "Slå på agenter på den här datorn?",
      zh: "开启此机器上的智能体？",
    },
  },
  "The local environment is disabled.": {
    en: "Agents are turned off on this machine.",
    translations: {
      de: "Agenten sind auf diesem Rechner ausgeschaltet.",
      es: "Los agentes están desactivados en esta máquina.",
      fr: "Les agents sont désactivés sur cette machine.",
      ja: "このマシンではエージェントがオフになっています。",
      ko: "이 머신에서 에이전트가 꺼져 있습니다.",
      pl: "Agenci są wyłączeni na tym komputerze.",
      "pt-BR": "Os agentes estão desativados nesta máquina.",
      ru: "Агенты на этом компьютере выключены.",
      sv: "Agenter är avstängda på den här datorn.",
      zh: "此机器上的智能体已关闭。",
    },
  },
  // The start of a sentence, up to its port; {h1} stands for the port in the translations.
  "This environment runs on this computer, so localhost:": {
    en: "That machine is this one, so localhost:",
    translations: {
      de: "Das ist dieser Rechner, daher erreicht localhost:{h1} ihn bereits.",
      es: "Esa máquina es esta misma, así que localhost:{h1} ya la alcanza.",
      fr: "Cette machine est celle-ci, donc localhost:{h1} l’atteint déjà.",
      ja: "そのマシンはこのマシン自身なので、localhost:{h1} で既にアクセスできます。",
      ko: "그 머신이 바로 이 머신이므로 localhost:{h1}로 이미 접속할 수 있습니다.",
      pl: "To jest ten sam komputer, więc localhost:{h1} już do niego dociera.",
      "pt-BR": "Essa máquina é esta mesma, então localhost:{h1} já a alcança.",
      ru: "Это и есть этот компьютер, поэтому localhost:{h1} уже ведёт к нему.",
      sv: "Det är den här datorn, så localhost:{h1} når den redan.",
      zh: "那台机器就是这台机器，localhost:{h1} 已经可以访问它。",
    },
  },
  "Could not tell whether this environment runs on this computer.": {
    en: "Could not tell whether that machine is this one.",
    translations: {
      de: "Es ließ sich nicht feststellen, ob das dieser Rechner ist.",
      es: "No se pudo determinar si esa máquina es esta.",
      fr: "Impossible de déterminer si cette machine est celle-ci.",
      ja: "そのマシンがこのマシンかどうかを確認できませんでした。",
      ko: "그 머신이 이 머신인지 확인할 수 없습니다.",
      pl: "Nie udało się ustalić, czy to ten sam komputer.",
      "pt-BR": "Não foi possível determinar se essa máquina é esta.",
      ru: "Не удалось определить, этот ли это компьютер.",
      sv: "Det gick inte att avgöra om det är den här datorn.",
      zh: "无法确定那台机器是否就是这台机器。",
    },
  },
  "Link a machine to this environment": {
    en: "Link another machine to this one",
    translations: {
      de: "Einen weiteren Rechner mit diesem verknüpfen",
      es: "Vincular otra máquina a esta",
      fr: "Associer une autre machine à celle-ci",
      ja: "別のマシンをこのマシンにリンク",
      ko: "다른 머신을 이 머신에 연결",
      pl: "Powiąż inny komputer z tym",
      "pt-BR": "Vincular outra máquina a esta",
      ru: "Привязать другой компьютер к этому",
      sv: "Länka en annan dator till den här",
      zh: "将另一台机器关联到此机器",
    },
  },
  // Settings → Sidebar: Matter's own rows there group and order the list itself.
  "Project grouping": {
    en: "Combine matching repositories",
    translations: {
      de: "Gleiche Repositorys zusammenfassen",
      es: "Combinar repositorios coincidentes",
      fr: "Regrouper les dépôts identiques",
      ja: "同じリポジトリをまとめる",
      ko: "같은 저장소 묶기",
      pl: "Łącz pasujące repozytoria",
      "pt-BR": "Combinar repositórios correspondentes",
      ru: "Объединять одинаковые репозитории",
      sv: "Slå ihop matchande repon",
      zh: "合并相同仓库",
    },
  },
  "Project Grouping": {
    en: "Combine matching repositories",
    translations: {
      de: "Gleiche Repositorys zusammenfassen",
      es: "Combinar repositorios coincidentes",
      fr: "Regrouper les dépôts identiques",
      ja: "同じリポジトリをまとめる",
      ko: "같은 저장소 묶기",
      pl: "Łącz pasujące repozytoria",
      "pt-BR": "Combinar repositórios correspondentes",
      ru: "Объединять одинаковые репозитории",
      sv: "Slå ihop matchande repon",
      zh: "合并相同仓库",
    },
  },
  "Combine matching repositories across machines.": {
    en: "Show a repository that is on several machines as one project.",
    translations: {
      de: "Ein Repository, das auf mehreren Rechnern liegt, als ein Projekt anzeigen.",
      es: "Muestra como un solo proyecto un repositorio que está en varias máquinas.",
      fr: "Affiche comme un seul projet un dépôt présent sur plusieurs machines.",
      ja: "複数のマシンにある同じリポジトリを 1 つのプロジェクトとして表示します。",
      ko: "여러 머신에 있는 저장소를 하나의 프로젝트로 표시합니다.",
      pl: "Pokazuj repozytorium znajdujące się na kilku komputerach jako jeden projekt.",
      "pt-BR": "Mostra como um só projeto um repositório que está em várias máquinas.",
      ru: "Показывать репозиторий, который есть на нескольких компьютерах, как один проект.",
      sv: "Visa ett repo som finns på flera datorer som ett projekt.",
      zh: "将位于多台机器上的同一仓库显示为一个项目。",
    },
  },
  "Reset project grouping to default": {
    en: "Reset combining matching repositories to default",
    translations: {
      de: "Zusammenfassen gleicher Repositorys auf Standard zurücksetzen",
      es: "Restablecer la combinación de repositorios coincidentes al valor predeterminado",
      fr: "Réinitialiser le regroupement des dépôts identiques à la valeur par défaut",
      ja: "同じリポジトリをまとめる設定をデフォルトにリセット",
      ko: "같은 저장소 묶기 기본값으로 재설정",
      pl: "Zresetuj łączenie pasujących repozytoriów do domyślnego",
      "pt-BR": "Redefinir a combinação de repositórios correspondentes para o padrão",
      ru: "Сбросить объединение одинаковых репозиториев к значению по умолчанию",
      sv: "Återställ ihopslagning av matchande repon till standard",
      zh: "重置合并相同仓库为默认值",
    },
  },
  "Project order": {
    en: "Order in the project picker",
    translations: {
      de: "Reihenfolge in der Projektauswahl",
      es: "Orden en el selector de proyectos",
      fr: "Ordre dans le sélecteur de projets",
      ja: "プロジェクト選択メニューでの並び順",
      ko: "프로젝트 선택기 순서",
      pl: "Kolejność w selektorze projektów",
      "pt-BR": "Ordem no seletor de projetos",
      ru: "Порядок в меню выбора проекта",
      sv: "Ordning i projektväljaren",
      zh: "项目选择器中的排序",
    },
  },
  "Reset project order to default": {
    en: "Reset project picker order to default",
    translations: {
      de: "Reihenfolge der Projektauswahl auf Standard zurücksetzen",
      es: "Restablecer el orden del selector de proyectos al valor predeterminado",
      fr: "Réinitialiser l’ordre du sélecteur de projets à la valeur par défaut",
      ja: "プロジェクト選択メニューの並び順をデフォルトにリセット",
      ko: "프로젝트 선택기 순서 기본값으로 재설정",
      pl: "Zresetuj kolejność w selektorze projektów do domyślnej",
      "pt-BR": "Redefinir a ordem do seletor de projetos para o padrão",
      ru: "Сбросить порядок в меню выбора проекта к значению по умолчанию",
      sv: "Återställ projektväljarens ordning till standard",
      zh: "重置项目选择器排序为默认值",
    },
  },
};

/** Words the settings search and the command palette match, never shown: both names find a row. */
const SEARCH_TERMS = /^[a-z][\w ]*$/;
export const isSearchTerms = (text: string) =>
  SEARCH_TERMS.test(text) && text.split(" ").length >= 5 && !/\b(?:a|the|this|to|on)\b/.test(text);

/**
 * Upstream's sentences that say "computer" for one that runs Matter, as they read once "T3 Code" is
 * "Matter". Listed one by one: a bot's Computer and the device someone browses from keep the word.
 */
const COMPUTER_COPY: ReadonlySet<string> = new Set([
  "This computer is off",
  "No computer connected",
  "Turn it back on, or connect a different computer.",
  "Your agents run on your computer.",
  "Your agents run on your computer. Start Matter there first.",
  "Waiting for your computer…",
  "Run on your computer:",
  "this computer",
  "Your phone can reach this computer. Sign in to the app with the same account.",
  "Matter Connect is on for this computer. Sign in to the app with the same account.",
  "Matter Connect is on, but the app cannot reach this computer.",
  "Signed in. Share this computer so the app can reach it.",
  "This computer's server is not connected yet",
  ", so audio stays on this computer.",
  "Folders can only be referenced on a server running on this computer",
  "Could not finish sign-in on this computer. Try again.",
  "Run agents on this computer. Turn off to use Matter only with remote environments.",
  "Matter will restart without running a server on this computer. Any agents and terminals running here will stop, and other devices will no longer be able to connect to this computer. Your projects, history, and remote environments are unaffected.",
  "Matter will restart and start running a server on this computer again.",
  "Stop the computer from going to sleep while agents are working, and let it sleep once they finish. Closing a laptop lid still puts it to sleep.",
  "This environment is linked only to publish agent activity, so it cannot accept connections. On that computer, open Settings > Sharing & access and turn Matter Connect on.",
  "Offline for a while, so its Matter Connect tunnel was removed. Start Matter on that computer and update it to the latest version to reconnect.",
  "Sign in once to connect to all your computers.",
  "Connect to all your computers automatically.",
  "Stop the computer from sleeping while agents work. Closing a laptop lid still sleeps it.",
]);

export function rebrandMachineText(text: string): string {
  const own = Object.hasOwn(OWN_WORDING, text) ? OWN_WORDING[text] : undefined;
  if (own) return own.en;
  if (COMPUTER_COPY.has(text)) {
    return rebrandMachineWords(
      text.replace(/\b(c)omputer(?=s?\b)/gi, (_match, c) => (c === "C" ? "Machine" : "machine")),
    );
  }
  if (!/environment/i.test(text)) return text;
  return isSearchTerms(text) ? text : rebrandMachineWords(text);
}

type Replace = string | ((match: string, ...groups: string[]) => string);
type Rules = ReadonlyArray<readonly [RegExp, Replace]>;
const applyRules = (rules: Rules, text: string) =>
  rules.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement as string),
    text,
  );
const sameCase = (model: string, word: string) =>
  /^\p{Lu}/u.test(model) ? word[0]!.toUpperCase() + word.slice(1) : word;

/** Rewrites a masculine noun phrase as a feminine one, and the participles that agree with it. */
function feminine(language: {
  /** The nouns it replaces, without their plural "s" or "es". */
  readonly from: string;
  readonly to: string;
  readonly determiners: Readonly<Record<string, string>>;
  /** Adjectives that stand before the noun, and any that follow it or its verb. */
  readonly before: string;
  readonly after: string;
  readonly kinds: string;
  readonly agree: (word: string) => string;
  /** Words after which the noun phrase is a clause's subject. */
  readonly opensClause: string;
  readonly verb: string;
  /** Pronouns and relatives that point back at the noun. */
  readonly pronouns: Rules;
}): (text: string) => string {
  const { from, to, determiners, before, after, kinds, agree, opensClause, verb, pronouns } =
    language;
  const adjective = `(?:${after})s?(?!\\p{L})`;
  const leading = `(?:(?<!\\p{L})(?:${before})s?\\s+)*`;
  const determiner = `(?:(?<!\\p{L})(?:${Object.keys(determiners).join("|")})\\s+)?`;
  // "In the cloud", "SSH": what can stand between the noun and an adjective that agrees with it.
  const between = `(?:\\s+(?:${kinds}))?`;
  const phrase = new RegExp(
    `(${leading}${determiner}${leading})((?<!\\p{L})${from})((?:e?s)?)(?!\\p{L})(${between}(?:\\s+(?:\\{\\w+\\}\\s+)?(?:(?:y|et|e|o|ou|ya|déjà|já|no|não|non)\\s+)?${adjective})*)`,
    "giu",
  );
  const predicate = new RegExp(
    `((?:^|[.:;(¿]\\s*|,\\s+|(?<!\\p{L})(?:${opensClause})\\s*)(?:\\p{L}+\\s+){0,2}${to}s?(?:\\s+(?!(?:${verb})\\s)[\\p{L}{}’\\w]+){0,3}\\s+(?:${verb})\\s+(?:(?:pas|plus|ya|solo|déjà|já|encore|maintenant|désormais|actuellement|agora|ahora|mais|uniquement|seulement|apenas)\\s+)*)(${adjective}(?:\\s+(?:y|et|e|o|ou)\\s+${adjective})?)`,
    "giu",
  );
  const word = (match: string) => {
    const other = determiners[match.toLowerCase()];
    return other ? sameCase(match, other) : agree(match);
  };
  const adjectives = (text: string) => text.replace(/(?<![\p{L}{])\p{L}{3,}/gu, agree);
  const words = (text: string) => text.replace(/(?<!\{)\p{L}+/gu, word);
  return (text) =>
    applyRules(
      pronouns,
      text
        .replace(
          phrase,
          (_match, lead: string, noun: string, plural: string, tail: string) =>
            words(lead) +
            sameCase(noun, to) +
            (plural && "s") +
            // "The project and environment selected": a plural after a singular noun is about both.
            tail.replace(/(?<![\p{L}{])\p{L}{3,}/gu, (part) =>
              plural || !part.endsWith("s") ? agree(part) : part,
            ),
        )
        .replace(
          predicate,
          (_match, lead: string, participle: string) => lead + adjectives(participle),
        ),
    );
}

const spanish = feminine({
  from: "(?:entorno|ordenador)",
  to: "máquina",
  determiners: {
    el: "la",
    los: "las",
    un: "una",
    este: "esta",
    estos: "estas",
    ese: "esa",
    esos: "esas",
    del: "de la",
    al: "a la",
    ningún: "ninguna",
    algún: "alguna",
  },
  before: "otro|ambo|(?<!ahora )mismo|propio|único|vario|alguno|todo|(?<!de )nuevo",
  after:
    "remoto|disponible|local|locale|compatible|primario|completo|entero|propio|activo|listo|\\p{L}+[ai]d[oa]|abierto",
  kinds: "SSH|bearer|en la nube|de ejecución",
  agree: (word) => word.replace(/o(s?)$/, "a$1"),
  opensClause: "mientras|cómo|cuando|si|que|porque|pero|aunque|donde",
  verb: "(?:(?:ya|aún|todavía|solo|ahora|también)\\s+)?(?:no\\s+)?(?:(?:ya|aún|todavía)\\s+)?(?:está|esté|están|estén|es|son|fue|ha sido|sigue|quedó|queda|será)",
  pronouns: [
    [/(?<=\p{L}*máquinas?(?: (?:ya|no|aún|\p{L}+[ai]da))*) lo (?=\p{L}+(?:a|e|an|en) )/gu, " la "],
    [/(máquinas?(?: \p{L}+[ai]da)?) al (que|cual)(?!\p{L})/gu, "$1 a la $2"],
    [/(máquinas?(?: \p{L}+[ai]da)?) en el que(?!\p{L})/gu, "$1 en la que"],
    [/(máquinas(?: \p{L}+[ai]das)?) en los que(?!\p{L})/gu, "$1 en las que"],
    [/la máquina de (?=(?:cada|esta|la) máquina)/gu, ""],
    [/(máquina.*?cuando esté conectad|máquina, \{\w+\}, conectad)o(?!\p{L})/gsu, "$1a"],
    [/(máquinas?(?: \p{L}+[ai]da)?) del (que|cual)(?!\p{L})/gu, "$1 de la $2"],
    [/(máquina.*?) (en|a|de|con|desde|por|para) él(?!\p{L})/gsu, "$1 $2 ella"],
    [/(máquina.*?(?:Elige|Selecciona|Añade|Conecta|elige|Publica)) uno(?!\p{L})/gsu, "$1 una"],
    [/(máquina.*?(?:vincular|renombrar|gestionar|a conectar))lo(?!\p{L})/gsu, "$1la"],
    [/(está vinculad)o (?=esta máquina)/gu, "$1a "],
    [/(?<=^|\{\w+\}|: |⟨)(Máquinas vinculadas está desactivad)a/gu, "$1o"],
    [/(máquina.*?Ábre)lo(?!\p{L})/gsu, "$1la"],
    [/(encender)lo(?= o conecta otra máquina)/gu, "$1la"],
    [/(?<!\p{L})todos (?=tus máquinas)/gu, "todas "],
  ],
});

const portuguese = feminine({
  from: "(?:ambiente|computador)",
  to: "máquina",
  determiners: {
    o: "a",
    os: "as",
    um: "uma",
    este: "esta",
    estes: "estas",
    esse: "essa",
    esses: "essas",
    do: "da",
    dos: "das",
    no: "na",
    nos: "nas",
    ao: "à",
    aos: "às",
    pelo: "pela",
    pelos: "pelas",
    num: "numa",
    neste: "nesta",
    nesse: "nessa",
    deste: "desta",
    desse: "dessa",
    aquele: "aquela",
    daquele: "daquela",
    naquele: "naquela",
    nenhum: "nenhuma",
    algum: "alguma",
    alguns: "algumas",
    seu: "sua",
    seus: "suas",
  },
  before: "outro|ambo|mesmo|próprio|único|vário|todo|(?<!de )novo|antigo|doi",
  after:
    "remoto|disponível|disponívei|local|locai|compatível|compatívei|primário|inteiro|salvo|salva|próprio|ativo|pronto|\\p{L}+[ai]d[oa]|aberto",
  kinds: "SSH|bearer|na nuvem|de execução|de programação",
  agree: (word) => (/^dois$/i.test(word) ? sameCase(word, "duas") : word.replace(/o(s?)$/, "a$1")),
  opensClause: "enquanto|como|quando|se|que|porque|mas|embora|onde",
  verb: "(?:(?:já|ainda|agora|só)\\s+)?(?:não\\s+)?(?:está|esteja|estão|estejam|é|são|foi|foram|fica|ficou|será|estiver|ser|forem|for)",
  pronouns: [
    [/(esta máquina está vinculad)o/gu, "$1a"],
    [/(?<!\p{L})([dn])o(s?) (?=suas? máquina)/gu, "$1a$2 "],
    [/(Máquinas vinculadas está desativad)a/gu, "$1o"],
    [/(máquinas?(?: \p{L}+[ai]da)?) ao qual(?!\p{L})/gu, "$1 à qual"],
    [/(máquinas?(?: \p{L}+[ai]da)?) (d|n|pel)o qual(?!\p{L})/gu, "$1 $2a qual"],
    [
      /(máquina.*?)(?<!os dados|máquina|arquivos) (del|nel|com el|por el|a el)e(?!\p{L})/gsu,
      "$1 $2a",
    ],
    [/na máquina (?=da máquina)/gu, ""],
    [/na máquina (?=desta máquina)/gu, "n"],
    [/(?<!\p{L})ndesta/gu, "nesta"],
    [/na máquina de cada máquina/gu, "em cada máquina"],
    [/(máquina.*?quando) ele(?!\p{L})/gsu, "$1 ela"],
    [/(máquina.*?Publique) um (.*?) e ele(?!\p{L})/gsu, "$1 uma $2 e ela"],
    [/(máquina.*?quando estiver conectad|máquina, \{\w+\}, conectad)o(?!\p{L})/gsu, "$1a"],
    [/(máquina.*?(?:Escolha|Selecione|Adicione|Conecte)) um(?!\p{L})/gsu, "$1 uma"],
    [/(máquina.*?(?:vinculá|renomeá|gerenciá|disponibilizá|acessá))-lo(?!\p{L})/gsu, "$1-la"],
    [/(máquina.*?Abra)-o(?!\p{L})/gsu, "$1-a"],
    [/(Ligue)-o(?= novamente ou conecte outra máquina)/gu, "$1-a"],
    [/(?<!\p{L})todos [oa]s (?=suas máquinas)/gu, "todas as "],
    [/(O servidor desta máquina ainda não está conectad)a/gu, "$1o"],
    [/(histórico e máquinas remotas não são afetad)as/gu, "$1os"],
  ],
});

const FRENCH_FEMININE: Readonly<Record<string, string>> = {
  distant: "distante",
  distants: "distantes",
  local: "locale",
  locaux: "locales",
  principal: "principale",
  actuel: "actuelle",
  nouvel: "nouvelle",
  ancien: "ancienne",
  anciens: "anciennes",
  choisi: "choisie",
  choisis: "choisies",
  hors: "hors",
  nouveau: "nouvelle",
  nouveaux: "nouvelles",
  tout: "toute",
  tous: "toutes",
  distinct: "distincte",
  actifs: "actives",
  inscrit: "inscrite",
  inscrits: "inscrites",
  prêt: "prête",
  prêts: "prêtes",
  seul: "seule",
  seuls: "seules",
  éteint: "éteinte",
};
const french = feminine({
  from: "(?:environnement|ordinateur)",
  to: "machine",
  determiners: {
    un: "une",
    cet: "cette",
    l: "la",
    ce: "cette",
    du: "de la",
    au: "à la",
    aucun: "aucune",
    certains: "certaines",
    son: "sa",
    votre: "votre",
    vos: "vos",
    les: "les",
    des: "des",
    aux: "aux",
    ces: "ces",
    chaque: "chaque",
  },
  before: "ancien|nouvel|(?<!à )nouveau|autre|tou|tout|seul",
  after: `${Object.keys(FRENCH_FEMININE).join("|")}|compatible|disponible|indisponible|source|\\p{L}+ée?`,
  kinds: "SSH|bearer|cloud|d’exécution|de développement",
  agree: (word) =>
    FRENCH_FEMININE[word.toLowerCase()]
      ? sameCase(word, FRENCH_FEMININE[word.toLowerCase()]!)
      : word.replace(/é(s?)$/, "ée$1"),
  opensClause: "pendant que|quand|lorsque|si|que|qu’|car|mais|dont|où|auquel|comment",
  verb: "(?:ne\\s+|n’)?(?:est|soit|sont|soient|sera|seront|reste)(?:\\s+(?:pas|plus))?|(?:n’)?(?:a|ont)(?:\\s+(?:pas|plus))?\\s+(?:bien\\s+)?été|(?:peu|doi)(?:ven)?t\\s+être",
  pronouns: [
    [
      /(?<!\p{L})([Dd])ans (?=(?:cette|la|une|chaque|toutes les|les|certaines|des|vos|votre|d’autres|une autre|la même|quelle) (?:autres? )?machines?(?!\p{L}))/gu,
      (_match, d) => (d === "D" ? "Sur " : "sur "),
    ],
    [/(machine.*?-en) un(?!\p{L})/gsu, "$1 une"],
    [/(machines?(?: \p{L}+ée)?) auquel(?!\p{L})/gu, "$1 à laquelle"],
    [/(machines(?: \p{L}+ées)?) auxquels(?!\p{L})/gu, "$1 auxquelles"],
    [/(?<!\p{L})([Tt])out (?=la machine)/gu, "$1oute "],
    [/(Machines associées (?:y )?est désactivé)e/gu, "$1"],
    [/la machine de (?=(?:cette|chaque|la) machine)/gu, ""],
    [/(machines (?:doivent être|ont été)) mis (?=à jour)/gu, "$1 mises "],
    [/(machine n’a pas pu être) mis (?=à jour)/gu, "$1 mise "],
    [
      /(cette machine\. S)’il a été désinscrit(.*?associez)-le(?!\p{L})/gsu,
      "$1i elle a été désinscrite$2-la",
    ],
    [/(machine[^.]*? ; )il (?=ne )/gu, "$1elle "],
    [/(machine.*?qu)’il est reconnecté(?!\p{L})/gsu, "$1’elle est reconnectée"],
    [/(machine.*?-en une .*? et )il(?!\p{L})/gsu, "$1elle"],
    [/(machine, \{\w+\}, connecté)(?!\p{L})/gu, "$1e"],
    [/(machine.*?sans) le (?=quitter)/gsu, "$1 la "],
    [
      /(machine.*?) pour le (rendre|renommer|gérer|voir|retirer|associer|connecter)/gsu,
      "$1 pour la $2",
    ],
    [/(machine.*?(?:Ouvrez|Ajoutez|Reconnectez|Sélectionnez|Désactivez))-le(?!\p{L})/gsu, "$1-la"],
    [/(machine.*?) s’il en a un(?!\p{L})/gsu, "$1 si elle en a un"],
    [/(machine.*?texte) le quitte/gsu, "$1 la quitte"],
    [/(Rallumez)-le(?= ou connectez une autre machine)/gu, "$1-la"],
    [/(machine.*?(?:puisse|puis)) le (?=joindre|laisse)/gsu, "$1 la "],
  ],
});

const GERMAN_PLURAL_DATIVE =
  /((?<!\p{L})(?:auf|in|von|mit|aus|zu|zwischen|bei|an|nach|außer)\s+(?:(?:den|diesen|allen|deinen|ihren|\p{L}+en|\{\w+\})\s+)*(?:\p{L}+-)*)Umgebungen(?!\p{L})/giu;
const GERMAN_DATIVE_LEAD =
  "auf|in|von|mit|aus|zu|bei|an|nach|seit|unter|gegenüber|neben|vor|hinter|über|außer";
const GERMAN: Rules = [
  [/Umgebungsvariable/g, "\uE000"],
  [
    /((?:Remote|SSH|Cloud|Relay|Server|Windows|Offline|Connect|Code|Coding|Pull-Request|Bearer|Nightly)-)Umgebung/g,
    "$1Rechner§",
  ],
  [/(?<!\p{L})(Quell|Ausführungs|Transkriptions|Nutzungs)umgebung/gu, "$1rechner§"],
  [/Umgebungs-/g, "Rechner-"],
  [/Umgebungsserver/g, "Rechnerserver"],
  [/Umgebungsübergreifend/g, "Rechnerübergreifend"],
  [/Umgebungs(?=\p{L})/gu, "Rechner"],
  [/umgebungs(?=\p{L})/gu, "rechner"],
];

const GERMAN_PRONOUNS: Rules = [
  [/(Rechner, (?:mit|auf|von|zu|an|in|aus) )der(?!\p{L})/gu, "$1dem"],
  [/(Rechner(?: \p{L}+)?, um )ihr(?=(?:e|en|em|er|es)? )/gu, "$1sein"],
  [/(auf dem (?:jeweiligen )?Rechner) des Rechners/gu, "$1"],
  [/auf dem Rechner dieses Rechners/gu, "auf diesem Rechner"],
  [/(Rechner, (?:für|in|auf|an) )die(?= )/gu, "$1den"],
  [/(Rechner ab, )die(?= )/gu, "$1den"],
  [/(Rechner wieder her, )die(?= )/gu, "$1der"],
  [/(Rechners? öffnen, der )ihr(?= )/gu, "$1sein"],
  [/(Rechner in )ihren(?= .*?um )/gu, "$1seinen"],
  [/(Rechner.*?um )sie (über)/gsu, "$1ihn $2"],
  [/(Rechner.*?ohne )sie (zu verlassen)/gsu, "$1ihn $2"],
  [/(Rechner.*?(?:sobald|wenn)) sie(?= (?:wieder |erneut )?verbunden ist)/gsu, "$1 er"],
  [/(Rechner\. Falls )sie (.*?, verknüpfe )sie(?!\p{L})/gsu, "$1er $2ihn"],
  [/(Rechner läuft.*?erreicht \S+ )sie(?!\p{L})/gsu, "$1ihn"],
  [
    /((?:Rechner|Umgebungen).*?Veröffentliche) einen? (.*?)dann erscheint (?:sie|er)/gsu,
    "$1 einen $2dann erscheint er",
  ],
  [/(Rechner oder verbinde )sie(?!\p{L})/gu, "$1ihn"],
  [/(Rechner.*?um seine Modelle und )ihren(?!\p{L})/gsu, "$1seinen"],
  [/(Rechner ist nicht verbunden, oder diese Verbindung kann )ihre(?!\p{L})/gu, "$1seine"],
  [
    /(Die Anweisungen|Anweisungen), die jeden ausgewählten Rechner/gu,
    "$1, die jeder ausgewählte Rechner",
  ],
  [/(Rechner zu )ihrer(?!\p{L})/gu, "$1seiner"],
  [/(auf diesem Rechner kann |Rechner, um [^.]*?, aus denen )ihre(?!\p{L})/gu, "$1seine"],
  [
    /(Rechner.*?um )sie (erneut zu verknüpfen|umzubenennen|zu verwalten|zu verknüpfen|zu verwenden|zu sehen)/gsu,
    "$1ihn $2",
  ],
  [/(Rechner.*?(?:Wähle|Verbinde|Füge)) eine(?=[ ,.])/gsu, "$1 einen"],
  [/(Rechner.*?(?:Öffne|Wähle|Verbinde|Aktualisiere|Starte|Entferne)) sie(?!\p{L})/gsu, "$1 ihn"],
  [/(Rechner heruntergeladen, )die (.*?)sie verlässt/gsu, "$1der $2ihn verlässt"],
  [/(?<!\p{L})aus ((?:diesem|dem|deinem) Rechner)(?= (?:entfernt|gelöscht))/gu, "von $1"],
  [/(?<!\p{L})([Vv])on dem (?=Rechner)/gu, "$1om "],
];

/** German: "Umgebung" is feminine and "Rechner" masculine, so case has to be told apart. */
function german(input: string): string {
  let text = input
    .replace(/Argumente und Umgebung/g, "Argumente und \uE001")
    .replace(GERMAN_PLURAL_DATIVE, "$1Rechnern");
  text = applyRules(GERMAN, text);
  text = text.replace(/((?:R|r)echner)§en/g, "$1").replace(/((?:R|r)echner)§/g, "$1Umgebung");
  // `lead` is what comes before the noun phrase, which decides its case.
  text = text.replace(
    /(?<!\p{L})((?:(?:der|die|den|dieser|diese|einer|eine|jeder|jede|keiner|keine|deiner|deine|ihrer|ihre|seiner|seine|jener|welcher|welche|zur)(?:\s+(?!(?:die|der|dies|jed|ein|kein|dein|ihr|sein)\p{L}*\s)(?:\p{L}+e[nr]?))??\s+|(?:\p{L}+e)\s+)?)((?:[\p{L}\d]+-)*(?:\p{L}*rechner)?)Umgebung(?!\p{L})/giu,
    (match, determiner: string, compound: string, offset: number, whole: string) => {
      const noun = compound || "Rechner";
      const words = determiner.trim().split(/\s+/).filter(Boolean);
      const lead = whole.slice(0, offset);
      const rest = whole.slice(offset + match.length);
      const opens = /(?:^|[.:!?…„(]\s*|\n)$/.test(lead);
      const subordinate =
        /(?<!\p{L})(?:während|wenn|dass|ob|bis|sobald|solange|weil|falls|da|damit|obwohl|, (?:den|das|dem|deren|dessen)|, die (?=jede)|(?:mit|auf|von|zu|aus) (?:dem|der|denen)|sich|ist|wird|war|wurde)\s+$/iu.test(
          lead,
        );
      const finite =
        /^(?:\s+\{\w+\})?\s+(?:(?:dieses|des|der|von)\s+\S+\s+)?(?:ist|hat|wird|kann|muss|war|wurde|soll|läuft|\p{Ll}+te?(?!\p{L}))/u.test(
          rest,
        );
      const alone = opens && /^\s*(?:[).…]|$)/.test(rest);
      const relative = /^, [^,]*?, (?:ist|hat|wird|kann)(?!\p{L})/u.test(rest);
      const named = /^\s+(?:verbunden|ausgewählt|gefunden|verfügbar)(?!\p{L})/u.test(rest);
      const nominative =
        alone ||
        (opens && (relative || named)) ||
        (opens || /[,–]\s*$|(?<!\p{L})(?:und|aber|oder|denn|doch)\s+$/u.test(lead)
          ? finite
          : subordinate);
      const [first = "", ...adjectives] = words;
      const low = first.toLowerCase();
      const strong = (stem: string, article: string) => {
        const adjective = adjectives
          .map((word) =>
            nominative
              ? /^(?:ein|kein|dein|ihr|sein)/.test(article)
                ? word.replace(/e$/, "er")
                : word
              : word.replace(/e$/, "en"),
          )
          .join(" ");
        return `${sameCase(first, stem + article)}${adjective ? ` ${adjective}` : ""} ${noun}`;
      };
      if (!first) return noun;
      if (low === "zur") return `${sameCase(first, "zum")} ${[...adjectives, noun].join(" ")}`;
      if (/^(?:der|dieser|einer|jeder|keiner|deiner|ihrer|seiner|jener|welcher)$/.test(low)) {
        const stem = low.slice(0, -2);
        const dative =
          new RegExp(`(?<!\\p{L})(?:${GERMAN_DATIVE_LEAD})\\s+$`, "iu").test(lead) ||
          /(?<!\p{L})(?:Erlaube|Gib)\s+$/u.test(lead) ||
          !/(?:\p{Lu}[\p{L}-]*|\}|“)\s+$/u.test(lead);
        const article = low === "der" ? (dative ? "dem" : "des") : stem + (dative ? "em" : "es");
        return `${sameCase(first, article)} ${[...adjectives, noun].join(" ")}${dative ? "" : "s"}`;
      }
      if (low === "die") return strong("", nominative ? "der" : "den");
      if (/^(?:diese|jede|welche)$/.test(low)) {
        return strong("", low.slice(0, -1) + (nominative ? "er" : "en"));
      }
      if (/^(?:eine|keine|deine|ihre|seine)$/.test(low)) {
        return strong("", low.slice(0, -1) + (nominative ? "" : "en"));
      }
      // An adjective with no article, as in a title.
      const object =
        /(?<!\p{L})als\s+$/u.test(lead) ||
        (/^\s+(?:zu\s+)?\p{Ll}+en(?!\p{L})/u.test(rest) && !named);
      return `${first.replace(/e$/, object ? "en" : "er")} ${noun}`;
    },
  );
  return applyRules(GERMAN_PRONOUNS, text)
    .replace(/Umgebungen/g, "Rechner")
    .replace(/(?<!\p{L})umgebungen/gu, "rechner")
    .replace(
      /(?<!\p{L})([Ii])[nm](\s+(?:(?:dem|diesem|einem|jedem|deinem|den|allen)\s+)?(?:\p{L}+en\s+){0,2}(?:\p{L}+-)*(?:\p{L}*r|R)echnern?(?!\p{L}))/gu,
      (_m, i: string, rest: string) => `${i === "I" ? "A" : "a"}uf${rest}`,
    )
    .replace(/(?<=\p{L})computer(?=n|s|(?!\p{L}))/gu, "rechner")
    .replace(/(?<!\p{L})Computer(?=n|s|(?!\p{L}))/gu, "Rechner")
    .replace(/\uE000/g, "Umgebungsvariable")
    .replace(/\uE001/g, "Umgebung");
}

const POLISH: Rules = [
  [/zmienn(\p{L}+) środowiskow/gu, "zmienn$1 \uE000"],
  [
    /(?<!\p{L})([Ww]) (?=(?:\p{L}+ (?:\p{L}+ )?)?środowisk(?:u|ach)(?!\p{L}))/gu,
    (_m, w) => (w === "W" ? "Na " : "na "),
  ],
  [/(?<!\p{L})([Tt])o (?=(?:\p{L}+ )?środowisko)/gu, "$1en "],
  [/(?<!\p{L})([Żż])adne (?=(?:\p{L}+ )?środowisko)/gu, "$1aden "],
  [/(?<!\p{L})([Jj])edno (?=(?:\p{L}+ )?środowisko)/gu, "$1eden "],
  [/(?<!\p{L})([Oo]statni|[Pp]oprzedni|[Oo]dpowiedni)e (?=środowisko)/gu, "$1 "],
  [/(\p{L}+[kg])ie (?=(?:\p{L}+e )?środowisko)/gu, "$1i "],
  [/(\p{L}*[^i\s])e (?=(?:\p{L}+[^i\s]e )?środowisko)/gu, "$1y "],
  [/(\p{L}*[^i\s])e (?=środowisko)/gu, "$1y "],
  [
    /(\p{L}+)(?:ło|ne) (?=(?:jest )?(?:\p{L}+[yi] |ten )środowisko)/gu,
    (m) => m.replace("ło ", "ł ").replace("ne ", "ny "),
  ],
  [/(środowisko.*?) \(niedostępne\)/gsu, "$1 (niedostępny)"],
  [/(środowisko(?: \{\w+\})? nie )mogło/giu, "$1mógł"],
  [/(środowisko(?: \{\w+\})? \p{L}+[aeiouyó]ł)o(?!\p{L})/giu, "$1"],
  [/(środowisko(?: \{\w+\})? (?!offline|online)\p{L}+[ntw])e(?=[.,:;)]|$)/giu, "$1y"],
  [/(środowisko(?: \{\w+\})? jest \p{L}+[ntw]e i \p{L}+[ntw])e(?!\p{L})/giu, "$1y"],
  [/(środowisk\p{L}+, z którego pochodzi, (?:nie jest|jest teraz) \p{L}+[nt])e(?!\p{L})/giu, "$1y"],
  [
    /(środowisko, dla którego )było przeznaczone, nie jest dostępne/giu,
    "$1był przeznaczony, nie jest dostępny",
  ],
  [/(środowisku, któr)e (może|otrzymał)o?(?!\p{L})/giu, "$1y $2"],
  [/(środowisko.*?aby był)o dostępne/gisu, "$1 dostępny"],
  [/(środowiska.*?Opublikuj) jedno(?!\p{L})/gisu, "$1 jeden"],
  [
    /(środowisko(?: \{\w+\})?(?: \p{L}+)?) (zdalne|lokalne|źródłowe|podstawowe|połączone|wybrane|główne|dostępne|obsługujące|nieobsługujące|bieżące|wykonawcze)(?!\p{L})/giu,
    (_m, a, b) => `${a} ${b!.replace(/e$/, "y")}`,
  ],
  [
    /(środowisko(?: \{\w+\})?[^.,;:]*?) (był|został|mógł|zwrócił|odrzucił|odpowiedział|zgłosił|zaakceptował|wydał|otrzymał|przestał|udostępnił)o(?!\p{L})/giu,
    "$1 $2",
  ],
  [
    /(środowisko(?: \{\w+\})?[^.,;:]*? (?:jest|było|był|zostanie|został|będzie)(?: (?:już|teraz|nadal|tylko|obecnie))*) (?!offline|online)(\p{L}+(?:n|t|w))e(?!\p{L})/giu,
    "$1 $2y",
  ],
  [/(?<=(?:\p{L}+(?:ych|ich)|wielu|kilku) )środowisk(?!\p{L})/gu, "komputerów"],
  [/środowisk(?!\p{L})/gu, "komputerów"],
  [/Środowisk(?!\p{L})/gu, "Komputerów"],
  [/(?<=(?<!\p{L})ze? )środowiska(?!\p{L})/gu, "komputera"],
  [/(?<=(?:nia|nie|dla|z|do|od) \{\w+\} )środowiska(?!\p{L})/gu, "komputera"],
  [
    /(?<=(?:\p{L}(?:[ntwłż]|sz|cz|dz)e|[Kk]tóre|#|(?<!\p{L})te|[kg]ie|Twoje|twoje|Wasze|\}|dwa|trzy|cztery|oba|są|ich|tylko|\p{L}(?:uj|cz|erz|ież|aż|iń|knij|eraj)) )środowiska(?!\p{L})/gu,
    "komputery",
  ],
  [/(?<=ego )środowiska(?!\p{L})/gu, "komputera"],
  [/Środowiska(?!\p{L})/gu, "Komputery"],
  [/środowiska(?!\p{L})/gu, "komputera"],
  [/(?<=(?:temu|dzięki|ku|przeciw) )środowisku/g, "komputerowi"],
  [/środowisku/g, "komputerze"],
  [
    /środowisk(iem|o|om|ach|ami)(?!\p{L})/gu,
    (_m, e) => `komputer${{ iem: "em", o: "", om: "om", ach: "ach", ami: "ami" }[e!]}`,
  ],
  [
    /Środowisk(iem|o|om|ach|ami|u)(?!\p{L})/gu,
    (_m, e) => `Komputer${{ iem: "em", o: "", om: "om", ach: "ach", ami: "ami", u: "ze" }[e!]}`,
  ],
  [/(?<!\p{L})([Zz])e (?=komputer)/gu, "$1 "],
  [/(?<!\p{L})w (?=jednym z (?:\p{L}+ )?komputerów|\{\w+\} z \{\w+\} komputerów)/gu, "na "],
  [/(komputer.*?(?:Wybierz|Otwórz|powiązać|Połącz|Dodaj|Uruchom|nazwę)) je(?!\p{L})/gsu, "$1 go"],
  [/(komputera), które (.*?) poza nie(?!\p{L})/gsu, "$1, który $2 poza niego"],
  [/(komputer.*?działa) w nim/gsu, "$1 na nim"],
  [/na komputerze każdego komputera/gu, "na każdym komputerze"],
  [/na komputerze tego komputera/gu, "na tym komputerze"],
  [/na komputerze komputera/gu, "na komputerze"],
  [/(?<!\p{L})([Ww])e (?=wszystkich komputerach)/gu, (_m, w) => (w === "W" ? "Na " : "na ")],
  [/argumenty i komputer(?!\p{L})/gu, "argumenty i środowisko"],
  [/\uE000/gu, "środowiskow"],
];

const RUSSIAN: Rules = [
  [/(переменн\p{L}+) окружения/gu, "$1 \uE000"],
  [
    /(?<!\p{L})([Вв]) (\p{L}+)ой среде(?!\p{L})/gu,
    (_m, v, a) => `${v === "В" ? "На" : "на"} ${a}ом компьютере`,
  ],
  [/(?<!\p{L})([Вв]) (?=(?:\p{L}+[ое]е|это) окружение)/gu, (_m, v) => (v === "В" ? "На " : "на ")],
  [
    /(?<!\p{L})в (?=(?:одном|любом) из (?:\p{L}+ )?окружений|\{\w+\} из \{\w+\} окружений)/gu,
    "на ",
  ],
  [/(?<!\p{L})([Уу])наследовано из (?=окружения)/gu, "$1наследовано от "],
  [/(?<!\p{L})нужно (?=(?:\p{L}+ )?окружение)/gu, "нужен "],
  [/(?<!\p{L})([Оо])тветило (?=(?:\p{L}+ )?окружение)/gu, "$1тветил "],
  [/(\p{L}+н)о (?=это окружение)/gu, "$1 "],
  [/(?<!\p{L})([Вв])сё (?=окружение)/gu, "$1есь "],
  [/(?<!\p{L})([Дд]руг|[Оо]сновн)ое (?=окружение)/gu, "$1ой "],
  [
    /(?<!\p{L})([Вв])о? (?=(?:\p{L}+ (?:\p{L}+ )?)?окружени(?:и|ях)(?!\p{L}))/gu,
    (_m, v) => (v === "В" ? "На " : "на "),
  ],
  [
    /(?<!\p{L})(?<!(?:одн|люб)\p{L}+ |\} |, )([Ии])з (?=(?:\{\w+\} )?(?:\p{L}+ )?окружени)/gu,
    (_m, i) => (i === "И" ? "С " : "с "),
  ],
  [/(?<!\p{L})([Ээ])то (?=(?:\p{L}+ )?окружение)/gu, "$1тот "],
  [/(?<!\p{L})([Оо])дно (?=(?:\p{L}+ )?окружение)/gu, "$1дин "],
  [/(?<!\p{L})([Нн])и одно (?=(?:\p{L}+ )?окружение)/gu, "$1и один "],
  [/(\p{L}+[кгх])ое (?=(?:\p{L}+ое )?окружение)/gu, "$1ий "],
  [/(окружение не смог)ло/giu, "$1"],
  [/(окружение.*?) \(недоступно\)/giu, "$1 (недоступен)"],
  [/(\p{L}+)ее (?=окружение)/gu, "$1ий "],
  [/(\p{L}+)ое (?=(?:\p{L}+(?:ое|ый|ий) )?окружение)/gu, "$1ый "],
  [/(\p{L}+)ое (?=окружение)/gu, "$1ый "],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (\p{L}+[аеиояу]л)ось(?!\p{L})/giu, "$1 $2ся"],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) ((?:\p{L}+[аеиояу])л)о(?!\p{L})/giu, "$1 $2"],
  [
    /(окружение(?: \{\w+\})?[^.,;:]*?) (добавл|обнаруж|установл|получ|настро)ено(?!\p{L})/giu,
    "$1 $2ен",
  ],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (\p{L}+?)ено и (\p{L}+?)ено(?!\p{L})/giu, "$1 $2ён и $3ён"],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (\p{L}+?)ено(?!\p{L})/giu, "$1 $2ён"],
  [/(окружение, (?:из которого [^,]*|\{\w+\}),(?: не)? подключ)ено(?!\p{L})/giu, "$1ён"],
  [/(окружение, [^,]*,(?: сейчас)? недоступ)но(?!\p{L})/giu, "$1ен"],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (забыт|готов)о(?!\p{L})/giu, "$1 $2"],
  [/(окружении, котор)ое (может|получил)о?(?!\p{L})/giu, "$1ый $2"],
  [/(окружения, )в которое/giu, "$1на который"],
  [/(окружение.*?чтобы )оно стало доступно/giu, "$1он стал доступен"],
  [/(окружени.*?(?:когда|и)) оно(?!\p{L})/giu, "$1 он"],
  [/(?<=\p{L}-)окружения (?=доступны)/gu, "компьютеры "],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (\p{L}+?)(а|я)но(?!\p{L})/giu, "$1 $2$3н"],
  [/(окружение(?: \{\w+\})?[^.,;:]*?) (недоступ|доступ)но(?!\p{L})/giu, "$1 $2ен"],
  [/(?<=(?:ого|его) )окружения(?!\p{L})/gu, "компьютера"],
  [
    /(?<=(?:(?<!данн)ые|[кгхшщ]ие|[Вв]се|[Ээ]ти|оба|их|\p{L}(?:ть|йте|ите)) )окружения(?!\p{L})/gu,
    "компьютеры",
  ],
  [/Окружения(?!\p{L})/gu, "Компьютеры"],
  [/окружения(?!\p{L})/gu, "компьютера"],
  [
    /(о|О)кружени(е|ю|ем|и|й|ях|ями|ям)(?!\p{L})/gu,
    (_m, o, e) =>
      `${o === "О" ? "К" : "к"}омпьютер${{ е: "", ю: "у", ем: "ом", и: "е", й: "ов", ях: "ах", ями: "ами", ям: "ам" }[e!]}`,
  ],
  [/старых сред(?!\p{L})/gu, "старых компьютеров"],
  [/подходящих сред(?!\p{L})/gu, "подходящих компьютеров"],
  [/(?<!\p{L})среде(?!\p{L})/gu, "компьютере"],
  [/на компьютере этого компьютера/gu, "на этом компьютере"],
  [/на компьютере каждого компьютера/gu, "на каждом компьютере"],
  [/на компьютере компьютера/gu, "на компьютере"],
  [/(?<!\p{L})с (?=всех компьютеров)/gu, "со "],
  [/(компьютер.*?) в нём(?!\p{L})/gsu, "$1 на нём"],
  [/(компьютер), которое/gu, "$1, который"],
  [/аргументы и компьютер(?!\p{L})/gu, "аргументы и окружение"],
  [/\uE000/gu, "окружения"],
];

const SWEDISH: Rules = [
  [/miljövariab/gi, "\uE000"],
  [
    /(?<!\p{L})([Ii]) (?=(?:(?:den|de|en|ett|alla|varje|vissa|några|andra|här|valda|någon|annan|din|dina|samma|primära|länkad|länkade|vald|ansluten|anslutna|aktuella|lokala|ursprungliga|befintlig)\s+)*(?:\p{L}+-)?\p{L}*miljö(?:n|er|erna)?(?!\p{L}))/gu,
    (_m, i) => (i === "I" ? "På " : "på "),
  ],
  [/miljö(?=er|n|s|(?!\p{L}))/gu, "dator"],
  [/Miljö(?=er|n|s|(?!\p{L}))/gu, "Dator"],
  [/miljö/g, "dator"],
  [/Miljö/g, "Dator"],
  [/argument och dator(?!\p{L})/gu, "argument och miljö"],
  [/\uE000/g, "miljövariab"],
];

const JAPANESE: Rules = [
  [/環境変数/g, "\uE000"],
  [/(個|つ)の((?:[^\s、。]{0,8}?)環境)/g, "台の$2"],
  [/環境|コンピューター/g, "マシン"],
  [/マシン(?:自体)?の(?:マシン|コンピューター)/g, "マシン"],
  [/\uE000/g, "環境変数"],
];
const KOREAN: Rules = [
  [/환경(?!\s*변수|\s*설정|설정)/g, "머신"],
  [/환경\s*설정/g, "머신 설정"],
  [
    /컴퓨터(가|를|는|와|로)?/g,
    (_m, end) => `머신${end ? { 가: "이", 를: "을", 는: "은", 와: "과", 로: "으로" }[end]! : ""}`,
  ],
  [/머신의 머신/g, "머신"],
  [/인수와 머신/g, "인수와 환경"],
];
const CHINESE: Rules = [
  [/环境变量/g, "\uE000"],
  [
    /个((?:所选|已选|选中的|选中|选定的|没有链接的|已关联的|关联的|已关联|关联|已连接的|已连接|远程|云端|其他)*)环境/g,
    "台$1机器",
  ],
  [/环境|电脑/g, "机器"],
  [/一个(?=(?:不再使用的|执行)机器)/g, "一台"],
  [/机器(?:自身的|自己的|所在的?|的)机器/g, "机器"],
  [/参数和机器/g, "参数和环境"],
  [/\uE000/g, "环境变量"],
];

const TRANSLATE: Readonly<Record<string, (text: string) => string>> = {
  de: german,
  es: (text) =>
    spanish(
      text
        .replace(/argumentos y su entorno/g, "argumentos y su \uE000")
        .replace(/ y entorno(?= seleccionados)/g, " y la máquina"),
    ).replace("\uE000", "entorno"),
  fr: (text) =>
    french(
      text
        .replace(/arguments et son environnement/g, "arguments et son \uE000")
        .replace(/(?<!\p{L})([Ll])’(?=environnement|ordinateur)/gu, "$1a ")
        .replace(/(?<!\p{L})([Dd])’(?=environnement|ordinateur)/gu, "$1e "),
    ).replace("\uE000", "environnement"),
  ja: (text) => applyRules(JAPANESE, text),
  ko: (text) => applyRules(KOREAN, text),
  pl: (text) => applyRules(POLISH, text),
  "pt-BR": (text) =>
    portuguese(text.replace(/argumentos e o ambiente dele/g, "argumentos e o \uE000")).replace(
      "\uE000",
      "ambiente dele",
    ),
  ru: (text) => applyRules(RUSSIAN, text),
  sv: (text) => applyRules(SWEDISH, text),
  zh: (text) => applyRules(CHINESE, text),
};

/** What an English message's translations need: its own wording, the word rules, or nothing. */
export function machineTerms(english: string): OwnWording | "words" | null {
  if (Object.hasOwn(OWN_WORDING, english)) return OWN_WORDING[english]!;
  return rebrandMachineText(english) === english ? null : "words";
}

export function translateMachineTerms(
  locale: string,
  text: string,
  terms: OwnWording | "words" = "words",
): string {
  const own = terms === "words" ? undefined : terms.translations?.[locale];
  // A sentence that ends in a value keeps it: `{h1}` stands for one (rebrandCatalogSentence).
  if (own) return own.includes("{h") ? own : own + (/(?:\{h\d+\})+$/.exec(text)?.[0] ?? "");
  // An entry nobody translated yet still holds the English words.
  if (/\benvironments?\b/i.test(text)) return rebrandMachineText(text);
  return TRANSLATE[locale]?.(text) ?? text;
}
