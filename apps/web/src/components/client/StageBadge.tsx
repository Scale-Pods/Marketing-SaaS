import { CLIENT_STAGES, type ClientStage } from "@growth-os/shared";
import { Badge, type BadgeTone } from "@/components/ui/Badge";

const TONE: Record<ClientStage, BadgeTone> = { review: "blue", changes: "orange", production: "grey", approved: "green", delivered: "green", on_hold: "grey" };

export function StageBadge({ stage }: { stage: ClientStage }) {
  return <Badge tone={TONE[stage]}>{CLIENT_STAGES[stage]}</Badge>;
}
