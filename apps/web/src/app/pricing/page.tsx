import { LandingNav } from "@/components/landing/LandingNav";
import { LandingFooter } from "@/components/landing/LandingFooter";
import { PublicPricingView } from "@/components/public/PublicPricingView";

export default function PricingPage() {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <LandingNav />
      <main className="flex-1">
        <PublicPricingView />
      </main>
      <LandingFooter />
    </div>
  );
}
