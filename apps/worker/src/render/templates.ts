import { slideSeconds, type CarouselSlide } from "@growth-os/shared";
import type { CarouselTheme } from "./theme";

/**
 * Slide templates (cover / step / stat / cta), brand-aware and brand-neutral: no people, no stock art, no other
 * brand's assets. Every slide is ONE self-contained HTML document: fonts and logo are inlined, so a render needs no
 * network at all (the renderer also blocks every request).
 *
 * Animation uses the browser's own Web Animations API, created paused. window.__seek(seconds) sets every animation
 * to that exact time, so frame N always renders the same pixels (deterministic frame capture, no timing races).
 * window.__duration is the slide's length in seconds.
 */

export function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Multi-line headline: escaped, then line breaks kept. */
function lines(s: string): string {
  return esc(s).split("\n").map((l) => l.trim()).filter(Boolean).join("<br>");
}

/** Font size that keeps the longest line on one line (an average glyph is about 0.52em wide for this face). */
export function fitSize(text: string, maxPx: number, widthPx: number, minPx = 34): number {
  const longest = text.split("\n").reduce((m, l) => Math.max(m, l.trim().length), 0);
  if (!longest) return maxPx;
  return Math.max(minPx, Math.min(maxPx, Math.floor(widthPx / (longest * 0.54))));
}

interface Frame {
  width: number;
  height: number;
  index: number;
  total: number;
  /** Part of one video: nobody can swipe it. */
  joined?: boolean;
}

function css(t: CarouselTheme, f: Frame): string {
  const surface = t.dark ? "color-mix(in srgb, var(--bg) 82%, white 18%)" : "color-mix(in srgb, var(--bg) 92%, black 8%)";
  return `
${t.fontCss}
:root{--accent:${t.accent};--bg:${t.background};--text:${t.text};--on-accent:${t.onAccent};--surface:${surface};
  --dim:color-mix(in srgb, var(--text) 68%, transparent);--w:${f.width}px;--h:${f.height}px;}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:var(--w);height:var(--h);overflow:hidden;background:var(--bg)}
body{font-family:'${t.font}',sans-serif;color:var(--text);-webkit-font-smoothing:antialiased}
.stage{position:relative;width:var(--w);height:var(--h);overflow:hidden;padding:96px 88px;display:flex;flex-direction:column;
  background:radial-gradient(110% 80% at 85% 10%, color-mix(in srgb, var(--accent) 26%, transparent) 0%, transparent 60%),
             radial-gradient(90% 70% at 0% 100%, color-mix(in srgb, var(--accent) 14%, transparent) 0%, transparent 55%), var(--bg)}
.bar{position:absolute;left:0;top:0;height:14px;width:100%;background:var(--accent)}
.top{display:flex;align-items:center;justify-content:space-between;min-height:72px}
.logo{max-height:72px;max-width:280px;object-fit:contain}
.brand{font-weight:700;font-size:30px;letter-spacing:-0.01em}
.count{font-weight:600;font-size:26px;color:var(--dim)}
.eyebrow{font-weight:700;font-size:28px;letter-spacing:0.14em;text-transform:uppercase;color:var(--accent)}
.headline{font-weight:700;line-height:1.04;letter-spacing:-0.03em}
.sub{font-weight:500;font-size:38px;line-height:1.3;color:var(--dim);max-width:860px}
.main{flex:1;display:flex;flex-direction:column;justify-content:center;gap:36px}
.card{background:var(--surface);border-radius:36px;padding:40px 44px;display:flex;gap:30px;align-items:flex-start}
.num{flex:none;width:72px;height:72px;border-radius:22px;background:var(--accent);color:var(--on-accent);display:flex;align-items:center;justify-content:center;font-weight:700;font-size:34px}
.card h3{font-weight:700;font-size:40px;line-height:1.15;letter-spacing:-0.01em}
.card p{font-weight:500;font-size:31px;line-height:1.35;color:var(--dim);margin-top:10px}
.stat{font-weight:700;letter-spacing:-0.04em;line-height:1;color:var(--accent)}
.pill{align-self:flex-start;background:var(--accent);color:var(--on-accent);font-weight:700;font-size:38px;padding:30px 46px;border-radius:999px}
.foot{display:flex;align-items:center;justify-content:space-between;min-height:44px;font-weight:600;font-size:26px;color:var(--dim)}
.swipe{display:flex;align-items:center;gap:14px;color:var(--text)}
.swipe i{display:block;width:56px;height:4px;background:var(--accent);border-radius:4px}
`;
}

function top(t: CarouselTheme, f: Frame): string {
  const mark = t.logo ? `<img class="logo" src="${t.logo}" alt="">` : `<div class="brand">${esc(t.brandName)}</div>`;
  return `<div class="top a-fade">${mark}<div class="count">${f.index + 1}/${f.total}</div></div>`;
}

