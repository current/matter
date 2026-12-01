import { SearchIcon } from "lucide-react";

import type { InputProps } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";

/** A small search field: Matter's input group with a leading magnifier. */
export function SearchInput({
  className,
  size = "sm",
  ...props
}: Omit<InputProps, "className"> & { className?: string }) {
  return (
    <InputGroup className={className}>
      <InputGroupAddon>
        <SearchIcon aria-hidden className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput type="search" size={size} {...props} />
    </InputGroup>
  );
}
