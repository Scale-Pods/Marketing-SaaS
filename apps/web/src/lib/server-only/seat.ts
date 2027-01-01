import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@growth-os/db";

/**
 * A call from a connected AI app has no cookies. While it runs, this says whose it is: the person's own database sign-in, the one
 * workspace the app was connected to, and the brand asked for. Everything that usually reads cookies looks here first, so the
 * same code and the same checks serve both.
 */
export interface Seat {
  supabase: SupabaseClient<Database>;
  orgId: string;
  brandId: string | null;
  /** The person had passed two-factor when they connected the app. */
  twoFactor: boolean;
}
const seats = new AsyncLocalStorage<Seat>();

export const currentSeat = (): Seat | undefined => seats.getStore();
export const inSeat = <T>(seat: Seat, run: () => Promise<T>): Promise<T> => seats.run(seat, run);