function foot(t: CarouselTheme, f: Frame, swipe: boolean): string {
  const right = swipe && !f.joined && f.index < f.total - 1 ? `<div class="swipe">Swipe <i></i></div>` : "";
  return `<div class="foot a-fade"><div>${esc(t.handle ?? "")}</div>${right}</div>`;
}

function body(slide: CarouselSlide, t: CarouselTheme, f: Frame): string {
  const contentW = f.width - 176;
  switch (slide.type) {
    case "cover":
      return `<div class="main">
        ${slide.eyebrow ? `<div class="eyebrow a-up">${esc(slide.eyebrow)}</div>` : ""}
        <div class="headline a-up" style="font-size:${fitSize(slide.headline, 112, contentW)}px">${lines(slide.headline)}</div>
        ${slide.subhead ? `<div class="sub a-up">${esc(slide.subhead)}</div>` : ""}
      </div>`;
    case "step":
      return `<div class="main">
        ${slide.label ? `<div class="eyebrow a-up">${esc(slide.label)}</div>` : ""}
        <div class="headline a-up" style="font-size:${fitSize(slide.heading, 78, contentW)}px">${lines(slide.heading)}</div>
        ${slide.items
          .map(
            (it, i) => `<div class="card a-up"><div class="num">${i + 1}</div><div><h3>${esc(it.heading)}</h3>${it.body ? `<p>${esc(it.body)}</p>` : ""}</div></div>`,
          )
          .join("")}
      </div>`;
    case "stat":
      return `<div class="main">
        ${slide.eyebrow ? `<div class="eyebrow a-up">${esc(slide.eyebrow)}</div>` : ""}
        <div class="stat a-pop" style="font-size:${fitSize(slide.value, 260, contentW, 120)}px">${esc(slide.value)}</div>
        <div class="sub a-up" style="color:var(--text);font-size:44px">${esc(slide.label)}</div>
      </div>`;
    case "cta":
      return `<div class="main">
        ${slide.eyebrow ? `<div class="eyebrow a-up">${esc(slide.eyebrow)}</div>` : ""}
        <div class="headline a-up" style="font-size:${fitSize(slide.headline, 100, contentW)}px">${lines(slide.headline)}</div>
        <div class="pill a-pop">${esc(slide.action)}</div>
      </div>`;
  }
}

/** Paused animations plus the seek hook. The script contains no customer text. */
function script(duration: number): string {
  return `<script>
(function(){
  var up=[{opacity:0,transform:'translateY(36px)'},{opacity:1,transform:'none'}];
  var pop=[{opacity:0,transform:'scale(0.82)'},{opacity:1,transform:'none'}];
  var fade=[{opacity:0},{opacity:1}];
  var anims=[]; var i=0;
  document.querySelectorAll('.a-fade').forEach(function(el){anims.push(el.animate(fade,{duration:500,delay:0,fill:'both',easing:'ease-out'}));});
  document.querySelectorAll('.a-up,.a-pop').forEach(function(el){
    var k=el.classList.contains('a-pop')?pop:up;
    anims.push(el.animate(k,{duration:600,delay:150+i*160,fill:'both',easing:'cubic-bezier(.2,.7,.2,1)'})); i++;
  });
  anims.forEach(function(a){a.pause();});
  var stat=document.querySelector('.stat'); var full=stat?stat.textContent:'';
  var m=full.match(/^(\\D*?)(\\d[\\d,]*(?:\\.\\d+)?)(.*)$/);
  function count(s){
    if(!m) return;
    var p=Math.min(1,Math.max(0,(s-0.3)/1.2));
    if(p>=1){stat.textContent=full;return;}
    var places=(m[2].split('.')[1]||'').length;
    var v=(parseFloat(m[2].replace(/,/g,''))*(1-Math.pow(1-p,2))).toFixed(places);
    if(m[2].indexOf(',')>-1) v=Number(v).toLocaleString('en-US',{minimumFractionDigits:places});
    stat.textContent=m[1]+v+m[3];
  }
  window.__duration=${duration};
  window.__seek=function(s){var ms=Math.max(0,s*1000);anims.forEach(function(a){a.currentTime=ms;});count(s);};
  window.__seek(window.__duration);
})();
</script>`;
}

/** One slide as a complete, self-contained HTML document. */
export function slideHtml(slide: CarouselSlide, theme: CarouselTheme, frame: Frame): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${css(theme, frame)}</style></head>
<body><div class="stage"><div class="bar"></div>${top(theme, frame)}${body(slide, theme, frame)}${foot(theme, frame, slide.type === "cover")}</div>
${script(slideSeconds(slide))}</body></html>`;
}
