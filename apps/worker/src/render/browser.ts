import puppeteer, { type Browser, type Page } from "puppeteer-core";
import type { Logger } from "../runner";

/**
 * ONE persistent headless browser for the whole worker (the old design launched Chrome per frame and ran the
 * container out of processes). It is restarted after RECYCLE_AFTER pages, or if it disconnects, so memory and
 * helper processes cannot pile up. In the container, tini (PID 1) reaps any helper Chrome orphans.
 *
 * Pages are locked down: JavaScript only runs our own slide script, and EVERY network request is refused except
 * inline data: URLs, so slide content can never reach the internet or the private network.
 */
const RECYCLE_AFTER = 200;

export function chromePath(env: NodeJS.ProcessEnv): string {
  if (env.CHROME_BIN) return env.CHROME_BIN;
  if (process.platform === "win32") return "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
  if (process.platform === "darwin") return "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return "/usr/bin/chromium";
}

export class BrowserPool {
  private browser: Promise<Browser> | null = null;
  private pages = 0;
  /** Browsers we are closing on purpose (recycle or shutdown): their disconnect is expected. */
  private readonly retiring = new WeakSet<Browser>();

  constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly log: Logger,
  ) {}

  private launch(): Promise<Browser> {
    const args = ["--disable-gpu", "--mute-audio", "--disable-dev-shm-usage", "--font-render-hinting=none", "--hide-scrollbars", "--disable-extensions"];
    // Containers run as a user without the kernel features Chrome's sandbox needs; only then is it switched off.
    if (this.env.CHROME_NO_SANDBOX === "1") args.push("--no-sandbox");
    const p = puppeteer.launch({ executablePath: chromePath(this.env), headless: true, args }).then((b) => {
      b.on("disconnected", () => {
        if (this.browser === p) this.browser = null;
        if (!this.retiring.has(b)) this.log.warn("render browser disconnected; a new one starts on the next render");
      });
      return b;
    });
    p.catch(() => {
      if (this.browser === p) this.browser = null;
    });
    return p;
  }

  /** A fresh, locked-down page. Always close it with release(). */
  async page(width: number, height: number): Promise<Page> {
    if (this.pages >= RECYCLE_AFTER && this.browser) {
      const old = this.browser;
      this.browser = null;
      this.pages = 0;
      old
        .then((b) => {
          this.retiring.add(b);
          return b.close();
        })
        .catch(() => {});
    }
    this.browser ??= this.launch();
    let b: Browser;
    try {
      b = await this.browser;
    } catch (e) {
      this.browser = null;
      throw new Error(`The renderer could not start the browser: ${e instanceof Error ? e.message : String(e)}`);
    }
    const page = await b.newPage();
    this.pages++;
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on("request", (req) => {
      const url = req.url();
      if (url.startsWith("data:") || url === "about:blank") void req.continue();
      else void req.abort("blockedbyclient");
    });
    return page;
  }

  async release(page: Page): Promise<void> {
    await page.close().catch(() => {});
  }

  /** Process id of the current browser, or null (for the soak test). */
  async pid(): Promise<number | null> {
    if (!this.browser) return null;
    try {
      return (await this.browser).process()?.pid ?? null;
    } catch {
      return null;
    }
  }

  /** Number of pages opened by the current browser (for the soak test). */
  get openedPages(): number {
    return this.pages;
  }

  async close(): Promise<void> {
    const b = this.browser;
    this.browser = null;
    if (b)
      await b
        .then((x) => {
          this.retiring.add(x);
          return x.close();
        })
        .catch(() => {});
  }
}
