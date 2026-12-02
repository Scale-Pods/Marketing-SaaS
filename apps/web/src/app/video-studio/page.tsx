import { getAppContext } from "@/lib/app-context";
import { AppShell } from "@/components/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { VideoStudioView } from "@/components/video/VideoStudioView";

export const dynamic = "force-dynamic";

export default async function VideoStudioPage() {
  const ctx = await getAppContext();

  return (
    <AppShell
      currentOrg={ctx.org}
      organizations={ctx.organizations}
      currentBrand={ctx.brand}
      brands={ctx.brands}
      profile={ctx.profile}
      userEmail={ctx.user.email}
      userRole={ctx.role}
      features={ctx.features}
    >
      <PageHeader
        title="Video"
        serifWord="studio"
        subtitle="Script storyboards, configure voiceover and music, and render motion graphics or AI video clips."
      />
      <VideoStudioView
        brands={ctx.brands}
        defaultBrandId={ctx.brand?.id ?? ctx.brands[0]?.id ?? null}
      />
    </AppShell>
  );
}
