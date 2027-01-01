"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, HelpCircle, Image as ImageIcon, Layers, Palette, RefreshCw } from "lucide-react";
import { clsx } from "clsx";
import {
  CREATE_FORMAT_LABEL, CREATE_LIMITS, CREATE_NEEDS, ESTIMATED_CREDITS, MAX_VARIANTS, PLATFORM_LIMITS, STUDIO_RATIOS, answerNote, creditsText, ideasCredits, shapeFor, versionShape,
  type CreateFormat, type StudioRatio,
} from "@growth-os/shared";
import type { ModelInfo } from "@growth-os/ai";
import type { CreateDraft } from "@growth-os/db";
import { makeIdeaAction, newIdeasAction } from "@/app/(app)/create/actions";
import { Chip } from "@/components/trend-alerts/Chip";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";

export interface PictureOptions {
  models: ModelInfo[];
  defaultModel: string;
  /** By model, then shape: the credits for one picture, two pictures, and so on. Null: no price, so not offered. */
  credits: Record<string, Record<string, number[]> | null>;
}

interface IdeaCardsProps {
  draft: CreateDraft;
  /** What this person may make. */
  formats: CreateFormat[];
  pictures: PictureOptions;
  /** Only the ideas that were not picked, under a finished post. */
  rest?: boolean;
}

