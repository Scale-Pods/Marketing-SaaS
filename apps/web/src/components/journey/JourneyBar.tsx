import { journeySteps, nextStep, type JourneyStepId } from "@growth-os/shared";
import { getAppContext } from "@/lib/app-context";
import { loadJourney } from "@/lib/journey";
import { JourneyNext } from "./JourneyNext";
import { JourneyStrip } from "./JourneyStrip";

/**
 * The top of every journey screen: where you are, and the one thing to do next. It arrives with the page. Pages start
 * `loadJourney()` together with their own reads, so it costs little time.
 */
export async function JourneyBar({ step }: { /** The step this screen belongs to. */ step: JourneyStepId }) {
  const [{ role, features }, facts] = await Promise.all([getAppContext(), loadJourney()]);
  const steps = journeySteps(facts, role, features);
  if (steps.length < 2) return null;
  const next = facts ? nextStep(facts, role, features) : null;
  return (
    <section aria-label="Where you are" className="panel !p-3 sm:!px-4">
      <JourneyStrip steps={steps} current={step} next={next?.step} />
      {facts && <JourneyNext next={next} />}
    </section>
  );
}
