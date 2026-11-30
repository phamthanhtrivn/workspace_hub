"use client";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppSelector } from "@/store/store";
import {
  conversationContextKey,
  resolveWorkContext,
} from "../constants/work-assistant";
const Panel = dynamic(() => import("./work-assistant-panel"), {
  ssr: false,
  loading: () => (
    <div
      role="status"
      className="fixed bottom-24 right-4 z-50 rounded-xl border bg-background p-5 shadow-lg"
    >
      Opening AI Assistant...
    </div>
  ),
});
export default function WorkAssistantLauncher() {
  const pathname = usePathname(),
    userId = useAppSelector((state) => state.auth.userId);
  const [open, setOpen] = useState(false);
  const eligible = ["/dashboard", "/projects", "/calendar"].some(
    (path) => pathname === path || pathname.startsWith(path + "/"),
  );
  if (!eligible || !userId) return null;
  const context = resolveWorkContext(pathname);

  return (
    <>
      {open && (
        <Panel
          key={
            userId +
            ":" +
            conversationContextKey(context.projectId, context.audience)
          }
          userId={userId}
          projectId={context.projectId}
          audience={context.audience}
          contextLabel={context.label}
          onClose={() => setOpen(false)}
        />
      )}
      <Button
        type="button"
        size="lg"
        onClick={() => setOpen((value) => !value)}
        aria-label={open ? "Close AI Assistant" : "Open AI Assistant"}
        aria-expanded={open}
        aria-controls={open ? "work-assistant-panel" : undefined}
        className={`fixed bottom-4 right-4 z-40 h-11 w-11 rounded-full p-0 shadow-lg sm:bottom-5 sm:right-5 sm:h-12 sm:w-auto sm:gap-2 sm:px-4 ${open ? "max-sm:hidden" : ""}`}
      >
        <Bot className="size-5" aria-hidden="true" />
        <span className="hidden sm:inline">AI Assistant</span>
      </Button>
    </>
  );
}
