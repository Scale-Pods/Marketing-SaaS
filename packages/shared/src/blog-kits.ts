import type { BlogKit } from "./blog-kit-list";

export type { BlogKit };

/**
 * The files that go around a post in each download. They run on the customer's own website, so they are short, use as
 * little as possible, and treat the web address as untrusted: only a plain post name is ever turned into a file path.
 * String.raw keeps them exactly as written; do not use backticks or a dollar sign followed by "{" inside them.
 */

const LIST_CSS = String.raw`.blog-list{max-width:1080px;margin:0 auto;padding:56px 24px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#111827}
.blog-list h1{font-size:40px;margin:0 0 28px}
.blog-list ul{list-style:none;margin:0;padding:0;display:grid;gap:24px;grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.blog-list a{display:block;height:100%;color:inherit;text-decoration:none;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden}
.blog-list img{display:block;width:100%;height:180px;object-fit:cover}
.blog-list div{padding:18px 20px}
.blog-list h2{font-size:20px;line-height:1.3;margin:0 0 8px}
.blog-list p{margin:0 0 10px;color:#4b5563;line-height:1.55}
.blog-list small{color:#6b7280}`;

// ---------------------------------------------------------------------------
// PHP
// ---------------------------------------------------------------------------
const PHP = String.raw`<?php
/**
 * A small blog. Put this "blog" folder on your website and open /blog/.
 * Every folder inside "posts" is one post. Needs PHP 7.2 or newer. No database.
 */

// ---- Settings -------------------------------------------------------------
$siteUrl    = '';      // Your website, such as https://www.example.com (used by Google and social networks)
$blogTitle  = 'Blog';
$prettyUrls = false;   // true: /blog/my-post instead of /blog/?post=my-post (Apache with the .htaccess file here)
$headerFile = '';      // Optional: a file to show above every page, such as __DIR__ . '/../header.php'
$footerFile = '';      // Optional: a file to show below every page

// ---- Nothing to change below this line --------------------------------------
$postsDir = __DIR__ . '/posts';
$base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');

function blog_e($text) {
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

/** One post by its name, or null. Only small letters, numbers and dashes are accepted, so no other file can be read. */
function blog_post($postsDir, $base, $slug) {
    if (!is_string($slug) || !preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/D', $slug)) return null;
    $file = $postsDir . '/' . $slug . '/post.json';
    if (!is_file($file)) return null;
    $post = json_decode(file_get_contents($file), true);
    if (!is_array($post) || !isset($post['html'])) return null;
    $folder = $base . '/posts/' . $slug . '/';
    $post['slug'] = $slug;
    $post['html'] = str_replace('src="images/', 'src="' . $folder . 'images/', $post['html']);
    $post['cover'] = empty($post['cover']) ? null : $folder . $post['cover'];
    return $post;
}

function blog_link($base, $slug, $pretty) {
    return $pretty ? $base . '/' . $slug : $base . '/?post=' . $slug;
}

$wanted = isset($_GET['post']) ? $_GET['post'] : null;
$post = $wanted === null ? null : blog_post($postsDir, $base, $wanted);
$posts = array();
if ($wanted === null) {
    foreach (scandir($postsDir) as $name) {
        $one = blog_post($postsDir, $base, $name);
        if ($one) $posts[] = $one;
    }
    usort($posts, function ($a, $b) { return strcmp($b['date'] . $b['slug'], $a['date'] . $a['slug']); });
} elseif (!$post) {
    http_response_code(404);
}
$title = $post ? $post['searchTitle'] : ($wanted === null ? $blogTitle : 'Page not found');
?><!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= blog_e($title) ?></title>
<?php if ($post): ?>
<meta name="description" content="<?= blog_e($post['searchDescription']) ?>">
<meta property="og:type" content="article">
<meta property="og:title" content="<?= blog_e($title) ?>">
<meta property="og:description" content="<?= blog_e($post['searchDescription']) ?>">
<?php if ($siteUrl !== ''): ?>
<link rel="canonical" href="<?= blog_e($siteUrl . blog_link($base, $post['slug'], $prettyUrls)) ?>">
<?php if ($post['cover']): ?><meta property="og:image" content="<?= blog_e($siteUrl . $post['cover']) ?>">
<?php endif; endif; ?>
<?php foreach ($post['fonts'] as $font): ?><link rel="stylesheet" href="<?= blog_e($font) ?>">
<?php endforeach; ?>
<style>body{margin:0}
<?= $post['css'] ?></style>
<?php foreach ($post['structuredData'] as $data): ?><script type="application/ld+json"><?= $data ?></script>
<?php endforeach; ?>
<?php else: ?>
<style>body{margin:0}
@@LIST_CSS@@</style>
<?php endif; ?>
</head>
<body>
<?php if ($headerFile !== '') include $headerFile; ?>
<?php if ($post): ?>
<?= $post['html'] ?>
<?php elseif ($wanted !== null): ?>
<main class="blog-list"><h1>Page not found</h1><p><a href="<?= blog_e($base) ?>/">All posts</a></p></main>
<?php else: ?>
<main class="blog-list">
<h1><?= blog_e($blogTitle) ?></h1>
<ul>
<?php foreach ($posts as $one): ?>
<li><a href="<?= blog_e(blog_link($base, $one['slug'], $prettyUrls)) ?>">
<?php if ($one['cover']): ?><img src="<?= blog_e($one['cover']) ?>" alt="<?= blog_e($one['coverAlt']) ?>" loading="lazy"><?php endif; ?>
<div><h2><?= blog_e($one['title']) ?></h2><p><?= blog_e($one['summary']) ?></p><small><?= blog_e($one['date']) ?></small></div>
</a></li>
<?php endforeach; ?>
</ul>
</main>
<?php endif; ?>
<?php if ($footerFile !== '') include $footerFile; ?>
</body>
</html>
`.replace("@@LIST_CSS@@", LIST_CSS);

