/**
 * What credits are worth, shown beside them while the product is being tested. Set SHOW_MONEY to false to show credits
 * alone again: every screen goes through these two functions.
 */
import { CREDIT_DEFAULTS } from "./constants";

export const SHOW_MONEY: boolean = true;
export const USD_TO_INR = 94.6;

/** "$0.05 · ₹4.73" */
export function moneyOf(credits: number): string {
  const usd = credits / CREDIT_DEFAULTS.CREDITS_PER_USD;
  const inr = usd * USD_TO_INR;
  const rupees = Math.abs(inr) < 100 ? inr.toFixed(2) : Math.round(inr).toLocaleString("en-IN");
  return `$${usd.toFixed(2)} · ₹${rupees}`;
}

/** " ($0.05 · ₹4.73)" to put after a number of credits, or nothing. */
export const moneyNote = (credits: number): string => (SHOW_MONEY ? ` (${moneyOf(credits)})` : "");

export const creditsText = (n: number): string => `${n.toLocaleString("en-US")} credit${n === 1 ? "" : "s"}${moneyNote(n)}`;

/** A price in one currency, said in the other as well: "about $5.27" for ₹499. Amounts are in paise or cents. */
export function otherMoney(minor: number, currency: string): string {
  if (!SHOW_MONEY || !(minor > 0)) return "";
  const amount = minor / 100;
  return currency.toUpperCase() === "INR" ? `about $${(amount / USD_TO_INR).toFixed(2)}` : `about ₹${Math.round(amount * USD_TO_INR).toLocaleString("en-IN")}`;
}
