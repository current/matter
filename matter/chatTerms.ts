// "Chat" for upstream's "thread" in the sheets the iPhone app opens from a chat's menu, which calls it
// a chat too, and those sheets' titles in the menu row's words. Only those files change
// (matter/mobile-rebrand-babel.cjs), and only on iOS: the web and Android say thread around the same
// sentences.
import type { OwnWording } from "./machineTerms.ts";

export const CHAT_WORDING_FILE =
  /\/(features\/threads\/(Thread(GuestShare|Handoff|Workspace|BackgroundWork)Sheet|ThreadQueueControl|CustomSnoozeSheet)\.tsx|client-runtime\/src\/matter\/guestLinkEnd\.ts)$/;

/** By upstream's English. An entry does nothing once upstream changes its sentence. */
export const CHAT_WORDING: Readonly<Record<string, OwnWording>> = {
  "Share with guest": {
    en: "Share with a Guest",
    translations: {
      de: "Mit einem Gast teilen",
      es: "Compartir con un invitado",
      fr: "Partager avec un invité",
      ja: "ゲストと共有",
      ko: "게스트와 공유",
      pl: "Udostępnij gościowi",
      "pt-BR": "Compartilhar com um convidado",
      ru: "Поделиться с гостем",
      sv: "Dela med en gäst",
      zh: "与访客共享",
    },
  },
  "Continue on another machine": {
    en: "Continue on Another Machine",
    translations: {
      de: "Auf einem anderen Rechner fortsetzen",
      es: "Continuar en otra máquina",
      fr: "Continuer sur une autre machine",
      ja: "別のマシンで続ける",
      ko: "다른 머신에서 계속",
      pl: "Kontynuuj na innym komputerze",
      "pt-BR": "Continuar em outra máquina",
      ru: "Продолжить на другом компьютере",
      sv: "Fortsätt på en annan dator",
      zh: "在另一台机器上继续",
    },
  },
  "Move thread to project": {
    en: "Move to Project",
    translations: {
      de: "In Projekt verschieben",
      es: "Mover a un proyecto",
      fr: "Déplacer vers un projet",
      ja: "プロジェクトに移動",
      ko: "프로젝트로 이동",
      pl: "Przenieś do projektu",
      "pt-BR": "Mover para um projeto",
      ru: "Перенести в проект",
      sv: "Flytta till projekt",
      zh: "移动到项目",
    },
  },
  "Background work": {
    en: "Background Work",
    translations: {
      de: "Hintergrundarbeit",
      es: "Trabajo en segundo plano",
      fr: "Travail en arrière-plan",
      ja: "バックグラウンドの作業",
      ko: "백그라운드 작업",
      pl: "Praca w tle",
      "pt-BR": "Trabalho em segundo plano",
      ru: "Фоновая работа",
      sv: "Bakgrundsarbete",
      zh: "后台工作",
    },
  },
  Queued: {
    en: "Queued Messages",
    translations: {
      de: "Nachrichten in der Warteschlange",
      es: "Mensajes en cola",
      fr: "Messages en file d’attente",
      ja: "送信待ちのメッセージ",
      ko: "대기 중인 메시지",
      pl: "Wiadomości w kolejce",
      "pt-BR": "Mensagens na fila",
      ru: "Сообщения в очереди",
      sv: "Meddelanden i kön",
      zh: "排队的消息",
    },
  },
  "Custom snooze": {
    en: "Custom Snooze",
    translations: {
      de: "Benutzerdefiniert zurückstellen",
      es: "Posponer personalizado",
      fr: "Report personnalisé",
      ja: "カスタムスヌーズ",
      ko: "사용자 지정 다시 알림",
      pl: "Niestandardowe uśpienie",
      "pt-BR": "Adiamento personalizado",
      ru: "Отложить до…",
      sv: "Anpassad snooze",
      zh: "自定义稍后处理",
    },
  },
  "Send or dismiss pending guest messages in the thread before creating a new link.": {
    en: "Send or dismiss pending guest messages in the chat before creating a new link.",
    translations: {
      de: "Sende oder verwirf ausstehende Gastnachrichten im Chat, bevor du einen neuen Link erstellst.",
      es: "Envía o descarta los mensajes pendientes del invitado en el chat antes de crear un enlace nuevo.",
      fr: "Envoyez ou ignorez les messages de l’invité en attente dans la discussion avant de créer un nouveau lien.",
      ja: "新しいリンクを作成する前に、チャット内の保留中のゲストメッセージを送信または破棄してください。",
      ko: "새 링크를 만들기 전에 채팅에서 대기 중인 게스트 메시지를 보내거나 닫으세요.",
      pl: "Wyślij lub odrzuć oczekujące wiadomości gości w czacie przed utworzeniem nowego linku.",
      "pt-BR":
        "Envie ou dispense as mensagens pendentes do convidado no chat antes de criar um novo link.",
      ru: "Перед созданием новой ссылки отправьте или отклоните ожидающие сообщения гостя в чате.",
      sv: "Skicka eller avvisa väntande gästmeddelanden i chatten innan du skapar en ny länk.",
      zh: "创建新链接前，请先发送或关闭聊天中待处理的访客消息。",
    },
  },
  "Guest links are off. Turn them on in Settings → Advanced → Labs on the machine that runs this thread.":
    {
      en: "Guest links are off. Turn them on in Settings → Advanced → Labs on the machine that runs this chat.",
      translations: {
        de: "Gastlinks sind aus. Aktiviere sie unter Einstellungen → Erweitert → Labs auf dem Rechner, auf dem dieser Chat läuft.",
        es: "Los enlaces de invitado están desactivados. Actívalos en Ajustes → Avanzado → Experimentos en la máquina que ejecuta este chat.",
        fr: "Les liens invités sont désactivés. Activez-les dans Paramètres → Avancé → Labs sur la machine qui exécute ce chat.",
        ja: "ゲストリンクはオフです。このチャットを実行しているマシンの設定 → 詳細設定 → 試験的機能でオンにしてください。",
        ko: "게스트 링크가 꺼져 있습니다. 이 채팅을 실행하는 머신의 설정 → 고급 → 실험 기능에서 켜세요.",
        pl: "Linki dla gości są wyłączone. Włącz je w Ustawieniach → Zaawansowane → Laboratorium na komputerze, na którym działa ten czat.",
        "pt-BR":
          "Os links de convidado estão desativados. Ative-os em Configurações → Avançado → Labs na máquina que executa este chat.",
        ru: "Гостевые ссылки отключены. Включите их в разделе «Настройки → Дополнительно → Эксперименты» на компьютере, где работает этот чат.",
        sv: "Gästlänkar är avstängda. Slå på dem i Inställningar → Avancerat → Labs på datorn som kör den här chatten.",
        zh: "访客链接已关闭。请在运行此聊天的机器上，前往“设置 → 高级 → 实验功能”开启。",
      },
    },
  "Anyone with the link sees the thread as you do, including command output and reasoning. Stop sharing anytime.":
    {
      en: "Anyone with the link sees the chat as you do, including command output and reasoning. Stop sharing anytime.",
      translations: {
        de: "Alle mit dem Link sehen den Chat genau wie du, einschließlich Befehlsausgaben und Überlegungen. Du kannst die Freigabe jederzeit beenden.",
        es: "Cualquier persona con el enlace verá el chat igual que tú, incluida la salida de comandos y el razonamiento. Puedes dejar de compartir en cualquier momento.",
        fr: "Toute personne disposant du lien voit la discussion comme vous, y compris la sortie des commandes et le raisonnement. Vous pouvez arrêter le partage à tout moment.",
        ja: "リンクを知る人は誰でも、コマンド出力や推論を含め、あなたと同じようにチャットを見ることができます。共有はいつでも停止できます。",
        ko: "링크가 있는 사람은 누구나 명령어 출력과 추론 과정을 포함해 채팅을 똑같이 볼 수 있습니다. 언제든지 공유를 중지할 수 있습니다.",
        pl: "Każdy, kto ma ten link, widzi czat tak samo jak Ty, w tym wyniki poleceń i tok rozumowania. Możesz zatrzymać udostępnianie w dowolnym momencie.",
        "pt-BR":
          "Qualquer pessoa com o link vê o chat como você, incluindo a saída de comandos e o raciocínio. Você pode parar de compartilhar a qualquer momento.",
        ru: "Любой, у кого есть ссылка, видит чат так же, как вы, включая вывод команд и рассуждения. Вы можете прекратить доступ в любой момент.",
        sv: "Alla med länken ser chatten precis som du, inklusive kommandoutdata och resonemang. Du kan sluta dela när som helst.",
        zh: "拥有链接的任何人都可以像你一样查看该聊天，包括命令输出和推理过程。你可以随时停止共享。",
      },
    },
  "Watches the thread live without signing in. Cannot send messages.": {
    en: "Watches the chat live without signing in. Cannot send messages.",
    translations: {
      de: "Verfolgt den Chat live ohne Anmeldung. Kann keine Nachrichten senden.",
      es: "Ve el chat en vivo sin iniciar sesión. No puede enviar mensajes.",
      fr: "Suit la discussion en direct sans connexion. Ne peut pas envoyer de messages.",
      ja: "サインインなしでチャットをライブ閲覧できます。メッセージは送信できません。",
      ko: "로그인 없이 채팅을 실시간으로 봅니다. 메시지는 보낼 수 없습니다.",
      pl: "Śledzi czat na żywo bez logowania. Nie może wysyłać wiadomości.",
      "pt-BR": "Acompanha o chat ao vivo sem fazer login. Não pode enviar mensagens.",
      ru: "Смотрит чат в реальном времени без входа. Не может отправлять сообщения.",
      sv: "Följer chatten live utan att logga in. Kan inte skicka meddelanden.",
      zh: "无需登录即可实时查看聊天，无法发送消息。",
    },
  },
  "Anyone with this link can collaborate in this thread until it ends or you stop sharing.": {
    en: "Anyone with this link can collaborate in this chat until it ends or you stop sharing.",
    translations: {
      de: "Alle mit diesem Link können in diesem Chat mitarbeiten, bis er abläuft oder du die Freigabe beendest.",
      es: "Cualquier persona con este enlace puede colaborar en este chat hasta que caduque o dejes de compartir.",
      fr: "Toute personne disposant de ce lien peut collaborer dans cette discussion jusqu’à ce que le lien expire ou que vous arrêtiez le partage.",
      ja: "リンクの期限が切れるか共有を停止するまで、このリンクを知る人は誰でもこのチャットで共同作業できます。",
      ko: "링크가 만료되거나 공유를 중지할 때까지 이 링크가 있는 사람은 누구나 이 채팅에서 협업할 수 있습니다.",
      pl: "Każdy, kto ma ten link, może współpracować w tym czacie, dopóki link nie wygaśnie lub nie zatrzymasz udostępniania.",
      "pt-BR":
        "Qualquer pessoa com este link pode colaborar neste chat até ele expirar ou você parar de compartilhar.",
      ru: "Любой, у кого есть эта ссылка, может участвовать в чате, пока срок ссылки не истечёт или вы не прекратите доступ.",
      sv: "Alla med den här länken kan samarbeta i chatten tills den går ut eller du slutar dela.",
      zh: "在链接到期或停止共享之前，拥有此链接的任何人都可以在此聊天中协作。",
    },
  },
  "Anyone with this link can collaborate in this thread until you stop sharing.": {
    en: "Anyone with this link can collaborate in this chat until you stop sharing.",
    translations: {
      de: "Alle mit diesem Link können in diesem Chat mitarbeiten, bis du die Freigabe beendest.",
      es: "Cualquier persona con este enlace puede colaborar en este chat hasta que dejes de compartir.",
      fr: "Toute personne disposant de ce lien peut collaborer dans cette discussion jusqu’à ce que vous arrêtiez le partage.",
      ja: "共有を停止するまで、このリンクを知る人は誰でもこのチャットで共同作業できます。",
      ko: "공유를 중지할 때까지 이 링크가 있는 사람은 누구나 이 채팅에서 협업할 수 있습니다.",
      pl: "Każdy, kto ma ten link, może współpracować w tym czacie, dopóki nie zatrzymasz udostępniania.",
      "pt-BR":
        "Qualquer pessoa com este link pode colaborar neste chat até você parar de compartilhar.",
      ru: "Любой, у кого есть эта ссылка, может участвовать в чате, пока вы не прекратите доступ.",
      sv: "Alla med den här länken kan samarbeta i chatten tills du slutar dela.",
      zh: "在停止共享之前，拥有此链接的任何人都可以在此聊天中协作。",
    },
  },
  "Anyone with this link can view this thread until it ends or you stop sharing.": {
    en: "Anyone with this link can view this chat until it ends or you stop sharing.",
    translations: {
      de: "Alle mit diesem Link können diesen Chat ansehen, bis er abläuft oder du die Freigabe beendest.",
      es: "Cualquier persona con este enlace puede ver este chat hasta que caduque o dejes de compartir.",
      fr: "Toute personne disposant de ce lien peut consulter cette discussion jusqu’à ce que le lien expire ou que vous arrêtiez le partage.",
      ja: "リンクの期限が切れるか共有を停止するまで、このリンクを知る人は誰でもこのチャットを閲覧できます。",
      ko: "링크가 만료되거나 공유를 중지할 때까지 이 링크가 있는 사람은 누구나 이 채팅을 볼 수 있습니다.",
      pl: "Każdy, kto ma ten link, może przeglądać ten czat, dopóki link nie wygaśnie lub nie zatrzymasz udostępniania.",
      "pt-BR":
        "Qualquer pessoa com este link pode ver este chat até ele expirar ou você parar de compartilhar.",
      ru: "Любой, у кого есть эта ссылка, может просматривать чат, пока срок ссылки не истечёт или вы не прекратите доступ.",
      sv: "Alla med den här länken kan visa chatten tills den går ut eller du slutar dela.",
      zh: "在链接到期或停止共享之前，拥有此链接的任何人都可以查看此聊天。",
    },
  },
  "Anyone with this link can view this thread until you stop sharing.": {
    en: "Anyone with this link can view this chat until you stop sharing.",
    translations: {
      de: "Alle mit diesem Link können diesen Chat ansehen, bis du die Freigabe beendest.",
      es: "Cualquier persona con este enlace puede ver este chat hasta que dejes de compartir.",
      fr: "Toute personne disposant de ce lien peut consulter cette discussion jusqu’à ce que vous arrêtiez le partage.",
      ja: "共有を停止するまで、このリンクを知る人は誰でもこのチャットを閲覧できます。",
      ko: "공유를 중지할 때까지 이 링크가 있는 사람은 누구나 이 채팅을 볼 수 있습니다.",
      pl: "Każdy, kto ma ten link, może przeglądać ten czat, dopóki nie zatrzymasz udostępniania.",
      "pt-BR": "Qualquer pessoa com este link pode ver este chat até você parar de compartilhar.",
      ru: "Любой, у кого есть эта ссылка, может просматривать чат, пока вы не прекратите доступ.",
      sv: "Alla med den här länken kan visa chatten tills du slutar dela.",
      zh: "在停止共享之前，拥有此链接的任何人都可以查看此聊天。",
    },
  },
  "This thread was deleted.": {
    en: "This chat was deleted.",
    translations: {
      de: "Dieser Chat wurde gelöscht.",
      es: "Este chat se eliminó.",
      fr: "Cette discussion a été supprimée.",
      ja: "このチャットは削除されました。",
      ko: "이 채팅은 삭제되었습니다.",
      pl: "Ten czat został usunięty.",
      "pt-BR": "Este chat foi excluído.",
      ru: "Этот чат был удалён.",
      sv: "Den här chatten har tagits bort.",
      zh: "此聊天已被删除。",
    },
  },
  "The thread moves with its conversation and its code, including commits you have not pushed and uncommitted changes. This copy becomes read-only.":
    {
      en: "The chat moves with its conversation and its code, including commits you have not pushed and uncommitted changes. This copy becomes read-only.",
      translations: {
        de: "Der Chat zieht mit seiner Unterhaltung und seinem Code um, einschließlich nicht gepushter Commits und nicht committeter Änderungen. Diese Kopie wird schreibgeschützt.",
        es: "El chat se mueve con su conversación y su código, incluidos los commits que no has enviado y los cambios sin confirmar. Esta copia pasa a ser de solo lectura.",
        fr: "La discussion est déplacée avec sa conversation et son code, y compris les commits non poussés et les modifications non commitées. Cette copie passe en lecture seule.",
        ja: "チャットは会話とコードごと移動します。プッシュしていないコミットや未コミットの変更も含まれます。このコピーは読み取り専用になります。",
        ko: "채팅은 대화와 코드와 함께 이동하며, 푸시하지 않은 커밋과 커밋하지 않은 변경 사항도 포함됩니다. 이 사본은 읽기 전용이 됩니다.",
        pl: "Czat przenosi się z rozmową i kodem, łącznie z niewypchniętymi commitami i niezacommitowanymi zmianami. Ta kopia staje się tylko do odczytu.",
        "pt-BR":
          "O chat é movido com a conversa e o código, incluindo commits que você não enviou e alterações não commitadas. Esta cópia passa a ser somente leitura.",
        ru: "Чат переносится вместе с перепиской и кодом, включая неотправленные коммиты и незакоммиченные изменения. Эта копия станет доступной только для чтения.",
        sv: "Chatten flyttas med sin konversation och sin kod, inklusive commits som du inte har pushat och ändringar som inte är committade. Den här kopian blir skrivskyddad.",
        zh: "聊天会连同对话和代码一起移动，包括尚未推送的提交和未提交的更改。此副本将变为只读。",
      },
    },
  "Could not move the thread.": {
    en: "Could not move the chat.",
    translations: {
      de: "Der Chat konnte nicht verschoben werden.",
      es: "No se pudo mover el chat.",
      fr: "Impossible de déplacer la discussion.",
      ja: "チャットを移動できませんでした。",
      ko: "채팅을 이동할 수 없습니다.",
      pl: "Nie udało się przenieść czatu.",
      "pt-BR": "Não foi possível mover o chat.",
      ru: "Не удалось перенести чат.",
      sv: "Det gick inte att flytta chatten.",
      zh: "无法移动聊天。",
    },
  },
};

/** A message's text as it reads in a chat's sheets, found even where JSX wraps it. */
export function chatWording(text: string): string {
  const [, lead, words, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
  const sentence = words!.replace(/\s*\n\s*/g, " ");
  return Object.hasOwn(CHAT_WORDING, sentence)
    ? `${lead}${CHAT_WORDING[sentence]!.en}${tail}`
    : text;
}