/** Step 2: three ideas with their price, one question at most, and room to say what should change. */
export function IdeaCards({ draft, formats, pictures, rest }: IdeaCardsProps) {
  const router = useRouter();
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  /** Which button is working. */
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [answer, setAnswer] = useState("");
  const [more, setMore] = useState(false);
  const [model, setModel] = useState(draft.settings.model ?? pictures.defaultModel);
  const [ratio, setRatio] = useState<StudioRatio>(draft.settings.aspect_ratio ?? shapeFor(draft.platforms));
  const [count, setCount] = useState(draft.settings.variant_count ?? 1);

  // An attached picture needs a model that can look at it.
  const models = pictures.models.filter((m) => pictures.credits[m.id] && (draft.file_kind !== "picture" || m.acceptsReferenceImage));
  const chosen = models.find((m) => m.id === model) ?? models[0];
  const ratios = STUDIO_RATIOS.filter((r) => (chosen?.aspectRatios ?? STUDIO_RATIOS).includes(r));
  const shape = ratios.includes(ratio) ? ratio : (ratios[0] ?? "1:1");
  const most = Math.min(MAX_VARIANTS, chosen?.maxVariants ?? MAX_VARIANTS);
  const options = Math.min(count, most);
  const drawing = chosen ? (pictures.credits[chosen.id]?.[shape]?.[options - 1] ?? null) : null;
  const price: Record<CreateFormat, number | null> = { picture: drawing === null ? null : drawing + (ESTIMATED_CREDITS["studio.brief"] ?? 1), slides: ESTIMATED_CREDITS["carousel.outline"] ?? 1 };

  function run(name: string, action: () => Promise<{ ok: true; data: { draftId: string } } | { ok: false; error: { message: string } }>) {
    setBusy(name);
    startTransition(async () => {
      const res = await action();
      if (!res.ok) notify(res.error.message, "error");
      else if (res.data.draftId === draft.id) router.refresh();
      else router.push(`/create?draft=${res.data.draftId}`);
    });
  }
  const again = (name: string, text: string) => run(name, () => newIdeasAction({ draftId: draft.id, note: text.slice(0, CREATE_LIMITS.noteChars) }));
  const reply = (text: string) => draft.question && again("answer", answerNote(draft.question, text));

  const ideas = draft.ideas.map((idea, i) => ({ idea, i })).filter(({ i }) => !rest || i !== draft.picked);
  const hasPictures = ideas.some(({ idea }) => idea.format === "picture");
  const cuts = draft.platforms.slice(1).map((p) => `${PLATFORM_LIMITS[p].label} ${versionShape(p, shape, false)}`);

  return (
    <div className="space-y-4">
      {draft.question && !rest && (
        <Card className="space-y-3 p-4">
          <p className="flex items-start gap-2 text-sm text-foreground">
            <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> <span>{draft.question.text}</span>
          </p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (answer.trim()) reply(answer);
            }}
          >
            {draft.question.answers.map((a) => (
              <Button key={a} type="button" variant="ghost" disabled={isPending} onClick={() => reply(a)} className="min-h-[36px] !px-3.5 !py-1.5 text-xs">
                {a}
              </Button>
            ))}
            <input aria-label="Your answer" value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={200} placeholder={draft.question.answers.length ? "Or type your answer" : "Type your answer"} className="input min-w-[180px] flex-1 text-xs" />
            <Button type="submit" variant="ghost" loading={isPending && busy === "answer"} disabled={isPending || !answer.trim()} className="min-h-[36px] !px-3.5 !py-1.5 text-xs">
              Answer
            </Button>
          </form>
          <p className="text-xs text-muted-foreground">Answering makes the ideas fit better (about {creditsText(ideasCredits())}). You can also just pick one.</p>
        </Card>
      )}

      <div className={clsx("grid gap-4", rest ? "md:grid-cols-2" : "lg:grid-cols-3")}>
        {ideas.map(({ idea, i }) => {
          const Icon = idea.format === "slides" ? Layers : ImageIcon;
          const may = formats.includes(idea.format);
          const credits = price[idea.format];
          return (
            <Card key={i} className="flex flex-col gap-2.5 p-4" data-idea={i}>
              <Badge tone={idea.format === "slides" ? "blue" : "green"} className="self-start">
                <Icon className="mr-1 h-3 w-3" /> {CREATE_FORMAT_LABEL[idea.format]}
                {idea.slides ? ` · ${idea.slides}` : ""}
              </Badge>
              <h3 className="text-[15px] font-semibold leading-snug text-foreground">{idea.title}</h3>
              <p className="text-xs leading-relaxed text-muted-foreground">{idea.what}</p>
              {idea.opening && <p className="border-l-2 border-primary/50 pl-2.5 text-xs italic text-foreground">{idea.opening}</p>}
              {idea.look && (
                <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  <Palette className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {idea.look}
                </p>
              )}
              <div className="mt-auto space-y-1.5 pt-1">
                <Button
                  onClick={() => run(`make-${i}`, () => makeIdeaAction({ draftId: draft.id, idea: i, ...(idea.format === "picture" && { model: chosen?.id, aspectRatio: shape, variantCount: options }) }))}
                  loading={isPending && busy === `make-${i}`}
                  disabled={isPending || !may || credits === null}
                  className="min-h-[40px] w-full justify-center"
                >
                  Make this one
                </Button>
                <p className="text-center text-[11px] text-muted-foreground">
                  {!may ? CREATE_NEEDS[idea.format] : credits === null ? "No picture model is available right now." : `About ${creditsText(credits)}${idea.format === "slides" ? ", drawing the slides is free" : ""}`}
                </p>
              </div>
            </Card>
          );
        })}
      </div>

      {!rest && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            again("again", note.trim());
          }}
        >
          <input aria-label="What to change" value={note} onChange={(e) => setNote(e.target.value)} maxLength={CREATE_LIMITS.noteChars} placeholder="Not quite? Say what to change, e.g. funnier, or more about the coffee" className="input min-w-[220px] flex-1 text-sm" />
          <Button type="submit" variant="ghost" loading={isPending && busy === "again"} disabled={isPending} className="min-h-[40px]">
            <RefreshCw className="mr-1.5 h-4 w-4" /> New ideas
          </Button>
          <span className="text-xs text-muted-foreground">About {creditsText(ideasCredits())}</span>
        </form>
      )}

      {hasPictures && models.length > 0 && (
        <div>
          <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
            More settings <ChevronDown className={clsx("h-3.5 w-3.5 transition-transform", more && "rotate-180")} />
          </button>
          {more && (
            <Card className="mt-2 space-y-4 p-4">
              <Setting label="Pictures to choose from">
                {Array.from({ length: most }, (_, n) => n + 1).map((n) => (
                  <Chip key={n} active={options === n} onClick={() => setCount(n)}>
                    {n}
                  </Chip>
                ))}
              </Setting>
              <Setting label="Shape" hint={cuts.length > 0 ? `Cut to fit the others at no extra cost: ${cuts.join(", ")}.` : undefined}>
                {ratios.map((r) => (
                  <Chip key={r} active={shape === r} onClick={() => setRatio(r)}>
                    {r}
                  </Chip>
                ))}
              </Setting>
              <Setting label="Picture model">
                {models.map((m) => (
                  <Chip key={m.id} active={chosen?.id === m.id} onClick={() => setModel(m.id)}>
                    {m.label} · {creditsText(pictures.credits[m.id]?.[shape]?.[0] ?? pictures.credits[m.id]?.["1:1"]?.[0] ?? 0)}
                  </Chip>
                ))}
              </Setting>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

function Setting({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-2 text-xs font-semibold text-foreground">{label}</div>
      <div className="flex flex-wrap gap-2">{children}</div>
      {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
