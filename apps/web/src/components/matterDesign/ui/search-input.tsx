import { SearchIcon } from "lucide-react";
import type { InputProps } from "../../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../ui/input-group";

/** A small search field: Matter's input group with a leading magnifier. */
export function SearchInput({
  className,
  size = "sm",
  ...props
}: InputProps & { className?: string }) {
  return (
    <InputGroup className={className}>
      <InputGroupAddon>
        <SearchIcon aria-hidden="true" className="size-3.5" />
      </InputGroupAddon>
      <InputGroupInput type="text" size={size} {...props} />
    </InputGroup>
  );
}
