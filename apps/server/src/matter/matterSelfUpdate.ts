export const MATTER_STANDALONE_SELF_UPDATE_DISABLED_REASON =
  "Matter has no server downloads yet, so this server can't update itself. In its Matter checkout, run `git pull --ff-only && vp i --frozen-lockfile && vp run --filter t3 build`, then restart it.";

export const MATTER_SERVICE_INSTALL_UNAVAILABLE_REASON =
  "Matter has no server downloads yet, so it can't install a background service. On Linux, `matter/bot-computer/linux-host.sh install` sets one up from a Matter checkout.";
