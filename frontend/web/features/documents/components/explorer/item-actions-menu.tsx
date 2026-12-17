"use client";

import { PERMISSION_REASON } from "@/lib/permission-feedback";
import React, { useRef } from "react";
import { DocumentItem } from "../../types/documents.types";
import {
  DocumentItemType,
  DocumentViewType,
  DocumentRole,
} from "../../types/documents.enums";
import { DocumentsIconButton } from "../ui/documents-icon-button";
import { MoreVertical } from "lucide-react";
import {
  FaEye,
  FaDownload,
  FaHistory,
  FaShareAlt,
  FaInfoCircle,
  FaEdit,
  FaFolderOpen,
  FaStar,
  FaRegStar,
  FaTrashAlt,
  FaUndo,
  FaTrash,
  FaPaperPlane,
  FaBook,
} from "react-icons/fa";

import { AnchoredMenu } from "@/components/ui/anchored-popup";
import { DocumentActionMenuItem as DropdownMenuItem } from "./document-action-menu-item";
import { isProjectRootFolder } from "../../utils/project-documents";
import { isNotebookSourceFile } from "@/features/ai/utils/notebook-source-selection";

interface ItemActionsMenuProps {
  item: DocumentItem;
  activeView: DocumentViewType;
  activeMenuId: string | null;
  setActiveMenuId: (id: string | null) => void;
  onRename: () => void;
  onMove: () => void;
  onToggleStar?: () => void;
  onArchive: (archive: boolean) => void;
  onViewDetails?: () => void;
  onDeletePermanently?: () => void;
  onPreview?: () => void;
  onDownload?: () => void;
  onManageVersions?: () => void;
  onShare?: () => void;
  onDownloadFolder?: () => void;
  onShareToChat?: () => void;
  onAddToNotebook?: () => void;
  isProjectDocuments?: boolean;
}

