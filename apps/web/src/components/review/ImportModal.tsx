"use client";

import { useEffect, useMemo, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { mediaPickProblem } from "@growth-os/shared";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { uploadPostFile } from "@/lib/client/upload";
import { createManualContentAction } from "@/app/(app)/publishing/actions";
import type { Reviewer } from "./types";

const PLATFORMS = [
  { value: "instagram", label: "Instagram" },
  { value: "facebook", label: "Facebook" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "x", label: "X" },
  { value: "youtube", label: "YouTube" },
] as const;

export const MEDIA_ACCEPT = "image/png,image/jpeg,image/webp,video/mp4,video/quicktime,application/pdf";

/** Bring a finished design in from the computer. It joins the queue like any other post: never straight to approved. */
export function ImportModal({ brandId, brandName, reviewers, firstStep, onClose, onCreated }: {
  brandId: string;
  brandName: string;
  reviewers: Reviewer[];
  /** With approval steps, the name of the first one: nobody is picked by hand then. */
  firstStep?: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { notify } = useToast();
  const [files, setFiles] = useState<File[]>([]);
  const [platform, setPlatform] = useState<(typeof PLATFORMS)[number]["value"]>("instagram");
  const [caption, setCaption] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [saving, setSaving] = useState(false);

  const previews = useMemo(() => files.map((f) => (f.type.startsWith("application/") ? null : URL.createObjectURL(f))), [files]);
  useEffect(() => () => previews.forEach((p) => p && URL.revokeObjectURL(p)), [previews]);

  const problem = files.length ? mediaPickProblem(files.map((f) => f.type)) : null;

  async function save() {
    setSaving(true);
    try {
      const assetIds: string[] = [];
      for (const file of files) assetIds.push(await uploadPostFile(file, brandId));
      const res = await createManualContentAction({
        brandId,
        body: caption.trim(),
        hashtags: [],
        assetIds,
        platform,
        next: reviewer ? "review" : "save",
        reviewerId: reviewer && reviewer !== "any" ? reviewer : undefined,
      });
      if (!res.ok) throw new Error(res.error.message);
      if (res.data.problem) notify(`Added to Creative Review, but it was not sent for review: ${res.data.problem}`, "error");
      else notify(reviewer ? "Imported and sent for review" : "Imported into Creative Review", "success");
      onCreated();
      onClose();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not import that creative.", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={saving ? () => {} : onClose} title="Import a creative" size="lg">
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          Bring a design in from your computer for {brandName}: up to 10 pictures, or one video or PDF.
        </p>

        <label className="panel flex min-h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 !p-4 text-xs font-semibold text-foreground focus-within:ring-2 focus-within:ring-primary">
          <Upload className="h-4 w-4 text-primary" />
          {files.length ? "Choose different files" : "Choose files"}
          <input
            type="file"
            multiple
            accept={MEDIA_ACCEPT}
            className="sr-only"
            disabled={saving}
            onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
          />
        </label>

        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Chosen files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-lg bg-fill-tertiary" title={f.name}>
                {!previews[i] ? (
                  <FileText className="h-6 w-6 text-muted-foreground" />
                ) : f.type.startsWith("video/") ? (
                  <video src={previews[i]!} muted className="h-full w-full object-cover" />
                ) : (
                  <img src={previews[i]!} alt={f.name} className="h-full w-full object-cover" />
                )}
              </li>
            ))}
          </ul>
        )}
        {problem && (
          <p role="alert" className="text-xs text-destructive">
            {problem}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="import-platform" className="text-xs font-semibold text-foreground">Platform</label>
            <select id="import-platform" value={platform} onChange={(e) => setPlatform(e.target.value as typeof platform)} className="input w-full">
              {PLATFORMS.map((p) => (
                <option key={p.value} value={p.value}>{p.label}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="import-reviewer" className="text-xs font-semibold text-foreground">Send for review to</label>
            <select id="import-reviewer" value={reviewer} onChange={(e) => setReviewer(e.target.value)} className="input w-full">
              <option value="">Nobody yet</option>
              <option value="any">{firstStep ? `Step 1: ${firstStep}` : "Anyone who can approve"}</option>
              {!firstStep &&
                reviewers.map((r) => (
                  <option key={r.userId} value={r.userId}>{r.name}</option>
                ))}
            </select>
          </div>
        </div>

        <div className="space-y-1">
          <label htmlFor="import-caption" className="text-xs font-semibold text-foreground">Caption (optional)</label>
          <textarea
            id="import-caption"
            rows={3}
            maxLength={5000}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="The post text that goes with it. Its first line names the post."
            className="input w-full"
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={saving} className="min-h-[40px]">Cancel</Button>
          <Button type="button" onClick={() => void save()} loading={saving} disabled={files.length === 0 || Boolean(problem)} className="min-h-[40px]">
            Add to Creative Review
          </Button>
        </div>
      </div>
    </Modal>
  );
}
