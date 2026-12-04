"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Bot } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Task } from "@/features/project/types/project";

const Panel = dynamic(() => import("./work-assistant-panel"), { ssr: false });
export function TaskAssistantButton({
  task,
  userId,
}: {
  task: Task;
  userId: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setOpen(true)}
        aria-expanded={open}
      >
        <Bot aria-hidden="true" /> Ask AI
      </Button>
      {open && (
        <Panel
          taskId={task.id}
          projectId={task.projectId}
          userId={userId}
          audience="mine"
          contextLabel={task.title}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
