"use client";

import { Copy, Download } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Markdown } from "@/components/ui/Markdown";
import { useToast } from "@/components/ui/Toast";

/** The whole strategy as one document, to read, copy or keep as a file. */
export function StrategyDocument({ markdown, fileName }: { markdown: string; fileName: string }) {
  const { notify } = useToast();

  async function copy() {
    try {
      await navigator.clipboard.writeText(markdown);
      notify("Copied", "success");
    } catch {
      notify("Your browser did not allow copying. Use Download instead.", "error");
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    // After the browser has taken it.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">The full plan in Markdown, ready to paste into a document.</p>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={copy} className="min-h-[36px]">
            <Copy className="mr-1.5 h-3.5 w-3.5" /> Copy
          </Button>
          <Button variant="ghost" onClick={download} className="min-h-[36px]">
            <Download className="mr-1.5 h-3.5 w-3.5" /> Download
          </Button>
        </div>
      </div>
      <Markdown text={markdown} />
    </Card>
  );
}