const HTACCESS = String.raw`# Only used when $prettyUrls is true in index.php
<IfModule mod_rewrite.c>
RewriteEngine On
RewriteCond %{REQUEST_FILENAME} !-f
RewriteCond %{REQUEST_FILENAME} !-d
RewriteRule ^([a-z0-9-]+)/?$ index.php?post=$1 [L]
</IfModule>
`;

// ---------------------------------------------------------------------------
// Python
// ---------------------------------------------------------------------------
const PY_POSTS = String.raw`"""Reads the posts in the "posts" folder and draws them. Python 3.8 or newer, nothing to install.

Use flask_blog.py or django_blog.py next to this file, or call get_post() and all_posts() from your own code.
"""
import json
import re
from html import escape
from pathlib import Path

SITE_URL = ""  # Your website, such as https://www.example.com (used by Google and social networks)
BLOG_TITLE = "Blog"

POSTS_DIR = Path(__file__).resolve().parent / "posts"
_SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_PICTURE = re.compile(r"[a-z0-9-]+\.(png|jpg|webp)")

LIST_CSS = """@@LIST_CSS@@"""


def get_post(slug, base):
    """One post, or None. Only a plain post name is accepted, so no other file can be read. base is such as /blog"""
    if not _SLUG.fullmatch(slug):
        return None
    file = POSTS_DIR / slug / "post.json"
    if not file.is_file():
        return None
    post = json.loads(file.read_text(encoding="utf-8"))
    folder = base + "/" + slug + "/"
    post["slug"] = slug
    post["url"] = base + "/" + slug
    post["html"] = post["html"].replace('src="images/', 'src="' + folder + "images/")
    post["cover"] = folder + post["cover"] if post.get("cover") else None
    return post


def all_posts(base):
    """Every post, newest first."""
    found = [get_post(d.name, base) for d in POSTS_DIR.iterdir() if d.is_dir()]
    return sorted((p for p in found if p), key=lambda p: (p["date"], p["slug"]), reverse=True)


def picture_path(slug, name):
    """The file of a picture, or None."""
    if not _SLUG.fullmatch(slug) or not _PICTURE.fullmatch(name):
        return None
    file = POSTS_DIR / slug / "images" / name
    return file if file.is_file() else None


def _page(title, head, body):
    return (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        "<title>" + escape(title) + "</title>\n" + head + "\n</head>\n<body>\n"
        + body + "\n</body>\n</html>\n"
    )


def post_page(post):
    """A complete page. To use your own layout instead, put post["css"] and post["html"] in your template unescaped."""
    description = escape(post["searchDescription"])
    head = [
        '<meta name="description" content="' + description + '">',
        '<meta property="og:type" content="article">',
        '<meta property="og:title" content="' + escape(post["searchTitle"]) + '">',
        '<meta property="og:description" content="' + description + '">',
    ]
    if SITE_URL:
        head.append('<link rel="canonical" href="' + escape(SITE_URL + post["url"]) + '">')
        if post["cover"]:
            head.append('<meta property="og:image" content="' + escape(SITE_URL + post["cover"]) + '">')
    head += ['<link rel="stylesheet" href="' + escape(font) + '">' for font in post["fonts"]]
    head.append("<style>body{margin:0}\n" + post["css"] + "</style>")
    head += ['<script type="application/ld+json">' + data + "</script>" for data in post["structuredData"]]
    return _page(post["searchTitle"], "\n".join(head), post["html"])


def list_page(base):
    items = []
    for p in all_posts(base):
        picture = '<img src="' + escape(p["cover"]) + '" alt="' + escape(p["coverAlt"]) + '" loading="lazy">' if p["cover"] else ""
        items.append(
            '<li><a href="' + escape(p["url"]) + '">' + picture + "<div><h2>" + escape(p["title"]) + "</h2><p>"
            + escape(p["summary"]) + "</p><small>" + escape(p["date"]) + "</small></div></a></li>"
        )
    body = '<main class="blog-list"><h1>' + escape(BLOG_TITLE) + "</h1><ul>" + "".join(items) + "</ul></main>"
    return _page(BLOG_TITLE, "<style>body{margin:0}\n" + LIST_CSS + "</style>", body)
`.replace("@@LIST_CSS@@", LIST_CSS);