export function ItemActionsMenu({
  item,
  activeView,
  activeMenuId,
  setActiveMenuId,
  onRename,
  onMove,
  onToggleStar,
  onArchive,
  onViewDetails,
  onDeletePermanently,
  onPreview,
  onDownload,
  onManageVersions,
  onShare,
  onDownloadFolder,
  onShareToChat,
  onAddToNotebook,
  isProjectDocuments: isProjectContext = false,
}: ItemActionsMenuProps) {
  const menuId = React.useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const isProjectDocuments = isProjectContext || Boolean(item.projectId);
  const isProjectRoot = isProjectRootFolder(item);
  const isOpen = activeMenuId === item.id;
  const userRole = item.userRole ?? DocumentRole.NONE;
  const isOwner = userRole === DocumentRole.OWNER;
  const isEditor = userRole === DocumentRole.EDITOR;
  const canEdit = isOwner || isEditor;
  const canMove = isProjectDocuments ? canEdit : isOwner;
  const isFolder = item.type === DocumentItemType.FOLDER;
  const isSharedItem =
    activeView === DocumentViewType.SHARED || (!isProjectDocuments && !isOwner);

  const sendCopyAction =
    onShareToChat &&
    !item.isArchived &&
    activeView !== DocumentViewType.TRASH &&
    (isOwner || isEditor || userRole === DocumentRole.VIEWER) ? (
      <DropdownMenuItem
        closeOnClick={false}

        onClick={(e) => {
          e.stopPropagation();
          setActiveMenuId(null);
          onShareToChat();
        }}
        className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-info-content hover:bg-background transition cursor-pointer"
      >
        <FaPaperPlane className="h-3.5 w-3.5 text-info-content" />
        <span>Send a copy</span>
      </DropdownMenuItem>
    ) : null;

  const addToNotebookAction =
    onAddToNotebook &&
    !isFolder &&
    !item.isArchived &&
    activeView !== DocumentViewType.TRASH &&
    userRole !== DocumentRole.NONE &&
    isNotebookSourceFile({ name: item.name, size: item.sizeBytes }) ? (
      <DropdownMenuItem
        closeOnClick={false}
        onClick={(e) => {
          e.stopPropagation();
          setActiveMenuId(null);
          onAddToNotebook();
        }}
        className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
      >
        <FaBook className="h-3.5 w-3.5 text-link" />
        <span>Add to notebook</span>
      </DropdownMenuItem>
    ) : null;

  return (
    <div className="relative" ref={menuRef}>
      <DocumentsIconButton
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-controls={menuId}
        icon={MoreVertical}
        label="Actions"
        showTooltip={false}
        size="icon-sm"
        onClick={(e) => {
          e.stopPropagation();
          setActiveMenuId(isOpen ? null : item.id);
        }}
      />

      {isOpen ? (
        <AnchoredMenu
          id={menuId}
          onClose={() => setActiveMenuId(null)}
          side="bottom"
          align="end"
          aria-label="Document actions"
          className="z-50 w-48 rounded-panel border border-border bg-card p-2 text-xs font-semibold text-foreground animate-in fade-in slide-in-from-top-1 duration-150 shadow-panel"
        >
          {isSharedItem ? (
            <>
              {sendCopyAction}
              {addToNotebookAction}
              {!isFolder && onPreview ? (
                <DropdownMenuItem
                  closeOnClick={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onPreview();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-info-content hover:bg-background transition cursor-pointer"
                >
                  <FaEye className="h-3.5 w-3.5" />
                  <span>Preview</span>
                </DropdownMenuItem>
              ) : null}
              {!isFolder && onDownload ? (
                <DropdownMenuItem
                  closeOnClick={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDownload();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaDownload className="h-3.5 w-3.5 text-success-content" />
                  <span>Download</span>
                </DropdownMenuItem>
              ) : null}
              {isFolder && onDownloadFolder ? (
                <DropdownMenuItem
                  closeOnClick={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDownloadFolder();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaDownload className="h-3.5 w-3.5 text-success-content" />
                  <span>Download ZIP</span>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                closeOnClick={false}
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenuId(null);
                  onViewDetails?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
              >
                <FaInfoCircle className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Details</span>
              </DropdownMenuItem>
              {canEdit ? (
                <DropdownMenuItem
                  closeOnClick={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onRename();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaEdit className="h-3.5 w-3.5 text-warning-content" />
                  <span>Rename</span>
                </DropdownMenuItem>
              ) : null}
              {!isFolder && onManageVersions ? (
                <DropdownMenuItem
                  closeOnClick={false}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onManageVersions();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaHistory className="h-3.5 w-3.5 text-info-content" />
                  <span>Manage versions</span>
                </DropdownMenuItem>
              ) : null}
            </>
          ) : activeView !== DocumentViewType.TRASH ? (
            <>
              {!isFolder && onPreview ? (
                <DropdownMenuItem
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onPreview();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-info-content hover:bg-background transition cursor-pointer"
                >
                  <FaEye className="h-3.5 w-3.5" />
                  <span>Preview</span>
                </DropdownMenuItem>
              ) : null}

              {!isFolder && onDownload ? (
                <DropdownMenuItem
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDownload();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaDownload className="h-3.5 w-3.5 text-success-content" />
                  <span>Download</span>
                </DropdownMenuItem>
              ) : null}

              {isFolder && onDownloadFolder ? (
                <DropdownMenuItem
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDownloadFolder();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaDownload className="h-3.5 w-3.5 text-success-content" />
                  <span>Download ZIP</span>
                </DropdownMenuItem>
              ) : null}

              {!isFolder && onManageVersions ? (
                <DropdownMenuItem
                  blockedReason={
                    userRole === DocumentRole.NONE
                      ? PERMISSION_REASON.documentEdit
                      : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onManageVersions();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaHistory className="h-3.5 w-3.5 text-info-content" />
                  <span>Manage versions</span>
                </DropdownMenuItem>
              ) : null}

              {!isProjectDocuments && isOwner && onShare ? (
                <DropdownMenuItem
                  blockedReason={
                    !canEdit
                      ? isProjectDocuments
                        ? PERMISSION_REASON.projectDocuments
                        : PERMISSION_REASON.documentEdit
                      : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onShare();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-info-content hover:bg-background transition cursor-pointer"
                >
                  <FaShareAlt className="h-3.5 w-3.5 text-info-content" />
                  <span>Share</span>
                </DropdownMenuItem>
              ) : null}

              {sendCopyAction}
              {addToNotebookAction}

              <DropdownMenuItem
                closeOnClick={false}

                onClick={(e) => {
                  e.stopPropagation();
                  setActiveMenuId(null);
                  onViewDetails?.();
                }}
                className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
              >
                <FaInfoCircle className="h-3.5 w-3.5 text-muted-foreground" />
                <span>Details</span>
              </DropdownMenuItem>

              {
                <DropdownMenuItem
                  blockedReason={
                    !canEdit
                      ? isProjectDocuments
                        ? PERMISSION_REASON.projectDocuments
                        : PERMISSION_REASON.documentEdit
                      : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onRename();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaEdit className="h-3.5 w-3.5 text-warning-content" />
                  <span>Rename</span>
                </DropdownMenuItem>
              }

              {!isProjectRoot && (
                <DropdownMenuItem
                  blockedReason={
                    !canMove
                      ? isProjectDocuments
                        ? PERMISSION_REASON.projectDocuments
                        : PERMISSION_REASON.documentOwner
                      : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onMove();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  <FaFolderOpen className="h-3.5 w-3.5 text-success-content" />
                  <span>Move</span>
                </DropdownMenuItem>
              )}

              {!isProjectDocuments && onToggleStar ? (
                <DropdownMenuItem
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onToggleStar();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-foreground hover:bg-background transition cursor-pointer"
                >
                  {item.isStarred ? (
                    <FaStar className="h-3.5 w-3.5 text-warning-content fill-warning-content" />
                  ) : (
                    <FaRegStar className="h-3.5 w-3.5 text-warning-content" />
                  )}
                  <span>{item.isStarred ? "Unstar" : "Star"}</span>
                </DropdownMenuItem>
              ) : null}

              {!isProjectDocuments ? (
                <DropdownMenuItem
                  blockedReason={
                    !isOwner ? PERMISSION_REASON.documentOwner : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onArchive(true);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-destructive-content hover:bg-destructive-soft/50 transition cursor-pointer border-t border-border mt-1 pt-2"
                >
                  <FaTrashAlt className="h-3.5 w-3.5 text-destructive-content" />
                  <span>Move to trash</span>
                </DropdownMenuItem>
              ) : null}

              {isProjectDocuments && !isProjectRoot && onDeletePermanently ? (
                <DropdownMenuItem
                  blockedReason={
                    !canEdit
                      ? isProjectDocuments
                        ? PERMISSION_REASON.projectDocuments
                        : PERMISSION_REASON.documentEdit
                      : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDeletePermanently();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-destructive-content hover:bg-destructive-soft/50 transition cursor-pointer border-t border-border mt-1 pt-2"
                >
                  <FaTrash className="h-3.5 w-3.5 text-destructive-content" />
                  <span>Delete permanently</span>
                </DropdownMenuItem>
              ) : null}
            </>
          ) : (
            <>
              {
                <DropdownMenuItem
                  blockedReason={
                    !isOwner ? PERMISSION_REASON.documentOwner : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onArchive(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-success-content hover:bg-success-soft/50 transition cursor-pointer"
                >
                  <FaUndo className="h-3.5 w-3.5 text-success-content" />
                  <span>Restore</span>
                </DropdownMenuItem>
              }

              {onDeletePermanently ? (
                <DropdownMenuItem
                  blockedReason={
                    !isOwner ? PERMISSION_REASON.documentOwner : undefined
                  }
                  closeOnClick={false}

                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveMenuId(null);
                    onDeletePermanently();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-control px-3 py-2 text-destructive-content hover:bg-destructive-soft/50 transition cursor-pointer border-t border-border mt-1 pt-2"
                >
                  <FaTrash className="h-3.5 w-3.5 text-destructive-content" />
                  <span>Delete permanently</span>
                </DropdownMenuItem>
              ) : null}
            </>
          )}
        </AnchoredMenu>
      ) : null}
    </div>
  );
}

export default React.memo(ItemActionsMenu);
