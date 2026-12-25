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
 * Posts come from the folders inside "posts", or with a key straight from Growth OS. Needs PHP 7.2 or newer. No database.
 */

// ---- Settings -------------------------------------------------------------
$siteUrl    = '';      // Your website, such as https://www.example.com (used by Google and social networks)
$blogTitle  = 'Blog';
$prettyUrls = false;   // true: /blog/my-post instead of /blog/?post=my-post (Apache with the .htaccess file here)
$headerFile = '';      // Optional: a file to show above every page, such as __DIR__ . '/../header.php'
$footerFile = '';      // Optional: a file to show below every page
$blogKey    = '';      // To show posts from Growth OS by itself: paste your key here (or set BLOG_KEY on the server)

// ---- Nothing to change below this line --------------------------------------
$postsDir = __DIR__ . '/posts';
$base = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'])), '/');

function blog_e($text) {
    return htmlspecialchars((string) $text, ENT_QUOTES, 'UTF-8');
}

$blogApi = '@@API@@';
if ($blogKey === '') $blogKey = (string) getenv('BLOG_KEY');
$source = $blogApi !== '' && $blogKey !== '' ? array($blogApi, $blogKey) : null;

/** One request to Growth OS. The status is 0 when it cannot be reached. */
function blog_ask($url, $key) {
    $headers = array('Authorization: Bearer ' . $key, 'User-Agent: growth-os-blog/1');
    if (function_exists('curl_init')) {
        $c = curl_init($url);
        curl_setopt_array($c, array(CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers, CURLOPT_TIMEOUT => 8));
        $body = curl_exec($c);
        $status = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
        curl_close($c);
    } else {
        $body = @file_get_contents($url, false, stream_context_create(array('http' => array('header' => $headers, 'timeout' => 8, 'ignore_errors' => true))));
        $status = isset($http_response_header[0]) && preg_match('/ (\d{3})/', $http_response_header[0], $m) ? (int) $m[1] : 0;
    }
    return array($status, is_string($body) ? json_decode($body, true) : null);
}

/**
 * What Growth OS has at this path, with a copy kept for five minutes in the "cache" folder.
 * null: not there, or the key is not accepted. false: it cannot be reached and there is no copy yet.
 */
function blog_fetch($source, $path) {
    $file = __DIR__ . '/cache/' . sha1($source[1] . $path) . '.json';
    $copy = is_file($file) ? json_decode(file_get_contents($file), true) : null;
    if (is_array($copy) && filemtime($file) > time() - 300) return $copy;
    list($status, $data) = blog_ask($source[0] . $path, $source[1]);
    if ($status === 200 && is_array($data)) {
        if (!is_dir(__DIR__ . '/cache')) @mkdir(__DIR__ . '/cache', 0755);
        @file_put_contents($file, json_encode($data), LOCK_EX);
        return $data;
    }
    if ($status === 401 || $status === 403 || $status === 404) {
        if (is_file($file)) @unlink($file);
        return null;
    }
    if (!is_array($copy)) return false;
    @touch($file); // Try again in five minutes, not on every visit.
    return $copy;
}

/** A picture's address: a full one is left as it is, a file name is looked for in the post's folder. */
function blog_picture($folder, $name) {
    if (empty($name)) return null;
    return preg_match('#^https?://#', $name) ? $name : $folder . $name;
}

