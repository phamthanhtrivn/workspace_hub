"use client";
import { useState } from "react";
import { BookOpen } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import dialogLayout from "@/components/ui/responsive-dialog.module.css";
import { useAppSelector } from "@/store/store";
import { ADD_TO_NOTEBOOK_MESSAGES } from "../../constants/add-to-notebook";
import type { NotebookSourceInput } from "../../types/add-to-notebook";
import type { NotebookListItem } from "../../types/notebook-list";
import { AddToNotebookList } from "./add-to-notebook-list";
import { AddToNotebookTarget } from "./add-to-notebook-target";

interface AddToNotebookDialogProps {
  input: NotebookSourceInput;
  onClose: () => void;
}

/**
 * Shared "Add to notebook" action for Documents, tasks, chat and meetings.
 * Mount it only while a file is chosen so idle pages carry no notebook state.
 */
export function AddToNotebookDialog({
  input,
  onClose,
}: AddToNotebookDialogProps) {
  const userId = useAppSelector((state) => state.auth.userId);
  const [target, setTarget] = useState<NotebookListItem | null>(null);
  const close = () => {
    setTarget(null);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={`${dialogLayout.surface} max-w-lg rounded-dialog bg-card p-6 text-card-foreground`}
      >
        <DialogHeader className="space-y-1 text-left">
          <DialogTitle className="flex items-center gap-2">
            <BookOpen className="size-5 text-link" aria-hidden="true" />
            {ADD_TO_NOTEBOOK_MESSAGES.title}
          </DialogTitle>
          <DialogDescription>
            {ADD_TO_NOTEBOOK_MESSAGES.description}
          </DialogDescription>
        </DialogHeader>
        <div className={`${dialogLayout.body} mt-4`}>
          {userId ? (
            target ? (
              <AddToNotebookTarget
                key={target.id}
                notebook={target}
                input={input}
                onBack={() => setTarget(null)}
                onClose={close}
              />
            ) : (
              <AddToNotebookList userId={userId} onSelect={setTarget} />
            )
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
