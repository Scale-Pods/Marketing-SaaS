import type { Json, StrategySectionKey } from "@growth-os/db";
import { Badge } from "@/components/ui/Badge";
import { PlatformBadge } from "@/components/ui/PlatformBadge";

/**
 * Lays out one strategy section. The shapes are the ones the server checks before saving (packages/ai strategy prompts);
 * anything unexpected (an older or partial section) is read defensively and simply shows what is there.
 */
type Row = Record<string, unknown>;
const rows = (value: Json | undefined, key: string): Row[] => {
  const list = (value as Row | null | undefined)?.[key];
  return Array.isArray(list) ? (list.filter((x) => x && typeof x === "object") as Row[]) : [];
};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-sm text-foreground">{children}</div>
    </div>
  );
}

const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid gap-3 md:grid-cols-2">{children}</div>;
const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="panel space-y-2.5 p-4">
    <h4 className="font-semibold text-foreground">{title}</h4>
    {children}
  </div>
);

export function SectionContent({ section, value }: { section: StrategySectionKey; value: Json | undefined }) {
  const empty = <p className="text-sm text-muted-foreground">Nothing generated for this section yet. Use Regenerate to create it.</p>;

  if (section === "campaign_planning") {
    const list = rows(value, "campaigns");
    if (!list.length) return empty;
    return (
      <Grid>
        {list.map((c, i) => (
          <Box key={i} title={str(c.name)}>
            <Field label="Objective">{str(c.objective)}</Field>
            <Field label="Key message">{str(c.key_message)}</Field>
            <Field label="Duration">{str(c.duration)}</Field>
            <div className="flex flex-wrap gap-1.5">
              {strs(c.channels).map((ch) => (
                <Badge key={ch} tone="blue">
                  {ch}
                </Badge>
              ))}
            </div>
          </Box>
        ))}
      </Grid>
    );
  }

  if (section === "weekly_content_strategy") {
    const weeks = rows(value, "weeks");
    if (!weeks.length) return empty;
    return (
      <div className="space-y-3">
        {weeks.map((w, i) => (
          <Box key={i} title={[str(w.week), str(w.theme)].filter(Boolean).join(": ")}>
            <ul className="divide-y divide-border/50">
              {(Array.isArray(w.posts) ? (w.posts as Row[]) : []).map((p, j) => (
                <li key={j} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="w-16 shrink-0 text-xs font-semibold text-muted-foreground">{str(p.day)}</span>
                  <PlatformBadge platform={str(p.platform).toLowerCase()} />
                  <Badge tone="grey">{str(p.content_type)}</Badge>
                  <span className="min-w-[200px] flex-1 text-foreground">{str(p.idea)}</span>
                </li>
              ))}
            </ul>
          </Box>
        ))}
      </div>
    );
  }

  if (section === "content_pillars") {
    const list = rows(value, "pillars");
    if (!list.length) return empty;
    return (
      <Grid>
        {list.map((p, i) => (
          <Box key={i} title={str(p.name)}>
            <p className="text-sm text-muted-foreground">{str(p.why)}</p>
            <ul className="list-disc space-y-1 pl-5 text-sm text-foreground marker:text-primary">
              {strs(p.example_angles).map((a, j) => (
                <li key={j}>{a}</li>
              ))}
            </ul>
          </Box>
        ))}
      </Grid>
    );
  }

  if (section === "lead_generation_strategy") {
    const list = rows(value, "tactics");
    if (!list.length) return empty;
    return (
      <Grid>
        {list.map((t, i) => (
          <Box key={i} title={str(t.name)}>
            <p className="text-sm text-foreground">{str(t.description)}</p>
            <Field label="Measure">{str(t.metric)}</Field>
          </Box>
        ))}
      </Grid>
    );
  }

  const list = rows(value, "ctas");
  if (!list.length) return empty;
  return (
    <Grid>
      {list.map((c, i) => (
        <Box key={i} title={str(c.cta)}>
          <Field label="Where">{str(c.where)}</Field>
          <Field label="Why">{str(c.rationale)}</Field>
        </Box>
      ))}
    </Grid>
  );
}

/** Platform strategy: one card per platform. */
export function PlatformCards({ value }: { value: Json | undefined }) {
  const list = rows(value, "platforms");
  if (!list.length) return <p className="text-sm text-muted-foreground">No platform strategy yet. Use Regenerate to create it.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {list.map((p, i) => (
        <div key={i} className="panel space-y-2.5 p-4">
          <PlatformBadge platform={str(p.platform).toLowerCase()} />
          <Field label="Role">{str(p.role)}</Field>
          <Field label="Cadence">{str(p.cadence)}</Field>
          <div className="flex flex-wrap gap-1.5">
            {strs(p.formats).map((f) => (
              <Badge key={f} tone="grey">
                {f}
              </Badge>
            ))}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground marker:text-primary">
            {strs(p.tips).map((t, j) => (
              <li key={j}>{t}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
