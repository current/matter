import { useState } from "react";

import { useEnvironments } from "../../../state/environments";
import { AddEnvironmentDialog } from "../../settings/AddEnvironmentDialog";

export function MatterBotAddComputer() {
  const { environments } = useEnvironments();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <AddEnvironmentDialog
      open={open}
      routeTarget={null}
      error={error}
      savedEnvironments={environments.filter(
        (env) => env.entry.target._tag !== "PrimaryConnectionTarget",
      )}
      onOpenChange={setOpen}
      onErrorChange={setError}
    />
  );
}