const PY_FLASK = String.raw`"""The blog for Flask. In your app:

    from blog.flask_blog import blog
    app.register_blueprint(blog, url_prefix="/blog")
"""
from flask import Blueprint, abort, send_file, url_for

from .blog_posts import get_post, list_page, picture_path, post_page

blog = Blueprint("growth_blog", __name__)


def _base():
    return url_for("growth_blog.index").rstrip("/")


@blog.route("/")
def index():
    return list_page(_base())


@blog.route("/<slug>")
def post(slug):
    found = get_post(slug, _base())
    if not found:
        abort(404)
    return post_page(found)


@blog.route("/<slug>/images/<name>")
def picture(slug, name):
    file = picture_path(slug, name)
    if not file:
        abort(404)
    return send_file(file, max_age=86400)
`;

const PY_DJANGO = String.raw`"""The blog for Django. In your urls.py:

    path("blog/", include("blog.django_blog")),
"""
from django.http import FileResponse, Http404, HttpResponse
from django.urls import path, reverse

from .blog_posts import get_post, list_page, picture_path, post_page

app_name = "growth_blog"


def _base():
    return reverse("growth_blog:index").rstrip("/")


def index(request):
    return HttpResponse(list_page(_base()))


def post(request, slug):
    found = get_post(slug, _base())
    if not found:
        raise Http404
    return HttpResponse(post_page(found))


def picture(request, slug, name):
    file = picture_path(slug, name)
    if not file:
        raise Http404
    return FileResponse(file.open("rb"))


urlpatterns = [
    path("", index, name="index"),
    path("<slug:slug>", post, name="post"),
    path("<slug:slug>/images/<str:name>", picture, name="picture"),
]
`;

