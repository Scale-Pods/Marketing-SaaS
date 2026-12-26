import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const appDir = join(fileURLToPath(new URL(".", import.meta.url)), "../../../apps/web/src/app");

/** Signed-in screens are in the "(app)" folder, which is not part of their address. */
export const hasScreen = (href: string): boolean => ["(app)", "."].some((group) => existsSync(join(appDir, group, href, "page.tsx")));
