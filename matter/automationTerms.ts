// Scheduled work has one name in Matter: Automations. Upstream says "Scheduled tasks" and Matter's
// bots said "Routines"; matter/rebrand.ts and matter/mobile-rebrand-babel.cjs apply these rules to
// translated copy only, and to the other languages' catalogs through `translateAutomationTerms`.

/** Files where a bare "task" is a scheduled one, never a card on the Tasks board. */
export const SCHEDULED_TASK_FILE =
  /\/(?:components\/settings\/(?:ScheduledTasksSettings\.tsx|scheduledTasksSettings\.logic\.ts)|features\/settings\/(?:SettingsScheduledTasksRouteScreen\.tsx|ScheduledTask[A-Za-z]*\.tsx?|scheduled-?[Tt]ask[A-Za-z-]*\.ts)|features\/matter\/app\/settings\/scheduled\/[^/]+)$/;

const CREATE_PHRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bSchedule a task\b/g, "Create an automation"],
  [/\bschedule a task\b/g, "create an automation"],
  [/\bScheduled a task\b/g, "Created an automation"],
  [/\bScheduling a task\b/g, "Creating an automation"],
  [/\bscheduling a task\b/g, "creating an automation"],
];

// "Routine actions" and "routine work" are ordinary English, not the feature.
const AUTOMATION =
  /\b(?:(a)\s+)?((?:scheduled\s+(?:routine|task)|routine)(s?))\b(?!\s+(?:actions?|work)\b)/gi;
// "Part of this task" is the work a run did.
const LOCAL_TASK = /(?<!part of this )\b(?:(a)\s+)?(task(s?))\b/gi;

const rename = (match: string, article: string | undefined, noun: string, plural: string) => {
  const name = `${/^[A-Z]/.test(noun) ? "A" : "a"}utomation${plural}`;
  return article ? `${article}n ${name}` : name;
};

export function rebrandAutomationText(text: string, isScheduledTaskFile = false): string {
  let result = text;
  for (const [pattern, replacement] of CREATE_PHRASES) {
    result = result.replace(pattern, replacement);
  }
  result = result.replace(AUTOMATION, rename);
  return isScheduledTaskFile ? result.replace(LOCAL_TASK, rename) : result;
}

type Rules = ReadonlyArray<readonly [RegExp, string]>;