// ---------------------------------------------------------------------------
// Node.js
// ---------------------------------------------------------------------------
const NODE_POSTS = String.raw`// Reads the posts in the "posts" folder and draws them. Node 14 or newer, nothing to install.
// Use express-blog.cjs next to this file, or call getPost() and allPosts() from your own code.
const fs = require("fs");
const path = require("path");

const SITE_URL = ""; // Your website, such as https://www.example.com (used by Google and social networks)
const BLOG_TITLE = "Blog";

const POSTS_DIR = path.join(__dirname, "posts");
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PICTURE = /^[a-z0-9-]+\.(png|jpg|webp)$/;
const LIST_CSS = "@@LIST_CSS@@";

const escape = (text) =>
  String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** One post, or null. Only a plain post name is accepted, so no other file can be read. base is such as "/blog". */
function getPost(slug, base) {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  const file = path.join(POSTS_DIR, slug, "post.json");
  if (!fs.existsSync(file)) return null;
  const post = JSON.parse(fs.readFileSync(file, "utf8"));
  const folder = base + "/" + slug + "/";
  return Object.assign(post, {
    slug: slug,
    url: base + "/" + slug,
    html: post.html.split('src="images/').join('src="' + folder + "images/"),
    cover: post.cover ? folder + post.cover : null,
  });
}

/** Every post, newest first. */
function allPosts(base) {
  return fs
    .readdirSync(POSTS_DIR)
    .map((name) => getPost(name, base))
    .filter(Boolean)
    .sort((a, b) => ((a.date + a.slug) < (b.date + b.slug) ? 1 : -1));
}

/** The file of a picture, or null. */
function picturePath(slug, name) {
  if (!SLUG.test(slug) || !PICTURE.test(name)) return null;
  const file = path.join(POSTS_DIR, slug, "images", name);
  return fs.existsSync(file) ? file : null;
}

function page(title, head, body) {
  return [
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    "<title>" + escape(title) + "</title>",
    head,
    "</head>\n<body>",
    body,
    "</body>\n</html>\n",
  ].join("\n");
}

/** A complete page. To use your own layout instead, put post.css and post.html in your template unescaped. */
function postPage(post) {
  const description = escape(post.searchDescription);
  const head = [
    '<meta name="description" content="' + description + '">',
    '<meta property="og:type" content="article">',
    '<meta property="og:title" content="' + escape(post.searchTitle) + '">',
    '<meta property="og:description" content="' + description + '">',
  ];
  if (SITE_URL) {
    head.push('<link rel="canonical" href="' + escape(SITE_URL + post.url) + '">');
    if (post.cover) head.push('<meta property="og:image" content="' + escape(SITE_URL + post.cover) + '">');
  }
  post.fonts.forEach((font) => head.push('<link rel="stylesheet" href="' + escape(font) + '">'));
  head.push("<style>body{margin:0}\n" + post.css + "</style>");
  post.structuredData.forEach((data) => head.push('<script type="application/ld+json">' + data + "</script>"));
  return page(post.searchTitle, head.join("\n"), post.html);
}

function listPage(base) {
  const items = allPosts(base).map((p) => {
    const picture = p.cover ? '<img src="' + escape(p.cover) + '" alt="' + escape(p.coverAlt) + '" loading="lazy">' : "";
    return (
      '<li><a href="' + escape(p.url) + '">' + picture + "<div><h2>" + escape(p.title) + "</h2><p>" +
      escape(p.summary) + "</p><small>" + escape(p.date) + "</small></div></a></li>"
    );
  });
  return page(
    BLOG_TITLE,
    "<style>body{margin:0}\n" + LIST_CSS + "</style>",
    '<main class="blog-list"><h1>' + escape(BLOG_TITLE) + "</h1><ul>" + items.join("") + "</ul></main>",
  );
}

module.exports = { getPost, allPosts, picturePath, postPage, listPage };
`.replace('"@@LIST_CSS@@"', JSON.stringify(LIST_CSS));

const NODE_EXPRESS = String.raw`// The blog for Express. In your app:
//
//   const blog = require("./blog/express-blog.cjs");      (or: import blog from "./blog/express-blog.cjs")
//   app.use("/blog", blog);
const express = require("express");
const { getPost, listPage, picturePath, postPage } = require("./blog-posts.cjs");

const router = express.Router();

router.get("/", (req, res) => res.send(listPage(req.baseUrl)));

router.get("/:slug", (req, res, next) => {
  const post = getPost(req.params.slug, req.baseUrl);
  return post ? res.send(postPage(post)) : next();
});

router.get("/:slug/images/:name", (req, res, next) => {
  const file = picturePath(req.params.slug, req.params.name);
  return file ? res.sendFile(file, { maxAge: "1d" }) : next();
});

module.exports = router;
`;

