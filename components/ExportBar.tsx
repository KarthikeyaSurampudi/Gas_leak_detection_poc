"use client";

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  ChevronDown,
  Download,
  FileImage,
  FileSpreadsheet,
  FileText,
  Link2,
  Map,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { exportCsv, exportGeoJson, exportPng } from "@/lib/client/export";
import type { Detection } from "@/lib/types";

export function ExportBar({
  detections,
  mapId,
  timelineId,
}: {
  detections: Detection[];
  mapId?: string;
  timelineId?: string;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState("");
  return (
    <div className="export-control">
      <span className="export-feedback" role="status">
        {feedback}
      </span>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger className="button">
          <Download size={16} aria-hidden /> Export <ChevronDown size={14} aria-hidden />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="export-menu" align="end" sideOffset={6}>
            <DropdownMenu.Item onSelect={() => router.push(`/report${window.location.search}`)}>
              <FileText size={16} aria-hidden /> Site report (PDF)
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => exportCsv(detections)}>
              <FileSpreadsheet size={16} aria-hidden /> Download CSV
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => exportGeoJson(detections)}>
              <Map size={16} aria-hidden /> Download GeoJSON
            </DropdownMenu.Item>
            {mapId && (
              <DropdownMenu.Item
                onSelect={() =>
                  exportPng(
                    document.getElementById(mapId),
                    timelineId ? document.getElementById(timelineId) : null,
                  )
                }
              >
                <FileImage size={16} aria-hidden /> Download PNG
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              onSelect={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.href);
                  setFeedback("Link copied");
                } catch {
                  setFeedback("Could not copy link");
                }
              }}
            >
              <Link2 size={16} aria-hidden /> Copy link
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