/** One post by its name, or null. Only small letters, numbers and dashes are accepted, so no other file can be read. */
function blog_post($postsDir, $base, $slug, $source) {
    if (!is_string($slug) || !preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/D', $slug)) return null;
    $post = null;
    if ($source) {
        // Only names on the list are asked for, so a made-up address costs nothing.
        $list = blog_fetch($source, '/posts');
        if ($list === false) return false;
        foreach ($list ? $list['posts'] : array() as $one) {
            if ($one['slug'] !== $slug) continue;
            $found = blog_fetch($source, '/posts/' . $slug);
            if ($found === false) return false;
            $post = isset($found['post']) ? $found['post'] : null;
        }
    } else {
        $file = $postsDir . '/' . $slug . '/post.json';
        if (is_file($file)) $post = json_decode(file_get_contents($file), true);
    }
    if (!is_array($post) || !isset($post['html'])) return null;
    $folder = $base . '/posts/' . $slug . '/';
    $post['slug'] = $slug;
    $post['html'] = str_replace('src="images/', 'src="' . $folder . 'images/', $post['html']);
    $post['cover'] = blog_picture($folder, isset($post['cover']) ? $post['cover'] : null);
    return $post;
}

/** Every post, newest first. false when Growth OS cannot be reached and there is no copy yet. */
function blog_posts($postsDir, $base, $source) {
    $posts = array();
    if ($source) {
        $list = blog_fetch($source, '/posts');
        if ($list === false) return false;
        return $list ? $list['posts'] : array();
    }
    foreach (is_dir($postsDir) ? scandir($postsDir) : array() as $name) {
        $one = blog_post($postsDir, $base, $name, null);
        if ($one) $posts[] = $one;
    }
    usort($posts, function ($a, $b) { return strcmp($b['date'] . $b['slug'], $a['date'] . $a['slug']); });
    return $posts;
}

function blog_link($base, $slug, $pretty) {
    return $pretty ? $base . '/' . $slug : $base . '/?post=' . $slug;
}

$wanted = isset($_GET['post']) ? $_GET['post'] : null;
$post = $wanted === null ? null : blog_post($postsDir, $base, $wanted, $source);
$posts = $wanted === null ? blog_posts($postsDir, $base, $source) : array();
$away = $post === false || $posts === false;
if ($away) {
    http_response_code(503);
    $post = null;
    $posts = array();
} elseif ($wanted !== null && !$post) {
    http_response_code(404);
}
$title = $post ? $post['searchTitle'] : ($away ? $blogTitle : ($wanted === null ? $blogTitle : 'Page not found'));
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
<?php if ($post['cover']): ?><meta property="og:image" content="<?= blog_e(preg_match('#^https?://#', $post['cover']) ? $post['cover'] : $siteUrl . $post['cover']) ?>">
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
<?php elseif ($away): ?>
<main class="blog-list"><h1><?= blog_e($blogTitle) ?></h1><p>The posts are not available right now. Please try again in a few minutes.</p></main>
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
const PY_POSTS = String.raw`"""Reads the posts in the "posts" folder, or with a key straight from Growth OS, and draws them.
Python 3.8 or newer, nothing to install.

Use flask_blog.py or django_blog.py next to this file, or call get_post() and all_posts() from your own code.
"""
import json
import os
import re
import time
import urllib.error
import urllib.request
from html import escape
from pathlib import Path

SITE_URL = ""  # Your website, such as https://www.example.com (used by Google and social networks)
BLOG_TITLE = "Blog"
BLOG_KEY = ""  # To show posts from Growth OS by itself: paste your key here (or set BLOG_KEY on the server)

API_URL = "@@API@@"
_KEY = BLOG_KEY or os.environ.get("BLOG_KEY", "")
_LIVE = bool(API_URL and _KEY)
_copies = {}

POSTS_DIR = Path(__file__).resolve().parent / "posts"
_SLUG = re.compile(r"[a-z0-9]+(-[a-z0-9]+)*")
_PICTURE = re.compile(r"[a-z0-9-]+\.(png|jpg|webp)")

LIST_CSS = """@@LIST_CSS@@"""


def _ask(path):
    """What Growth OS has at this path, with a copy kept for five minutes. None: not there, or the key is not accepted."""
    now = time.time()
    copy = _copies.get(path)
    if copy and now - copy[0] < 300:
        return copy[1]
    try:
        request = urllib.request.Request(API_URL + path, headers={"Authorization": "Bearer " + _KEY, "User-Agent": "growth-os-blog/1"})
        with urllib.request.urlopen(request, timeout=8) as answer:
            data = json.loads(answer.read().decode("utf-8"))
    except urllib.error.HTTPError as problem:
        if problem.code in (401, 403, 404):
            _copies.pop(path, None)
            return None
        if not copy:
            raise
        data = copy[1]
    except (OSError, ValueError):
        # It cannot be reached: the last copy stays.
        if not copy:
            raise
        data = copy[1]
    _copies[path] = (now, data)
    return data


def _listed():
    found = _ask("/posts")
    return found["posts"] if found else []


def _shown(post, slug, base):
    """The post with its addresses on this website. A full picture address is left as it is."""
    post = dict(post)
    folder = base + "/" + slug + "/"
    post["slug"] = slug
    post["url"] = base + "/" + slug
    if "html" in post:
        post["html"] = post["html"].replace('src="images/', 'src="' + folder + "images/")
    cover = post.get("cover")
    post["cover"] = (cover if cover.startswith(("https://", "http://")) else folder + cover) if cover else None
    return post


def get_post(slug, base):
    """One post, or None. Only a plain post name is accepted, so no other file can be read. base is such as /blog"""
    if not _SLUG.fullmatch(slug):
        return None
    if _LIVE:
        # Only names on the list are asked for, so a made-up address costs nothing.
        if not any(p["slug"] == slug for p in _listed()):
            return None
        found = _ask("/posts/" + slug)
        return _shown(found["post"], slug, base) if found and found.get("post") else None
    file = POSTS_DIR / slug / "post.json"
    if not file.is_file():
        return None
    return _shown(json.loads(file.read_text(encoding="utf-8")), slug, base)


def all_posts(base):
    """Every post, newest first."""
    if _LIVE:
        return [_shown(p, p["slug"], base) for p in _listed()]
    if not POSTS_DIR.is_dir():
        return []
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
    if post["cover"] and (SITE_URL or post["cover"].startswith("http")):
        picture = post["cover"] if post["cover"].startswith("http") else SITE_URL + post["cover"]
        head.append('<meta property="og:image" content="' + escape(picture) + '">')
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
const NODE_POSTS = String.raw`// Reads the posts in the "posts" folder, or with a key straight from Growth OS, and draws them.
// Node 14 or newer (18 or newer with a key), nothing to install.
// Use express-blog.cjs next to this file, or call getPost() and allPosts() from your own code. Both answer with a promise.
const fs = require("fs");
const path = require("path");

const SITE_URL = ""; // Your website, such as https://www.example.com (used by Google and social networks)
const BLOG_TITLE = "Blog";
const BLOG_KEY = ""; // To show posts from Growth OS by itself: paste your key here (or set BLOG_KEY on the server)

const API_URL = "@@API@@";
const KEY = BLOG_KEY || process.env.BLOG_KEY || "";
const LIVE = Boolean(API_URL && KEY);
const copies = new Map();

const POSTS_DIR = path.join(__dirname, "posts");
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PICTURE = /^[a-z0-9-]+\.(png|jpg|webp)$/;
const LIST_CSS = "@@LIST_CSS@@";

const escape = (text) =>
  String(text == null ? "" : text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** What Growth OS has at this path, with a copy kept for five minutes. null: not there, or the key is not accepted. */
async function ask(at) {
  const copy = copies.get(at);
  if (copy && Date.now() - copy.when < 300000) return copy.data;
  let answer = null;
  let data;
  try {
    answer = await fetch(API_URL + at, { headers: { authorization: "Bearer " + KEY }, signal: AbortSignal.timeout(8000) });
    if (answer.ok) data = await answer.json();
  } catch (e) {
    answer = null;
  }
  if (answer && [401, 403, 404].includes(answer.status)) {
    copies.delete(at);
    return null;
  }
  if (data === undefined) {
    // It cannot be reached: the last copy stays.
    if (!copy) throw new Error("The blog is not available right now.");
    data = copy.data;
  }
  copies.set(at, { when: Date.now(), data: data });
  return data;
}

async function listed() {
  const found = await ask("/posts");
  return found ? found.posts : [];
}

/** The post with its addresses on this website. A full picture address is left as it is. */
function shown(post, slug, base) {
  const folder = base + "/" + slug + "/";
  const out = Object.assign({}, post, {
    slug: slug,
    url: base + "/" + slug,
    cover: !post.cover ? null : /^https?:/.test(post.cover) ? post.cover : folder + post.cover,
  });
  if (post.html) out.html = post.html.split('src="images/').join('src="' + folder + "images/");
  return out;
}

/** One post, or null. Only a plain post name is accepted, so no other file can be read. base is such as "/blog". */
async function getPost(slug, base) {
  if (typeof slug !== "string" || !SLUG.test(slug)) return null;
  if (LIVE) {
    // Only names on the list are asked for, so a made-up address costs nothing.
    if (!(await listed()).some((p) => p.slug === slug)) return null;
    const found = await ask("/posts/" + slug);
    return found && found.post ? shown(found.post, slug, base) : null;
  }
  const file = path.join(POSTS_DIR, slug, "post.json");
  if (!fs.existsSync(file)) return null;
  return shown(JSON.parse(fs.readFileSync(file, "utf8")), slug, base);
}

/** Every post, newest first. */
async function allPosts(base) {
  if (LIVE) return (await listed()).map((p) => shown(p, p.slug, base));
  if (!fs.existsSync(POSTS_DIR)) return [];
  const found = await Promise.all(fs.readdirSync(POSTS_DIR).map((name) => getPost(name, base)));
  return found.filter(Boolean).sort((a, b) => (a.date + a.slug < b.date + b.slug ? 1 : -1));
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
  }
  if (post.cover && (SITE_URL || /^https?:/.test(post.cover))) {
    head.push('<meta property="og:image" content="' + escape(/^https?:/.test(post.cover) ? post.cover : SITE_URL + post.cover) + '">');
  }
  post.fonts.forEach((font) => head.push('<link rel="stylesheet" href="' + escape(font) + '">'));
  head.push("<style>body{margin:0}\n" + post.css + "</style>");
  post.structuredData.forEach((data) => head.push('<script type="application/ld+json">' + data + "</script>"));
  return page(post.searchTitle, head.join("\n"), post.html);
}

async function listPage(base) {
  const items = (await allPosts(base)).map((p) => {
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

router.get("/", (req, res, next) => {
  listPage(req.baseUrl).then((html) => res.send(html), next);
});

router.get("/:slug", (req, res, next) => {
  getPost(req.params.slug, req.baseUrl).then((post) => (post ? res.send(postPage(post)) : next()), next);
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
const NEXT_POSTS = String.raw`// Reads the posts in content/blog (pictures in public/blog), or with BLOG_KEY set straight from Growth OS.
import { promises as fs } from "node:fs";
import path from "node:path";

export const SITE_URL = ""; // Your website, such as https://www.example.com (used by Google and social networks)
export const BLOG_TITLE = "Blog";

const API_URL = "@@API@@";
// To show posts from Growth OS by itself, put BLOG_KEY=your-key in .env.local and on your host.
const KEY = process.env.BLOG_KEY || "";
const LIVE = Boolean(API_URL && KEY);

const DIR = path.join(process.cwd(), "content", "blog");
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** What Growth OS has at this path. Next.js keeps it for five minutes. null: not there, or the key is not accepted. */
async function ask(at) {
  const answer = await fetch(API_URL + at, { headers: { authorization: "Bearer " + KEY }, next: { revalidate: 300 } });
  if ([401, 403, 404].includes(answer.status)) return null;
  // Failing here leaves the page that was made before in place.
  if (!answer.ok) throw new Error("The blog is not available right now.");
  return answer.json();
}

async function listed() {
  const found = await ask("/posts");
  return found ? found.posts : [];
}

/** The post with its addresses on this website. A full picture address is left as it is. */
function shown(post, slug) {
  const folder = "/blog/" + slug + "/";
  return {
    ...post,
    slug,
    url: "/blog/" + slug,
    html: post.html && post.html.split('src="images/').join('src="' + folder + "images/"),
    cover: !post.cover ? null : /^https?:/.test(post.cover) ? post.cover : folder + post.cover,
  };
}

/** One post, or null. Only a plain post name is accepted, so no other file can be read. */
export async function getPost(slug) {
  if (!SLUG.test(slug)) return null;
  if (LIVE) {
    // Only names on the list are asked for, so a made-up address costs nothing.
    if (!(await listed()).some((p) => p.slug === slug)) return null;
    const found = await ask("/posts/" + slug);
    return found && found.post ? shown(found.post, slug) : null;
  }
  let text;
  try {
    text = await fs.readFile(path.join(DIR, slug, "post.json"), "utf8");
  } catch {
    return null;
  }
  return shown(JSON.parse(text), slug);
}

/** Every post, newest first. */
export async function allPosts() {
  if (LIVE) return (await listed()).map((p) => shown(p, p.slug));
  const names = await fs.readdir(DIR).catch(() => []);
  const posts = await Promise.all(names.map(getPost));
  return posts.filter(Boolean).sort((a, b) => (a.date + a.slug < b.date + b.slug ? 1 : -1));
}
`;

const NEXT_LIST = String.raw`import Link from "next/link";
import { BLOG_TITLE, allPosts } from "./posts";

export const metadata = { title: BLOG_TITLE };
export const revalidate = 300;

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

// Posts are made into pages when the website is built. With a key, new ones appear within five minutes.
export const dynamicParams = true;
export const revalidate = 300;

export async function generateStaticParams() {
  return (await allPosts().catch(() => [])).map((p) => ({ slug: p.slug }));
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
      images: !post.cover ? undefined : /^https?:/.test(post.cover) ? [post.cover] : SITE_URL ? [SITE_URL + post.cover] : undefined,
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

Without Express, call getPost(), postPage() and listPage() from "blog-posts.cjs". getPost() and listPage() answer
with a promise.` + MORE,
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

const LIVE_END = String.raw`

WHAT HAPPENS THEN
In Growth OS, open an approved post and choose "Publish to your website". It appears within five minutes.
"Take off the website" removes it again. If Growth OS cannot be reached, your website keeps showing the last copy.

KEEP THE KEY ON YOUR SERVER
It can only read the posts shown on this website, but treat it like a password. If it gets out, connect the website
again in Growth OS: that makes a new key and ends the old one.

FONTS
The design loads your brand's fonts from Google Fonts.
`;

/** The guide in the download for a website that reads its posts by itself. */
export const LIVE_GUIDE: Record<Exclude<BlogKit, "html">, string> = {
  php: String.raw`A BLOG THAT UPDATES ITSELF, FOR PHP

1. Upload the "blog" folder to your website.
2. Open "blog/index.php" in a text editor and paste your key between the quotes of $blogKey.
   (Or leave it empty and set BLOG_KEY on your server.)
3. Open yourwebsite.com/blog/

It needs PHP 7.2 or newer and no database. It keeps a short-lived copy in "blog/cache", so the folder "blog"
has to be writable.` + LIVE_END,
  python: String.raw`A BLOG THAT UPDATES ITSELF, FOR PYTHON

1. Copy the "blog" folder next to your app. (If you already have a package called "blog", give this one another name.)
2. Set BLOG_KEY on your server to your key, or paste it at the top of "blog/blog_posts.py".
3. Connect it:

   Flask
     from blog.flask_blog import blog
     app.register_blueprint(blog, url_prefix="/blog")

   Django, in urls.py
     path("blog/", include("blog.django_blog")),

4. Restart your app and open /blog/` + LIVE_END,
  node: String.raw`A BLOG THAT UPDATES ITSELF, FOR NODE.JS

1. Copy the "blog" folder into your project.
2. Set BLOG_KEY on your server to your key, or paste it at the top of "blog/blog-posts.cjs".
3. Connect it to Express:

     const blog = require("./blog/express-blog.cjs");
     app.use("/blog", blog);

4. Restart your app and open /blog. It needs Node 18 or newer.` + LIVE_END,
  react: String.raw`A BLOG THAT UPDATES ITSELF, FOR NEXT.JS

1. Copy the "app" folder into your project. It only adds files. If your project has "src/app", copy "app/blog" there.
2. Add a line BLOG_KEY=your-key to the file ".env.local", and add the same BLOG_KEY where your website is hosted.
3. Start or build your website and open /blog.

It needs Next.js 13.4 or newer with the "app" folder. Do not put "NEXT_PUBLIC_" before BLOG_KEY: that would send
the key to every visitor.` + LIVE_END,
};
