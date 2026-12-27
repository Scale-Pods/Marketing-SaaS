"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, ExternalLink, FileText, Link2, Search } from "lucide-react";
import { FILE_SOURCES, filterFiles, ticketKey, type FileFilters, type WorkFile } from "@growth-os/shared";
import { Badge } from "@/components/ui/Badge";
import { shortDate } from "@/components/board/dates";

const PAGE = 60;
const size = (bytes: number | null) => (bytes === null ? "" : bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

interface Props {
  files: WorkFile[];
  brands: { id: string; name: string }[];
  projects: { id: string; name: string }[];
}

export function FilesView({ files, brands, projects }: Props) {
  const [filters, setFilters] = useState<FileFilters>({ search: "", brandId: "", projectId: "", source: "" });
  const [shown, setShown] = useState(PAGE);
  const set = <K extends keyof FileFilters>(key: K, value: FileFilters[K]) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setShown(PAGE);
  };
  const found = filterFiles(files, filters);
  const select = "input !w-auto !py-1.5 !text-xs";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-60">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Search files" className="input !py-1.5 !pl-9 !text-sm" placeholder="Search files and tasks" value={filters.search} onChange={(e) => set("search", e.target.value)} />
        </div>
        <select aria-label="Kind" className={select} value={filters.source} onChange={(e) => set("source", e.target.value as FileFilters["source"])}>
          <option value="">Every kind</option>
          {Object.entries(FILE_SOURCES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
        {brands.length > 1 && (
          <select aria-label="Brand" className={select} value={filters.brandId} onChange={(e) => set("brandId", e.target.value)}>
            <option value="">All brands</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        )}
        {projects.length > 0 && (
          <select aria-label="Project" className={select} value={filters.projectId} onChange={(e) => set("projectId", e.target.value)}>
            <option value="">All projects</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{found.length} file{found.length === 1 ? "" : "s"}</span>
      </div>

      {found.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/60 py-16 text-center text-sm text-muted-foreground">
          {files.length === 0 ? "No files yet. Add one to a task on the Board and it shows here." : "Nothing matches."}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
          {found.slice(0, shown).map((f) => (
            <li key={`${f.source}-${f.id}`} className="card flex min-w-0 flex-col overflow-hidden !p-0">
              <div className="flex h-36 items-center justify-center bg-black/30 text-muted-foreground">
                {f.preview && f.type === "image" ? (
                  <a href={f.preview} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.name}`} className="h-full w-full"><img src={f.preview} alt="" loading="lazy" className="h-full w-full object-contain" /></a>
                ) : f.preview && f.type === "video" ? (
                  <video src={f.preview} controls preload="metadata" className="h-full w-full object-contain" />
                ) : f.preview && f.type === "pdf" ? (
                  <a href={f.preview} target="_blank" rel="noopener noreferrer" aria-label={`Open ${f.name}`}><FileText className="h-8 w-8" /></a>
                ) : f.type === "link" ? <Link2 aria-hidden className="h-8 w-8" /> : <FileText aria-hidden className="h-8 w-8" />}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-2.5">
                <p className="truncate text-[13px] text-foreground" title={f.name}>{f.name}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {f.taskNumber === null ? <Link href="/review" className="hover:text-foreground">{f.taskTitle}</Link> : (
                    <Link href={`/board?ticket=${f.taskNumber}`} className="hover:text-foreground">{ticketKey(f.taskNumber)} · {f.taskTitle}</Link>
                  )}
                </p>
                <div className="mt-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  {f.source === "final" ? <Badge tone="green">Final</Badge> : f.version !== null ? <Badge tone="grey">V{f.version}</Badge> : null}
                  <span className="truncate">{shortDate(f.at)}{f.sizeBytes !== null ? ` · ${size(f.sizeBytes)}` : ""}</span>
                  {f.href && (
                    <a href={f.href} {...(f.type === "link" ? { target: "_blank", rel: "noopener noreferrer" } : {})} aria-label={`${f.type === "link" ? "Open" : "Download"} ${f.name}`} className="ml-auto shrink-0 rounded p-1 hover:text-foreground">
                      {f.type === "link" ? <ExternalLink className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                    </a>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {found.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)} className="btn-ghost mx-auto block px-4 py-2 text-xs">Show more</button>
      )}
    </div>
  );
}
