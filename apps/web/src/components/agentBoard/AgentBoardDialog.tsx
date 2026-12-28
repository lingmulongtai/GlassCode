import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useGT } from "gt-react";
import { useEffect, useRef, type CSSProperties } from "react";

import { useNativeTitlebarHeight } from "../../lib/windowControlsOverlay";
import { DialogBackdrop } from "../ui/dialog";
import { closeOpenPopups } from "../ui/open-popups";
import { closeAgentBoard, type AgentBoardDialogRequest } from "./agentBoardDialogStore";
import { AgentBoardWorkspace } from "./AgentBoardWorkspace";

export function AgentBoardDialog({ request }: { readonly request: AgentBoardDialogRequest }) {
  const gt = useGT();
  const popupRef = useRef<HTMLDivElement>(null);
  const backdropPressRef = useRef(false);
  const nativeTitlebarHeight = useNativeTitlebarHeight();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses open popups when Agent Board opens
  useEffect(closeOpenPopups, []);

  return (
    <DialogPrimitive.Root
      open
      disablePointerDismissal
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen) return;
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        if (
          eventDetails.reason === "escape-key" &&
          (eventDetails.event.isComposing || eventDetails.event.keyCode === 229)
        ) {
          return eventDetails.cancel();
        }
        closeAgentBoard();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogBackdrop />
        <DialogPrimitive.Viewport
          style={
            {
              "--app-modal-titlebar-height": `${nativeTitlebarHeight}px`,
              "--app-modal-top-inset": `max(env(safe-area-inset-top), ${nativeTitlebarHeight}px)`,
              "--app-modal-sm-top": `max(1.5rem, ${nativeTitlebarHeight}px)`,
              "--app-modal-lg-top": `max(2.5rem, ${nativeTitlebarHeight}px)`,
            } as CSSProperties
          }
          className="fixed inset-0 z-50 flex items-center justify-center [-webkit-app-region:no-drag] sm:p-6 sm:pt-(--app-modal-sm-top) lg:p-10 lg:pt-(--app-modal-lg-top)"
          onPointerDown={(event) => {
            backdropPressRef.current = event.target === event.currentTarget;
          }}
          onPointerUp={(event) => {
            if (event.target !== event.currentTarget) backdropPressRef.current = false;
          }}
          onClick={(event) => {
            if (backdropPressRef.current && event.target === event.currentTarget) {
              closeAgentBoard();
            }
            backdropPressRef.current = false;
          }}
        >
          <DialogPrimitive.Popup
            ref={popupRef}
            initialFocus={popupRef}
            aria-label={gt`Agent Board`}
            data-slot="dialog-popup"
            data-app-modal=""
            data-testid="agent-board-dialog"
            className="relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground outline-none transition-[opacity,scale] duration-150 ease-out [-webkit-app-region:no-drag] max-sm:pt-(--app-modal-top-inset) max-sm:pb-safe data-ending-style:scale-[0.985] data-ending-style:opacity-0 data-starting-style:scale-[0.985] data-starting-style:opacity-0 sm:max-h-[60rem] sm:max-w-[78rem] sm:rounded-2xl sm:border sm:shadow-2xl/40"
          >
            <div
              aria-hidden
              className="absolute inset-x-0 top-0 hidden h-(--app-modal-titlebar-height) [-webkit-app-region:drag] max-sm:block"
            />
            <AgentBoardWorkspace
              initialEnvironmentId={request.environmentId}
              initialProjectId={request.projectId}
              onClose={closeAgentBoard}
            />
          </DialogPrimitive.Popup>
        </DialogPrimitive.Viewport>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
