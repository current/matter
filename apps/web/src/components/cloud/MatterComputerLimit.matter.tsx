import { useGT } from "gt-react";

/** The account already has as many computers as it can. */
export function MatterComputerLimit({ limit }: { readonly limit: number }) {
  const gt = useGT();
  return (
    <p role="alert" className="text-sm text-warning-foreground">
      {gt`This account already has ${{ maxTunnels: limit }} computers on T3 Connect, the most it can have. Turn it off on one of them to add another.`}
    </p>
  );
}