// ---------------------------------------------------------------------------
// React and Next.js
// ---------------------------------------------------------------------------
const NEXT_POSTS = String.raw`// Reads the posts in content/blog. Each folder there is one post; its pictures are in public/blog.
import { promises as fs } from "node:fs";
import path from "node:path";

export const SITE_URL = ""; // Your website, such as https://www.example.com (used by Google and social networks)
export const BLOG_TITLE = "Blog";

const DIR = path.join(process.cwd(), "content", "blog");
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** One post, or null. Only a plain post name is accepted, so no other file can be read. */
export async function getPost(slug) {
  if (!SLUG.test(slug)) return null;
  let text;
  try {
    text = await fs.readFile(path.join(DIR, slug, "post.json"), "utf8");
  } catch {
    return null;
  }
  const post = JSON.parse(text);
  const folder = "/blog/" + slug + "/";
  return {
    ...post,
    slug,
    url: "/blog/" + slug,
    html: post.html.split('src="images/').join('src="' + folder + "images/"),
    cover: post.cover ? folder + post.cover : null,
  };
}

/** Every post, newest first. */
export async function allPosts() {
  const posts = await Promise.all((await fs.readdir(DIR)).map(getPost));
  return posts.filter(Boolean).sort((a, b) => (a.date + a.slug < b.date + b.slug ? 1 : -1));
}
`;

const NEXT_LIST = String.raw`import Link from "next/link";
import { BLOG_TITLE, allPosts } from "./posts";

export const metadata = { title: BLOG_TITLE };

const css = "@@LIST_CSS@@";

export default async function BlogPage() {
  const posts = await allPosts();
  return (
    <main className="blog-list">
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <h1>{BLOG_TITLE}</h1>
      <ul>
        {posts.map((p) => (
          <li key={p.slug}>
            <Link href={p.url}>
              {p.cover && <img src={p.cover} alt={p.coverAlt} loading="lazy" />}
              <div>
                <h2>{p.title}</h2>
                <p>{p.summary}</p>
                <small>{p.date}</small>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
`.replace('"@@LIST_CSS@@"', JSON.stringify(LIST_CSS));

const NEXT_POST = String.raw`import { notFound } from "next/navigation";
import { SITE_URL, allPosts, getPost } from "../posts";

// Posts are made into pages when the website is built.
export const dynamicParams = false;

export async function generateStaticParams() {
  return (await allPosts()).map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = await getPost(slug);
  if (!post) return {};
  return {
    title: post.searchTitle,
    description: post.searchDescription,
    alternates: SITE_URL ? { canonical: SITE_URL + post.url } : undefined,
    openGraph: {
      type: "article",
      title: post.searchTitle,
      description: post.searchDescription,
      images: SITE_URL && post.cover ? [SITE_URL + post.cover] : undefined,
    },
  };
}

export default async function BlogPostPage({ params }) {
  const { slug } = await params;
  const post = await getPost(slug);
  if (!post) notFound();
  return (
    <>
      {post.fonts.map((href) => (
        <link key={href} rel="stylesheet" href={href} />
      ))}
      <style dangerouslySetInnerHTML={{ __html: post.css }} />
      <div dangerouslySetInnerHTML={{ __html: post.html }} />
      {post.structuredData.map((data, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: data }} />
      ))}
    </>
  );
}
`;

const REACT_COMPONENT = String.raw`// For React without Next.js (Vite and others).
//
//   import post from "./content/blog/{slug}/post.json";
//   <BlogPost post={post} imagesUrl="/blog/{slug}/images" />
//
// imagesUrl is where your website serves the pictures from public/blog.
export function BlogPost({ post, imagesUrl }) {
  const html = post.html.split('src="images/').join('src="' + imagesUrl + "/");
  return (
    <>
      {post.fonts.map((href) => (
        <link key={href} rel="stylesheet" href={href} />
      ))}
      <style dangerouslySetInnerHTML={{ __html: post.css }} />
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </>
  );
}
`;

export const KIT_FILES: Record<BlogKit, Record<string, string>> = {
  html: {},
  php: { "blog/index.php": PHP, "blog/.htaccess": HTACCESS },
  python: { "blog/__init__.py": "", "blog/blog_posts.py": PY_POSTS, "blog/flask_blog.py": PY_FLASK, "blog/django_blog.py": PY_DJANGO },
  node: { "blog/blog-posts.cjs": NODE_POSTS, "blog/express-blog.cjs": NODE_EXPRESS },
  react: { "app/blog/posts.js": NEXT_POSTS, "app/blog/page.jsx": NEXT_LIST, "app/blog/[slug]/page.jsx": NEXT_POST, "react/BlogPost.jsx": REACT_COMPONENT },
};

