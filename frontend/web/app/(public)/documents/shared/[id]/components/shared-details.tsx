"use client";

import React from "react";
import { Globe, Lock, Download, History, Edit3 } from "lucide-react";
import { DocumentIcon } from "@/features/documents/components/common/document-icon";
import { DocumentItem } from "@/features/documents/types/documents.types";
import {
  DocumentRole,
  LinkAccess,
} from "@/features/documents/types/documents.enums";
import { LINK_ACCESS_LABELS } from "@/features/documents/types/documents.constants";
import {
  formatBytes,
  getDocumentRoleMetadata,
} from "@/features/documents/utils/documents.utils";
import { Button } from "@/components/ui/button";

interface SharedDetailsProps {
  item: DocumentItem;
  userRole: DocumentRole | "NONE";
  onDownload?: () => void;
  onViewVersions?: () => void;
  onRename?: () => void;
}

export function SharedDetails({
  item,
  userRole,
  onDownload,
  onViewVersions,
  onRename,
}: SharedDetailsProps) {
  const {
    badgeText: roleBadgeText,
    badgeColor: roleBadgeColor,
    Icon: RoleIcon,
  } = getDocumentRoleMetadata(userRole);
  const linkAccess = item.linkAccess ?? LinkAccess.NONE;
  const AccessIcon = linkAccess === LinkAccess.NONE ? Lock : Globe;

  return (
    <div className="flex flex-col items-start justify-between gap-4 rounded-dialog border border-border bg-card p-4 sm:p-6 md:flex-row md:items-center">
      <div className="flex w-full min-w-0 items-center gap-3 sm:gap-4 md:w-auto md:flex-1">
        <DocumentIcon item={item} iconSize={28} className="shrink-0 rounded-panel p-3" />
        <div className="min-w-0 flex-1">
          <h1 className="flex min-w-0 max-w-full items-center gap-1.5 text-base font-semibold leading-tight text-foreground md:max-w-md">
            <span className="min-w-0 truncate">{item.name}</span>
            {onRename && (
              <Button
                variant="unstyled"
                onClick={onRename}
                title="Rename document"
                className="p-1 text-muted-foreground hover:text-muted-foreground hover:bg-background rounded-control transition-all cursor-pointer shrink-0"
              >
                <Edit3 size={14} />
              </Button>
            )}
          </h1>
          <div className="flex items-center gap-3 text-xs text-muted-foreground font-semibold mt-1.5 flex-wrap">
            <span>Size: {formatBytes(item.sizeBytes)}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-accent" />
            <span className="max-w-full truncate">Owner: {item.ownerEmail}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-accent" />

            {/* General Link Access Badge */}
            <div className="flex items-center gap-1 text-muted-foreground bg-muted rounded-lg px-2 py-0.5 font-semibold uppercase text-xs tracking-wide border border-border">
              <AccessIcon aria-hidden="true" size={10} />
              <span>{LINK_ACCESS_LABELS[linkAccess]}</span>
            </div>

            {/* Custom User Role Badge */}
            <div
              className={`flex items-center gap-1 rounded-lg px-2 py-0.5 font-semibold uppercase text-xs tracking-wide border ${roleBadgeColor}`}
            >
              <RoleIcon size={10} />
              <span>{roleBadgeText}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col items-stretch gap-2 border-t border-border pt-4 sm:flex-row sm:items-center md:w-auto md:border-t-0 md:pt-0">
        {onViewVersions && (
          <Button
            variant="unstyled"
            onClick={onViewVersions}
            className="flex items-center justify-center gap-1.5 rounded-control border border-border hover:bg-background text-muted-foreground px-4 py-3 text-xs font-semibold transition-all cursor-pointer w-full md:w-auto"
          >
            <History size={14} />
            <span>Version history</span>
          </Button>
        )}
        {onDownload && (
          <Button
            variant="unstyled"
            onClick={onDownload}
            className="flex items-center justify-center gap-2 rounded-control bg-primary hover:bg-primary text-primary-foreground px-5 py-3 text-xs font-semibold cursor-pointer transition-all w-full md:w-auto"
          >
            <Download size={14} />
            <span>Download file</span>
          </Button>
        )}
      </div>
    </div>
  );
}
