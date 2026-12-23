import { useGT } from "gt-react";
import {
  useLayoutEffect,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { composerRequiresModifier } from "~/composer-logic";
import { usePrimarySettings } from "~/hooks/useSettings";
import { Spinner } from "../ui/spinner";
import { isMacPlatform } from "~/lib/utils";
import { ComposerBanner } from "../chat/ComposerBanner";
import { ComposerBannerStack, type ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { ComposerSurface, composerMainSurfaceClassName } from "../chat/ComposerSurface";
import { useMatterComposerTray } from "../chat/MatterComposerParts.matter";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/**
 * The composer of an Aside chat, and of a new one: Matter's composer card with the chat's notices
 * docked above it. While a turn runs, Enter queues the message after the current step and
 * Interrupt and send (⌘/Ctrl+Enter) stops the step to send it now.
 */
export function AsideComposer({
  notices,
  drawer,
  draft,
  onDraftChange,
  textareaRef,
  placeholder,
  disabledReason,
  running,
  stopping,
  sending,
  sendBlocked = false,
  footerStart,
  footerEnd,
  tray,
  onSend,
  onStop,
}: {
  notices: ReadonlyArray<ComposerBannerStackItem>;
  /** The card docked on the composer, as the Questions card is in a thread. */
  drawer?: ReactNode;
  draft: string;
  onDraftChange: (draft: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  placeholder: string;
  disabledReason: string | null;
  running: boolean;
  stopping: boolean;
  sending: boolean;
  /** Holds Send (not typing) until something the user must see first, as folder access, shows. */
  sendBlocked?: boolean;
  footerStart?: ReactNode;
  /** Beside Send, where a thread's model picker sits. */
  footerEnd?: ReactNode;
  /** The under-tray below the card, as a thread's (project, workspace, permissions). */
  tray?: ReactNode;
  onSend: (text: string, interrupt: boolean) => void;
  onStop?: () => void;
}) {
  const gt = useGT();
  const trayPlacement = useMatterComposerTray(tray != null);
  const hasContent = draft.trim().length > 0;
  const disabled = disabledReason !== null || sending || stopping;
  const showStop = running && !sending && onStop !== undefined;
  const needsModifier = composerRequiresModifier(
    usePrimarySettings((settings) => settings.sendShortcut),
    draft,
  );
  const modifier = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sizes the textarea in browsers without CSS field-sizing: content
  useLayoutEffect(() => {
    const node = textareaRef.current;
    if (!node || (typeof CSS !== "undefined" && CSS.supports("field-sizing", "content"))) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight}px`;
  }, [draft, textareaRef]);

  const submit = (interrupt: boolean, event?: FormEvent) => {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || disabled || sendBlocked) return;
    onDraftChange("");
    onSend(text, interrupt);
    textareaRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const modified = event.metaKey || event.ctrlKey;
    if (needsModifier && !modified) return;
    event.preventDefault();
    submit(modified && !needsModifier);
  };

  const sendLabel = running ? gt`Queue message` : gt`Submit message`;
  const sendTooltip =
    running && !needsModifier
      ? gt`Runs after the current step. ${{ modifier }}-Enter interrupts and sends now.`
      : sendLabel;

  return (
    <div className="chat-composer-lane flex shrink-0 flex-col pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        <ComposerSurface.Shell data-matter-composer="" {...trayPlacement.shellProps}>
          <ComposerSurface.Host>
            <form
              onSubmit={(event) => submit(false, event)}
              data-aside-composer=""
              className="relative z-10 w-full min-w-0"
            >
              <ComposerBanner.Dock>
                <ComposerBanner.Column>
                  <ComposerBannerStack items={notices} />
                  {drawer ? (
                    <ComposerBanner.Attachment>
                      <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
                        {drawer}
                      </ComposerBanner.Root>
                    </ComposerBanner.Attachment>
                  ) : null}
                </ComposerBanner.Column>
              </ComposerBanner.Dock>
              <div
                data-chat-composer-main-surface="true"
                className={composerMainSurfaceClassName()}
              >
                <div data-chat-composer-surface="true" className="rounded-2xl">
                  <div data-chat-composer-body="true" className="relative px-4 pt-3.5 pb-2 sm:pt-4">
                    <textarea
                      ref={textareaRef}
                      value={draft}
                      onChange={(event) => onDraftChange(event.target.value)}
                      onKeyDown={onKeyDown}
                      rows={1}
                      disabled={disabledReason !== null}
                      placeholder={disabledReason ?? placeholder}
                      aria-label={placeholder}
                      className="field-sizing-content block max-h-52 min-h-[1lh] w-full resize-none bg-transparent text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:cursor-not-allowed sm:text-sm"
                    />
                  </div>
                  <div
                    data-chat-composer-footer="true"
                    className="flex min-w-0 flex-nowrap items-center gap-2 px-2 pb-2"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-1.5">{footerStart}</div>
                    <div className="flex min-w-0 shrink items-center gap-1.5">
                      {footerEnd}
                      {running && hasContent ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          data-aside-interrupt-send=""
                          disabled={disabled || sendBlocked}
                          onClick={() => submit(true)}
                        >
                          {gt`Interrupt and send`}
                        </Button>
                      ) : null}
                      {showStop ? <AsideStopButton stopping={stopping} onStop={onStop} /> : null}
                      {showStop && !hasContent ? null : (
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="submit"
                                data-aside-send=""
                                disabled={disabled || sendBlocked || !hasContent}
                                aria-label={sendLabel}
                                aria-busy={sending || undefined}
                                className="relative isolate flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-message-action text-message-action-foreground shadow-xs transition-all duration-150 enabled:cursor-pointer hover:bg-message-action-hover disabled:pointer-events-none disabled:opacity-64 sm:h-8 sm:w-8 [&_svg]:pointer-events-none"
                              />
                            }
                          >
                            {sending ? (
                              <Spinner size="sm" />
                            ) : (
                              <svg
                                width="14"
                                height="14"
                                viewBox="0 0 14 14"
                                fill="none"
                                aria-hidden="true"
                              >
                                <path
                                  d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
                                  stroke="currentColor"
                                  strokeWidth="1.8"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            )}
                          </TooltipTrigger>
                          <TooltipPopup>{sendTooltip}</TooltipPopup>
                        </Tooltip>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </form>
          </ComposerSurface.Host>
          {tray != null ? (
            <ComposerSurface.ContextStrip data-aside-tray="">{tray}</ComposerSurface.ContextStrip>
          ) : null}
        </ComposerSurface.Shell>
      </div>
    </div>
  );
}

function AsideStopButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  const gt = useGT();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-aside-stop=""
            disabled={stopping}
            onClick={onStop}
            aria-label={stopping ? gt`Stopping` : gt`Stop generation`}
            className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-destructive/90 text-white shadow-xs transition-colors duration-150 hover:bg-destructive disabled:cursor-default disabled:opacity-64 sm:size-8 [&_svg]:pointer-events-none"
          />
        }
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" />
        </svg>
      </TooltipTrigger>
      <TooltipPopup>
        {stopping ? gt`Stopping…` : gt({ context: "verb, stops the running agent" })`Interrupt`}
      </TooltipPopup>
    </Tooltip>
  );
}
