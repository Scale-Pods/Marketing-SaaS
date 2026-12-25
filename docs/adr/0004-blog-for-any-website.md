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
- Pictures are private. Downloads and WordPress get copies; the live connection needs the permanent media domain.
- On WordPress and Webflow the website's own theme decides part of the look.
- Preview and downloaded pages load the brand's fonts from Google Fonts.
- Downloads (step 3): only an approved post can be downloaded. The kits are plain files in `packages/shared/src/blog-kits.ts` and run on the customer's own server, so they accept only plain post names as addresses. After changing one, write all kits to a folder with `pnpm exec tsx tests/blog-export.test.ts <folder>` (from `packages/shared`) and run them on a real PHP, Flask, Django, Express and Next.js site.
