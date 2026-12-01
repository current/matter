import { SearchIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { Input, type InputProps } from "../../ui/input";

/** A small search field: Matter's input with a leading magnifier. */
export function SearchInput({ className, size = "sm", ...props }: InputProps) {
  return (
    <div className="relative w-full">
      <Input
        type="search"
        size={size}
        className={cn("[&>[data-slot=input]]:pl-7.5", className)}
        {...props}
      />
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground/70"
      />
    </div>
  );
}