// Each language's word for the renamed thing, in the forms its catalogs use. `task` holds the bare
// word, for the files above and for "schedule a task". `Automations` had a translation already.
const TRANSLATED: Record<string, { readonly named: Rules; readonly task: Rules }> = {
  de: {
    named: [
      [/ereignisroutine/g, "ereignisautomatisierung"],
      [/Ereignisroutine/g, "Ereignisautomatisierung"],
      [/\bgeplanter Aufgaben\b/g, "von Automatisierungen"],
      [/\bgeplante[n]? (?:Aufgaben|Routinen)\b|\bRoutinen\b/gi, "Automatisierungen"],
      [/\bgeplante[nr]? Aufgabe\b|\bRoutine\b/gi, "Automatisierung"],
    ],
    task: [
      [/\bAufgaben\b/g, "Automatisierungen"],
      [/\bAufgabe\b/g, "Automatisierung"],
    ],
  },
  es: {
    named: [
      [/\b(?:tareas|rutinas) programadas\b|\brutinas\b/g, "automatizaciones"],
      [/\b(?:Tareas|Rutinas) programadas\b|\bRutinas\b/g, "Automatizaciones"],
      [/\btarea programada\b|\brutina\b/g, "automatización"],
      [/\bTarea programada\b|\bRutina\b/g, "Automatización"],
    ],
    task: [
      [/\btareas\b/g, "automatizaciones"],
      [/\bTareas\b/g, "Automatizaciones"],
      [/\btarea\b/g, "automatización"],
      [/\bTarea\b/g, "Automatización"],
    ],
  },
  fr: {
    named: [
      [/\b([Ll])a (?:tâche planifiée|routine)\b/g, "$1’automatisation"],
      [/\b([Dd])e (?:tâche(s?) planifiées?|routine)\b/g, "$1’automatisation$2"],
      [
        /tâche(s?) planifiées?|\broutine(s?) programmées?\b|\broutine(s?)\b/g,
        "automatisation$1$2$3",
      ],
      [/Tâche(s?) planifiées?|\bRoutine(s?)\b/g, "Automatisation$1$2"],
    ],
    task: [
      [/\b([Ll])a tâche(?![a-zé])/g, "$1’automatisation"],
      [/\b([Dd])e tâche(?![a-zé])/g, "$1’automatisation"],
      [/tâche/g, "automatisation"],
      [/Tâche/g, "Automatisation"],
    ],
  },
  ja: {
    named: [
      [
        /スケジュールされているルーティン|スケジュール(?:済み)?タスク|ルーティン|ルーチン/g,
        "自動化",
      ],
    ],
    task: [
      [/タスクをスケジュール/g, "自動化を作成"],
      [/タスクのスケジュール/g, "自動化の作成"],
      [/タスク/g, "自動化"],
    ],
  },
  ko: {
    named: [
      [/(?:예약된 (?:작업|루틴)|루틴)은(?=[\s,.]|$)/g, "자동화는"],
      [/(?:예약된 (?:작업|루틴)|루틴)이(?=[\s,.]|$)/g, "자동화가"],
      [/(?:예약된 (?:작업|루틴)|루틴)을(?=[\s,.]|$)/g, "자동화를"],
      [/(?:예약된 (?:작업|루틴)|루틴)과(?=[\s,.]|$)/g, "자동화와"],
      [/(?:예약된 (?:작업|루틴)|루틴)으로(?=[\s,.]|$)/g, "자동화로"],
      [/예약된 (?:작업|루틴)|루틴/g, "자동화"],
    ],
    task: [
      [/작업 예약/g, "자동화 만들기"],
      [/작업은(?=[\s,.]|$)/g, "자동화는"],
      [/작업이(?=[\s,.]|$)/g, "자동화가"],
      // "다른 작업" is the menu's other actions.
      [/(?<!다른 )작업을(?=[\s,.]|$)/g, "자동화를"],
      [/(?<!다른 )작업/g, "자동화"],
    ],
  },
  pl: {
    named: [
      [/Rutynowy spust/g, "Wyzwalacz automatyzacji"],
      [/Edytuj rutynowy/g, "Edytuj automatyzację"],
      [/Rutynowa nigdy/g, "Automatyzacja nigdy"],
      [/Nowe zaplanowane zadanie/g, "Nowa automatyzacja"],
      [/To zaplanowane zadanie/g, "Ta automatyzacja"],
      [/Zaplanowane zadanie jest niekompletne/g, "Automatyzacja jest niekompletna"],
      [/^Zaplanowane zadanie/g, "Automatyzacja"],
      [/zaplanowane zadanie/g, "automatyzację"],
      [/zaplanowane zadania/g, "automatyzacje"],
      [/Zaplanowane zadania/g, "Automatyzacje"],
      [/zaplanowan(?:ych zadań|ego zadania|ych procedur)/g, "automatyzacji"],
      [/zaplanowanymi zadaniami/g, "automatyzacjami"],
      [
        /((?:tej|kolejnej|wejściowy|zmieniają|uruchamiają|do) )rutyny(?![\p{L}])/gu,
        "$1automatyzacji",
      ],
      [/Przygotowywanie procedury/g, "Przygotowywanie automatyzacji"],
      [/(?:rutyn|procedur)ami/g, "automatyzacjami"],
      [/(?:rutyn|procedur)ach/g, "automatyzacjach"],
      [/(?:rutyn|procedur)om/g, "automatyzacjom"],
      [/(?:rutyn|procedur)ę/g, "automatyzację"],
      [/(?:rutyn|procedur)y/g, "automatyzacje"],
      [/(?:Rutyn|Procedur)y/g, "Automatyzacje"],
      [/(?:rutyn|procedur)a/g, "automatyzacja"],
      [/(?:Rutyn|Procedur)a/g, "Automatyzacja"],
      [/(?:rutyn|procedur)(?![\p{L}])/gu, "automatyzacji"],
    ],
    task: [
      // "Zadanie" is neuter and "automatyzacja" feminine, so the words around it change too.
      [/Nowe zadanie/g, "Nowa automatyzacja"],
      [/Niekompletne zadanie/g, "Niekompletna automatyzacja"],
      [/To zadanie zostało usunięte/g, "Ta automatyzacja została usunięta"],
      [/To zadanie/g, "Ta automatyzacja"],
      [/to zadanie/g, "tę automatyzację"],
      [/tego zadania/g, "tej automatyzacji"],
      [/otwartego zadania/g, "otwartej automatyzacji"],
      [/zadanie jednorazowe/g, "automatyzację jednorazową"],
      [/aż zadanie/g, "aż automatyzacja"],
      [/Zadanie (niedostępn|wstrzyman|włączon)e/g, "Automatyzacja $1a"],
      [/Zadanie/g, "Automatyzacja"],
      [/zadanie/g, "automatyzację"],
      [/zadania(?=[?.…]|$)/g, "automatyzacji"],
      [/zadania/g, "automatyzacje"],
      [/Zadania/g, "Automatyzacje"],
      [/zadań/g, "automatyzacji"],
    ],
  },
  "pt-BR": {
    named: [
      [/\b(?:tarefas (?:agendad|programad)as|rotinas agendadas|rotinas)\b/g, "automações"],
      [/\b(?:Tarefas (?:[Aa]gendad|programad)as|Rotinas)\b/g, "Automações"],
      [/\b(?:tarefa (?:agendad|programad)a|rotina agendada|rotina)\b/g, "automação"],
      [/\b(?:Tarefa (?:[Aa]gendad|programad)a|Rotina)\b/g, "Automação"],
    ],
    task: [
      [/\btarefas\b/g, "automações"],
      [/\bTarefas\b/g, "Automações"],
      [/\btarefa\b/g, "automação"],
      [/\bTarefa\b/g, "Automação"],
    ],
  },
  ru: {
    named: [
      [/(?:запланированн|регулярн)ые задачи/g, "автоматизации"],
      [/(?:Запланированн|Регулярн)ые задачи/g, "Автоматизации"],
      [/(?:запланированн|регулярн)ая задача/g, "автоматизация"],
      [/(?:Запланированн|Регулярн)ая задача/g, "Автоматизация"],
      [/(?:запланированн|регулярн)ой задачи/g, "автоматизации"],
      [/(?:запланированн|регулярн)ую задачу/g, "автоматизацию"],
      [/(?:запланированн|регулярн)ых (?:задач|процедур)/g, "автоматизаций"],
      [/(?:Запланированн|Регулярн)ых задач/g, "Автоматизаций"],
      [/(?:запланированн|регулярн)ыми задачами/g, "автоматизациями"],
      [/рутинах/g, "автоматизациях"],
      [/сценариям/g, "автоматизациям"],
      [/рутины|сценари[ия]/g, "автоматизации"],
      [/Рутины|Сценарии/g, "Автоматизации"],
      [/рутину|процедуру/g, "автоматизацию"],
      [/рутина/g, "автоматизация"],
      [/Рутина/g, "Автоматизация"],
      [/сценариев|рутин(?![\p{L}])|процедур(?![\p{L}])/gu, "автоматизаций"],
      [/Рутин(?![\p{L}])/gu, "Автоматизаций"],
    ],
    task: [
      [/задача/g, "автоматизация"],
      [/Задача/g, "Автоматизация"],
      [/задачу/g, "автоматизацию"],
      [/задачей/g, "автоматизацией"],
      [/задач[ие]/g, "автоматизации"],
      [/Задачи/g, "Автоматизации"],
      [/задач(?![\p{L}])/gu, "автоматизаций"],
      [/Задач(?![\p{L}])/gu, "Автоматизаций"],
    ],
  },
  sv: {
    named: [
      [/händelserutin/g, "händelsestyrd automatisering"],
      [/\bden schemalagda uppgiften\b/g, "automatiseringen"],
      [/\bDen schemalagda uppgiften\b/g, "Automatiseringen"],
      [/\bschemalagd uppgift\b/g, "automatisering"],
      [/\bSchemalagd uppgift\b/g, "Automatisering"],
      [/\bschemalagda (?:uppgifter|rutiner)\b/g, "automatiseringar"],
      [/\bSchemalagda (?:uppgifter|rutiner)\b/g, "Automatiseringar"],
      [/\brutin(?=(?:en|ens)?\b)/g, "automatisering"],
      [/\bRutin(?=(?:en|ens)?\b)/g, "Automatisering"],
      [/\brutiner(?=(?:na)?\b)/g, "automatiseringar"],
      [/\bRutiner(?=(?:na)?\b)/g, "Automatiseringar"],
    ],
    task: [
      [/engångsuppgift/g, "engångsautomatisering"],
      [/\buppgifter(?=(?:na)?\b)/g, "automatiseringar"],
      [/\bUppgifter(?=(?:na)?\b)/g, "Automatiseringar"],
      [/\buppgift(?=(?:en|ens)?\b)/g, "automatisering"],
      [/\bUppgift(?=(?:en|ens)?\b)/g, "Automatisering"],
    ],
  },
  zh: {
    named: [[/例行任务|例程|定时任务/g, "自动化"]],
    task: [[/任务/g, "自动化"]],
  },
};

/** Which of a language's rules an English message needs, or null when nothing in it is renamed. */
export function automationTerms(english: string, isScheduledTaskFile: boolean) {
  const createsTask = CREATE_PHRASES.some(([pattern]) => english.search(pattern) >= 0);
  if (createsTask) return "task" as const;
  if (rebrandAutomationText(english) !== english) {
    return isScheduledTaskFile &&
      rebrandAutomationText(english, true) !== rebrandAutomationText(english)
      ? ("task" as const)
      : ("named" as const);
  }
  return isScheduledTaskFile && rebrandAutomationText(english, true) !== english
    ? ("task" as const)
    : null;
}

export function translateAutomationTerms(
  locale: string,
  text: string,
  terms: "named" | "task",
): string {
  const rules = TRANSLATED[locale];
  if (!rules) return text;
  // An entry nobody translated yet still holds the English words.
  if (/\bscheduled task/i.test(text)) return rebrandAutomationText(text);
  return (terms === "task" ? [...rules.named, ...rules.task] : rules.named).reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}
