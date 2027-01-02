"use client";

import { moneyNote } from "@growth-os/shared";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Coins } from "lucide-react";

/** Sent by a screen that saw credits being spent while it stayed open. */
export const CREDITS_CHANGED = "credits-changed";

/** Shows the workspace's credit balance, read from /api/credits (the server decides what the number is). */
export function CreditsPill() {
  // the top bar stays while screens change, so the balance is read again on each one
  const pathname = usePathname();
  const [balance, setBalance] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const read = () =>
      fetch("/api/credits")
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { data?: { balance?: number } } | null) => {
          if (!cancelled && typeof j?.data?.balance === "number") setBalance(j.data.balance);
        })
        .catch(() => {
          // The pill is informational. If it cannot load it stays blank rather than showing a wrong number.
        });
    void read();
    window.addEventListener(CREDITS_CHANGED, read);
    return () => {
      cancelled = true;
      window.removeEventListener(CREDITS_CHANGED, read);
    };
  }, [pathname]);

  return (
    <Link
      href="/settings/billing"
      className="panel hidden sm:inline-flex min-h-[40px] items-center gap-2 px-3.5 py-1.5 !rounded-full text-primary text-xs font-semibold transition-colors hover:bg-fill-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      title="View credits and billing"
      aria-label="View credits and billing"
    >
      <div className="w-4 h-4 rounded-full bg-primary/20 flex items-center justify-center">
        <Coins className="w-2.5 h-2.5" />
      </div>
      <span className="whitespace-nowrap font-mono tracking-tight">
        {balance === null ? "— Credits" : `${balance.toLocaleString()} Credits${moneyNote(balance)}`}
      </span>
    </Link>
  );
}
