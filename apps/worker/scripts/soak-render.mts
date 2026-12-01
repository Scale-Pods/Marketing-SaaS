// Soak test for the carousel renderer: 20 consecutive 5-slide renders (PNG + PDF) through ONE persistent browser.
// Passes when every render succeeds and the number of browser processes stays flat (nothing leaks).
//   pnpm --filter @growth-os/worker soak:render
// No AI, no network, no cost. Needs Chrome (CHROME_BIN) on this machine.
import { execSync } from "node:child_process";
import { join } from "node:path";

const { BrowserPool } = await import("../src/render/browser.ts");
const { carouselRenderer } = await import("../src/render/carousel.ts");
const { carouselTheme } = await import("../src/render/theme.ts");
const { buildBrandContext } = await import("../../../packages/shared/src/brandContext.ts");

const RUNS = Number(process.env.SOAK_RUNS ?? 20);
const quiet = { info() {}, warn: (m: string) => process.stdout.write(`warn: ${m}\n`), error() {} };

/** Processes belonging to OUR browser only: the main process plus its children (the user's own Chrome is ignored). */
function treeSize(pid: number | null): number {
  if (!pid) return 0;
  try {
    if (process.platform === "win32") {
      const out = execSync(
        `powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ParentProcessId=${pid} or ProcessId=${pid}' | Measure-Object).Count"`,
        { encoding: "utf8" },
      );
      return Number(out.trim()) || 0;
    }
    const out = execSync(`ps -A -o pid=,ppid=`, { encoding: "utf8" });
    return out.split("\n").filter((l) => {
      const [a, b] = l.trim().split(/\s+/).map(Number);
      return a === pid || b === pid;
    }).length;
  } catch {
    return -1;
  }
}

const ctx = buildBrandContext({
  brand: { id: "b", org_id: "o", name: "Soak Test Co", status: "active", created_at: "", updated_at: "" } as never,
  kit: { colors: { primary: "#C8102E", secondary: "#F2A900", accent: "#F2A900", background: "#1B1B1B", text: "#FFFFFF" } } as never,
});
const theme = carouselTheme(ctx, { fontsDir: join(process.cwd(), "assets", "fonts") });
const outline = [
  { type: "cover" as const, eyebrow: "Soak", headline: "Twenty renders\nin a row", subhead: "Nothing should leak." },
  { type: "step" as const, label: "STEP 1", heading: "Open one browser", items: [{ heading: "Reuse it", body: "No process per frame." }] },
  { type: "step" as const, label: "STEP 2", heading: "Close every page", items: [{ heading: "Always", body: "Even on errors." }, { heading: "Recycle", body: "After many pages." }] },
  { type: "stat" as const, eyebrow: "Target", value: "20", label: "renders without a leak" },
  { type: "cta" as const, eyebrow: "Done", headline: "Ship it", action: "Deploy the worker" },
];

const pool = new BrowserPool(process.env, quiet);
const renderer = carouselRenderer(pool);
const counts: number[] = [];
const pids = new Set<number>();
const t0 = Date.now();
let failures = 0;
try {
  for (let i = 1; i <= RUNS; i++) {
    try {
      const r = await renderer.render({ outline, theme, size: { width: 1080, height: 1350 }, exports: ["png", "pdf"] });
      if (r.slides.length !== 5 || !r.pdf) throw new Error("incomplete render");
    } catch (e) {
      failures++;
      process.stdout.write(`render ${i} failed: ${e instanceof Error ? e.message : String(e)}
`);
    }
    const pid = await pool.pid();
    if (pid) pids.add(pid);
    counts.push(treeSize(pid));
  }
} finally {
  await pool.close();
}
await new Promise((r) => setTimeout(r, 1500));
const leftAfterClose = [...pids].reduce((a, pid) => a + Math.max(0, treeSize(pid)), 0);
const secs = ((Date.now() - t0) / 1000).toFixed(1);
process.stdout.write(`renders: ${RUNS}, failed: ${failures}, time: ${secs}s (${(Number(secs) / RUNS).toFixed(1)}s per 5-slide render)
`);
process.stdout.write(`renderer browser processes after each render: ${counts.join(" ")}
`);
process.stdout.write(`browsers used: ${pids.size}; processes left after closing: ${leftAfterClose}
`);
// A leak shows as a rising trend across runs, or processes left behind after closing.
const head = counts.slice(0, 5);
const tail = counts.slice(-5);
const rising = counts.length >= 10 && Math.max(...tail) > Math.max(...head) + 2;
const leaked = rising || leftAfterClose > 0;
process.stdout.write(failures === 0 && !leaked ? "PASS  soak: every render succeeded, the process count stayed flat and nothing was left behind\n" : "FAIL  soak\n");
process.exit(failures === 0 && !leaked ? 0 : 1);
