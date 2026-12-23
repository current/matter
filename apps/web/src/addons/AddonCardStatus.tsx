import { T, useGT } from "gt-react";

import { Button } from "../components/ui/button";
import { usePrimaryEnvironment } from "../state/environments";

/** An add-on's card before its settings are read: loading, a failure, or its computer asleep. */
export function AddonCardStatus({
  loading,
  error,
  onRetry,
  retrying = false,
}: {
  loading: string;
  error: string | null;
  onRetry: () => void;
  retrying?: boolean;
}) {
  const gt = useGT();
  const computer = usePrimaryEnvironment();
  const phase = computer?.connection.phase;
  if (computer !== null && (phase === "reconnecting" || phase === "offline")) {
    return (
      <p className="pb-3 text-xs text-muted-foreground" role="status">
        {gt`${{ label: computer.label }} is offline. Its settings show once it is back.`}
      </p>
    );
  }
  return error === null ? (
    <p className="pb-3 text-xs text-muted-foreground" role="status">
      {loading}
    </p>
  ) : (
    <div
      className="flex flex-wrap items-center gap-2 pb-3 text-xs text-destructive-foreground"
      role="alert"
    >
      <span className="min-w-0">{error}</span>
      <Button size="xs" variant="outline" disabled={retrying} onClick={onRetry}>
        <T>Try again</T>
      </Button>
    </div>
  );
}
