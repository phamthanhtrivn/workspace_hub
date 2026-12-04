"use client";

import React from "react";
import type { DocumentMultiSelection } from "../../types/document-bulk.types";
import { DocumentItem } from "../../types/documents.types";
import { DocumentViewType } from "../../types/documents.enums";
import { ListViewRow } from "./list-view-row";
import { Table, TableBody } from "@/components/ui/table";

interface ListViewProps {
  items: DocumentItem[];
  activeView: DocumentViewType;
  footer?: React.ReactNode;
  scrollContainerRef?: React.Ref<HTMLDivElement>;
  selection?: DocumentMultiSelection;
  selectedItemId: string | null;
  onSelectItem: (id: string | null) => void;
  onOpenItem: (item: DocumentItem) => void;
  activeMenuId: string | null;
  setActiveMenuId: (id: string | null) => void;
  onOpenDetails: (item: DocumentItem) => void;
  onRename: (item: DocumentItem) => void;
  onMove: (id: string) => void;
  onToggleStar?: (item: DocumentItem) => void;
  onMoveToTrash: (item: DocumentItem) => void;
  onRestore: (item: DocumentItem) => void;
  onDeletePermanently: (item: DocumentItem) => void;
  onPreview?: (item: DocumentItem) => void;
  onDownload?: (item: DocumentItem) => void;
  onDownloadFolder?: (item: DocumentItem) => void;
  onManageVersions?: (item: DocumentItem) => void;
  onShare?: (item: DocumentItem) => void;
  onShareToChat?: (item: DocumentItem) => void;
  onAddToNotebook?: (item: DocumentItem) => void;
  isProjectDocuments?: boolean;
}

function ListView({
  items,
  activeView,
  footer,
  scrollContainerRef,
  selection,
  selectedItemId,
  onSelectItem,
  onOpenItem,
  activeMenuId,
  setActiveMenuId,
  onOpenDetails,
  onRename,
  onMove,
  onToggleStar,
  onMoveToTrash,
  onRestore,
  onDeletePermanently,
  onPreview,
  onDownload,
  onDownloadFolder,
  onManageVersions,
  onShare,
  onShareToChat,
  onAddToNotebook,
  isProjectDocuments = false,
}: ListViewProps) {
  return (
    <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-panel border border-border bg-card animate-in fade-in duration-200">
      <div
        ref={scrollContainerRef}
        className="flex-1 min-h-0 min-w-0 overflow-auto"
      >
        <Table
          unstyled
          className="w-full min-w-0 border-collapse text-left text-sm text-foreground sm:min-w-[520px] md:min-w-[640px]"
        >
          <TableBody unstyled className="divide-y divide-border">
            {items.map((item) => (
              <ListViewRow
                key={item.id}
                item={item}
                selection={selection}
                selectedItemId={selectedItemId}
                onSelect={onSelectItem}
                onFolderClick={onOpenItem}
                activeView={activeView}
                activeMenuId={activeMenuId}
                setActiveMenuId={setActiveMenuId}
                onRename={onRename}
                onMove={onMove}
                onToggleStar={onToggleStar}
                onMoveToTrash={onMoveToTrash}
                onRestore={onRestore}
                onViewDetails={onOpenDetails}
                onDeletePermanently={onDeletePermanently}
                onPreview={onPreview}
                onDownload={onDownload}
                onDownloadFolder={onDownloadFolder}
                onManageVersions={onManageVersions}
                onShare={onShare}
                onShareToChat={onShareToChat}
                onAddToNotebook={onAddToNotebook}
                isProjectDocuments={isProjectDocuments}
              />
            ))}
          </TableBody>
        </Table>
        {footer}
      </div>
    </div>
  );
}

export default React.memo(ListView);
