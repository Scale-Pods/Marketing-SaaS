import { fitWords, type BrandContext, type PlatformVersion, type StudioPlatformId } from "@growth-os/shared";
import type { VersionWords } from "@growth-os/ai";
import { removeUnapprovedStatistics } from "./research/clean";

/** The other platforms a post is made for. */
export const alsoFor = (versions: readonly PlatformVersion[]): StudioPlatformId[] => versions.map((v) => v.platform);

/** The words the AI wrote for each other platform: approved facts only, and short enough for that platform. */
export function writtenVersions(asked: readonly PlatformVersion[], written: VersionWords, ctx: BrandContext): PlatformVersion[] {
  return asked.map((v) => {
    const w = written[v.platform];
    if (!w) return v;
    const words = { ...w };
    for (const k of ["hook", "body", "cta"] as const) if (words[k]) words[k] = removeUnapprovedStatistics(words[k], ctx);
    return { ...v, ...fitWords(words, v.platform) };
  });
}