const MORE = String.raw`

ADDING THE NEXT POST
Download it with the same choice and copy only its folder, "{slug}", from "blog/posts".
Leave the other files alone, so your settings stay. To update a post, replace its folder.

THE POST AS PLAIN TEXT
"post.md" in the same folder is the post in Markdown, for other tools.

FONTS
The design loads your brand's fonts from Google Fonts. To avoid that, remove the addresses in "fonts" in post.json.
`;

export const KIT_GUIDE: Record<BlogKit, string> = {
  html: String.raw`YOUR POST FOR ANY WEBSITE

A) As its own page
   1. Upload the folder "blog/posts/{slug}" to your website, for example as "blog/{slug}".
   2. Open it: yourwebsite.com/blog/{slug}/
   Keep "index.html" and the "images" folder together.

B) Inside a page you already have (website builders and other systems)
   1. Open "article.html" in a text editor and copy everything.
   2. Paste it into an "HTML", "Embed" or "Custom code" block on your page.
   3. Upload the pictures from "images" to your website, and in the pasted text replace each
      src="images/..." with the address of the uploaded picture.
   Its design cannot change the rest of your page.

C) For a developer
   "post.json" holds the title, date, search texts, styles and the finished HTML.
   "post.md" is the same post in Markdown.

FONTS
The design loads your brand's fonts from Google Fonts. In "index.html", remove the lines with "fonts.googleapis.com"
to use the visitor's own fonts instead.
`,
  php: String.raw`YOUR BLOG FOR A PHP WEBSITE

1. Upload the "blog" folder to the main folder of your website.
2. Open yourwebsite.com/blog/ to see the list, and click the post.
3. Open "blog/index.php" in a text editor. At the top you can set your website's address, the title of the blog,
   and your own header and footer files.

It needs PHP 7.2 or newer and no database.` + MORE,
  python: String.raw`YOUR BLOG FOR A PYTHON WEBSITE

1. Copy the "blog" folder next to your app. (If you already have a package called "blog", give this one another name.)
2. Connect it:

   Flask
     from blog.flask_blog import blog
     app.register_blueprint(blog, url_prefix="/blog")

   Django, in urls.py
     path("blog/", include("blog.django_blog")),

3. Open /blog/ on your website.
4. At the top of "blog/blog_posts.py" you can set your website's address and the title of the blog.

To use your own page layout, call get_post() from blog_posts.py and put post["css"] and post["html"] in your template.` + MORE,
  node: String.raw`YOUR BLOG FOR A NODE.JS WEBSITE

1. Copy the "blog" folder into your project.
2. Connect it to Express:

     const blog = require("./blog/express-blog.cjs");
     app.use("/blog", blog);

   With "import": import blog from "./blog/express-blog.cjs";

3. Open /blog on your website.
4. At the top of "blog/blog-posts.cjs" you can set your website's address and the title of the blog.

Without Express, call getPost(), postPage() and listPage() from "blog-posts.cjs".` + MORE,
  react: (String.raw`YOUR BLOG FOR A REACT WEBSITE

NEXT.JS (13.4 or newer, with the "app" folder)
1. Copy "app", "content" and "public" into your project. They only add files.
   If your project has "src/app", copy "app/blog" into "src/app". Keep "content" and "public" in the main folder.
2. Start or build your website and open /blog.
3. At the top of "app/blog/posts.js" you can set your website's address and the title of the blog.
New posts appear after the next build.

OTHER REACT APPS (Vite and others)
1. Copy "content" into your source folder and "public" into your project.
2. Copy "react/BlogPost.jsx" into your source folder. The top of that file shows how to use it.
Pages made only in the browser are harder for Google to read. For a blog that should be found, Next.js is better.` + MORE).replace(
    'copy only its folder, "{slug}", from "blog/posts".',
    'copy only its folder, "{slug}", from "content/blog" and from "public/blog".',
  ),
};
