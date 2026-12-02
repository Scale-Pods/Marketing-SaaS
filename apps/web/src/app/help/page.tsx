import { LandingNav } from "@/components/landing/LandingNav";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { HelpView } from "@/components/public/HelpView";

export default function HelpPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <LandingNav />
      <main className="flex-1">
        <HelpView />
      </main>
      <LandingFooter />
    </div>
  );
}
