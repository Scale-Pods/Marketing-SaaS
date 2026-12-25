# ADR 0004 — A blog that can go to any website

- **Status:** Accepted
- **Date:** 2026-12-25
- **Decider(s):** Hrishikesh (owner)
- **Related:** 00-decisions-and-inputs question 2, 01-product-scope, P13 After launch

## Context
The build plan left the Blog out of the first version, because the internal tool's blog publishes only to scalepods.co. The owner decided on 2026-12-25 to build it now, for customers' own websites, whatever those are made with.

## Options considered
| Option | Pros | Cons |
|---|---|---|
| Copy the internal module | Known to work | One website, one design, its own text format |
| Store HTML | Simple to send out | Unsafe to show, hard to restyle, each website needs different HTML |
| Store plain blocks and make HTML from them | One post for every website; safe; the design can change later | A converter to maintain |

## Decision
- A post is stored as plain blocks (`packages/shared/src/blog.ts`). `blog-render.ts` turns them into a page. The preview and every way out use that same code, so what is approved is what goes out.
- The design comes from the brand kit and one of four templates, light or dark.
- Every post needs an approval, on every plan. The approvers and the two-person rule are the same as for social posts. An approval counts for one version: any change makes the post a draft again.
- Order of work: (1) editor, templates, preview, approval; (2) AI first draft from a short form; (3) download for any website, with starter files for PHP, Python, Node and React; (4) WordPress, then Webflow; (5) live connection for custom websites, then Shopify.

## Consequences
- New table `blog_posts`, new feature key `blog` in Team & access, new upload kind `blog-image`.
- Pictures are private. Downloads, WordPress and Webflow get copies. A website that reads its posts gets a lasting address on this app (`/media/blog/…`) that redirects to a short-lived link, and only while a post shown there uses the picture. No separate media domain is needed for the blog.
- On WordPress and Webflow the website's own theme decides part of the look.
- Preview and downloaded pages load the brand's fonts from Google Fonts.
- Downloads (step 3): only an approved post can be downloaded. The kits are plain files in `packages/shared/src/blog-kits.ts` and run on the customer's own server, so they accept only plain post names as addresses. After changing one, write all kits to a folder with `pnpm exec tsx tests/blog-export.test.ts <folder>` (from `packages/shared`) and run them on a real PHP, Flask, Django, Express and Next.js site.
- WordPress (step 4): connected with an "application password" the customer makes for us and pastes in; it is kept in Vault. We do not ask WordPress to send it back by itself, because it would travel in a web address. Posts are sent as ordinary WordPress blocks (`packages/shared/src/blog-blocks-wp.ts`), so they take the look of the website and can be edited there. The block markup must match WordPress's own to the letter: after changing it, open a post in a real WordPress editor.
- Everything that talks to an address typed by a customer goes through `packages/shared/src/net-guard.ts`. It refuses private addresses at the moment of connecting.
- The database decides what may leave (`claim_blog_publication`): an approved post, in the approved version, to a website of the same brand, one job at a time.
- WordPress itself has no place for the search title and description (SEO plugins add their own), so those are not sent.
- Webflow (step 4): connected with a site token the customer makes and pastes in. The customer chooses the collection and which field gets which part of a post (`packages/shared/src/webflow-fields.ts` proposes it from the names); this is stored in `blog_sites.settings`. A token that opens several sites is refused.
- Every kind of website fills in the same shape (`SiteWriter` in `packages/shared/src/website.ts`), so the order of sending, retries and the approval rules exist once. The next kind (Shopify, a custom website) needs only that.
- An unfinished Webflow draft carries our mark as its web address, which Webflow can look up exactly. Webflow's rich text knows no boxes, dividing lines or opening lists: those become headings with text.
- `packages/shared/tests/fake-webflow.ts` keeps to Webflow's published rules for free tests. Its requests were compared with the official specification (github.com/webflow/openapi-spec).
- Custom websites (step 5): nothing is sent to them. The website's own files (the download kits) ask `/api/blog/live` with a read-only key; only the key's fingerprint is stored. Publishing keeps an approved copy (`blog_publications.live`), so later edits change nothing there until approved and published again. The files keep the last copy when the app cannot be reached. A website with no server of its own cannot use this, because the key would have to be in the browser.
- Deleting a post, taking it off or disconnecting removes it from such a website; WordPress and Webflow keep their copies.
