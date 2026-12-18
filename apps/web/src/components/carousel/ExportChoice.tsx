import type { CarouselExport } from "@growth-os/shared";
import { Chip } from "@/components/trend-alerts/Chip";

/** What to produce. Images are always made; the PDF and the videos are extra. */
export function ExportChoice({ value, onChange, disabled }: { value: CarouselExport[]; onChange: (v: CarouselExport[]) => void; disabled?: boolean }) {
  const toggle = (x: CarouselExport) => !disabled && onChange(value.includes(x) ? value.filter((v) => v !== x) : [...value, x]);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-foreground">Make</span>
      <span className="badge !normal-case">Images, always</span>
      <Chip active={value.includes("pdf")} onClick={() => toggle("pdf")}>
        PDF for LinkedIn
      </Chip>
      <Chip active={value.includes("mp4")} onClick={() => toggle("mp4")}>
        A video per slide
      </Chip>
    </div>
  );
}
