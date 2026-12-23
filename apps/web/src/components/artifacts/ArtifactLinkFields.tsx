import { useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { artifactLink, artifactSlug } from "./artifactLinks";

export function SlugField({
  origin,
  domain,
  value,
  onChange,
  disabled,
  conflict,
  preview,
}: {
  origin: string;
  domain: string | null;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  conflict: boolean;
  /** The address a slug will get, where it isn't the slug alone. */
  preview?: ((slug: string) => string) | undefined;
}) {
  const gt = useGT();
  const slug = artifactSlug(value);
  const error = conflict
    ? gt`That slug is taken or the version changed. Try another slug or reload.`
    : slug === null
      ? gt`Use 3–64 letters, numbers or internal hyphens. Reserved names are unavailable.`
      : null;
  return (
    <div className="grid gap-1.5">
      <label className="grid gap-1.5">
        <span className="font-medium text-foreground">{gt`Custom slug`}</span>
        <Input
          size="compact"
          placeholder={gt`Optional`}
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={!!error}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
        />
      </label>
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : slug ? (
        <p className="wrap-anywhere select-text">
          {preview ? preview(slug) : artifactLink(origin, domain, slug)}
        </p>
      ) : null}
    </div>
  );
}

export function CopyArtifactLink({ url }: { url: string }) {
  const gt = useGT();
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      setCopied(await writeTextToClipboard(url));
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="grid gap-2">
      <Input
        size="compact"
        aria-label={gt`Read-only link`}
        readOnly
        value={url}
        onFocus={(event) => event.target.select()}
      />
      <div className="flex items-center gap-2">
        <Button size="compact" onClick={() => void copy()}>
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? gt`Copied` : gt`Copy link`}
        </Button>
        {copied === false ? <p role="alert">{gt`Select the link and copy it manually.`}</p> : null}
      </div>
    </div>
  );
}
