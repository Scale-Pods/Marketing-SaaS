import { requireFeature } from "@/lib/server-only/require-feature";

export default async function Layout({ children }: { children: React.ReactNode }) {
  await requireFeature("studio", "AI Studio");
  return children;
}
