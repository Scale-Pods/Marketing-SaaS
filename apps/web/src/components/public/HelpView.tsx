"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { BookOpen, HelpCircle, MessageSquarePlus } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { ToastProvider, useToast } from "@/components/ui/Toast";
import { sendFeedback } from "./pending-actions";

const GETTING_STARTED_STEPS = [
  {
    title: "1. Onboarding & workspace",
    body: "Create your workspace, invite teammates in Settings → Team & access, and set up your first brand.",
    href: "/settings/team",
  },
  {
    title: "2. Brand kit",
    body: "Add your brand name, handle, logo, colours, and tone of voice so every AI Studio post and Carousel stays on-brand.",
    href: "/clients",
  },
  {
    title: "3. Connecting channels",
    body: "Connect Instagram, LinkedIn, Facebook, X, or YouTube under Settings → Channels so you can schedule and publish directly.",
    href: "/settings/channels",
  },
  {
    title: "4. Your first post",
    body: "Start in AI Studio or Carousel Studio, review the brief before spending image credits, save to Content, and schedule on the Calendar.",
    href: "/studio",
  },
  {
    title: "5. Credits & budgets",
    body: "Every paid AI action shows an estimate before you click. Check your live balance and ledger any time in Settings → Billing.",
    href: "/settings/billing",
  },
];

const FAQS = [
  {
    q: "Do I see the credit cost before spending credits?",
    a: "Yes. Every paid action—Intelligence reports, Trend scans, Strategy generation, AI Studio briefs & images, and Trend Watch monthly budgets—shows its credit estimate before you confirm.",
  },
  {
    q: "What happens if a job fails?",
    a: "Failed jobs record a readable error message and never charge for unfinished work. Reserved credits are released automatically.",
  },
  {
    q: "Is rendering in Carousel Studio free?",
    a: "Yes. Writing the slide outline uses about 1 credit of AI, while rendering PNGs, PDFs, and slide MP4s is free.",
  },
  {
    q: "How do Trend Watch monthly budgets work?",
    a: "Each watch stops automatically when it reaches its monthly credit budget, and checks that find nothing new cost 0 credits.",
  },
];

function HelpContent() {
  const { notify } = useToast();
  const [isPending, startTransition] = useTransition();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");

  function handleSubmitFeedback(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim()) {
      notify("Enter your feedback message.", "error");
      return;
    }
    startTransition(async () => {
      const res = await sendFeedback({
        email: email.trim() || undefined,
        message: message.trim(),
      });
      if (!res.ok) notify(res.error.message, "error");
      else {
        setFeedbackOpen(false);
        setMessage("");
        notify("Feedback sent — thank you!", "success");
      }
    });
  }

  return (
    <div className="mx-auto max-w-4xl space-y-10 px-4 py-12 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
            Help &amp; <span className="accent-serif text-primary">getting started</span>
          </h1>
          <p className="text-sm text-muted-foreground">
            Everything you need to launch your first campaign in 15 minutes.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => setFeedbackOpen(true)}
          className="min-h-[40px]"
        >
          <MessageSquarePlus className="mr-1.5 h-4 w-4" />
          Send feedback
        </Button>
      </div>

      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-bold text-foreground">
            Getting started in 15 minutes
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {GETTING_STARTED_STEPS.map((step) => (
            <Link key={step.title} href={step.href} className="block">
              <Card className="h-full space-y-1.5 p-5 transition-colors hover:border-primary/40">
                <h3 className="text-sm font-bold text-foreground">
                  {step.title}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {step.body}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <HelpCircle className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-bold text-foreground">
            Frequently asked questions
          </h2>
        </div>

        <div className="space-y-2.5">
          {FAQS.map((item) => (
            <details
              key={item.q}
              className="group rounded-xl border border-glass-border bg-panel/60 p-4 text-xs"
            >
              <summary className="cursor-pointer font-semibold text-foreground">
                {item.q}
              </summary>
              <p className="mt-2 leading-relaxed text-muted-foreground">
                {item.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      <Modal
        open={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
        title="Send feedback"
        size="md"
      >
        <form onSubmit={handleSubmitFeedback} className="space-y-4 text-xs">
          <div className="space-y-1.5">
            <label htmlFor="feedback-email" className="font-semibold text-foreground">
              Your email (optional)
            </label>
            <input
              id="feedback-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="min-h-[40px] w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="feedback-msg" className="font-semibold text-foreground">
              Message <span className="text-destructive">*</span>
            </label>
            <textarea
              id="feedback-msg"
              rows={4}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Tell us what is working well or what we should improve…"
              className="w-full rounded-xl border border-glass-border bg-background/60 px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setFeedbackOpen(false)}
              disabled={isPending}
              className="min-h-[40px]"
            >
              Cancel
            </Button>
            <Button type="submit" loading={isPending} className="min-h-[40px]">
              Submit feedback
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function HelpView() {
  return (
    <ToastProvider>
      <HelpContent />
    </ToastProvider>
  );
}
