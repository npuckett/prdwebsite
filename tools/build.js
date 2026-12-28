#!/usr/bin/env node
/**
 * Renders the JSON content model in content/ into a static site in dist/.
 *
 * No dependencies: plain Node, template literals, and a recursive copy of
 * assets/. Run with `npm run build` or `node tools/build.js`.
 *
 * Content model
 *   site.json            url, title, nav, social, lede
 *   work.json            ordered slugs shown on the Projects (home) page
 *   tools.json           featured slugs, tool types + the index of tools
 *   projects/<slug>.json one page each (section: "work" | "tools")
 *   drawings.json        flat list of items, each optionally tagged with a project slug
 *   publications.json    papers, chapters and articles, each naming the projects it covers
 *   about.json           bio, positions and education
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CONTENT = path.join(ROOT, 'content');
const DIST = path.join(ROOT, 'dist');

const read = (p) => JSON.parse(fs.readFileSync(path.join(CONTENT, p), 'utf8'));

const site = read('site.json');
const work = read('work.json');
const tools = read('tools.json');
const about = read('about.json');
const drawings = read('drawings.json');
const publications = read('publications.json');

const projects = new Map(
  fs
    .readdirSync(path.join(CONTENT, 'projects'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => read(`projects/${f}`))
    .map((p) => [p.slug, p])
);

const SECTIONS = {
  work: { label: 'Projects', href: '/', order: work.projects },
  tools: { label: 'Tools', href: '/tools', order: tools.featured },
};

for (const [key, s] of Object.entries(SECTIONS)) {
  for (const slug of s.order) {
    if (!projects.has(slug)) throw new Error(`${key}: no content/projects/${slug}.json`);
  }
}

for (const slug of tools.featured) {
  if (!tools.index.some((t) => t.page === slug)) throw new Error(`tools: no index entry has page "${slug}"`);
}

/* ------------------------------------------------------------------ utils */

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Depth-aware prefix so the site works at a domain root or in a subfolder. */
const rel = (depth) => (depth ? '../'.repeat(depth) : '');
const asset = (p, depth) => (p ? rel(depth) + p : '');
const link = (href, depth) =>
  href === '/' ? rel(depth) || './' : rel(depth) + href.replace(/^\//, '') + '/';

const srcset = (s, depth) =>
  s
    ? s
        .split(',')
        .map((c) => {
          const bits = c.trim().split(/\s+/);
          return [asset(bits[0], depth), ...bits.slice(1)].join(' ');
        })
        .join(', ')
    : null;

const attr = (name, value) => (value ? ` ${name}="${esc(value)}"` : '');
/** HTML from the content files as plain text, ready to be escaped once. */
const stripTags = (s) => String(s).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();
/** What a picture shows, for visitors who can't see it. */
const altText = (item) => item.alt || (item.caption ? stripTags(item.caption) : '');
const playLabel = (item) => `Play video${altText(item) ? `: ${altText(item)}` : ''}`;
/** Pictures open larger in the lightbox, by click or keyboard. */
const zoomButton = (img) => `<button class="zoom" type="button" aria-haspopup="dialog">${img}</button>`;
const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const ratio = (aspect) => {
  const m = /^([\d.]+)\s*\/\s*([\d.]+)$/.exec(aspect || '');
  return m ? Number(m[1]) / Number(m[2]) : 1.5;
};

/* ------------------------------------------------------------- components */

function header(depth, current) {
  const links = site.nav
    .map((n) => {
      const active = n.href === current ? ' aria-current="page"' : '';
      return `        <a href="${esc(link(n.href, depth))}"${active}>${esc(n.label)}</a>`;
    })
    .join('\n');

  return `    <header class="site-header">
      <a class="site-title" href="${esc(link('/', depth))}">${esc(site.title)}</a>
      <nav class="site-nav" aria-label="Main">
${links}
      </nav>
    </header>`;
}

function footer() {
  const links = site.social
    .map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`)
    .join('\n          ');
  return `    <footer class="site-footer">
      <nav aria-label="Elsewhere">
          <a href="mailto:${esc(about.email)}">${esc(about.email)}</a>
          ${links}
      </nav>
    </footer>`;
}

/** A project's looping video or image. `sizes` is its width on the page. */
function thumb(p, depth, sizes) {
  const { type, src } = p.thumb;
  if (type === 'video') {
    return `<video src="${esc(asset(src, depth))}" autoplay loop muted playsinline preload="metadata"></video>`;
  }
  // Widths come from the file names, so large cards get the large file on
  // every screen, not only on high-resolution ones.
  const files = [src, ...(p.thumb.srcset || '').split(',').map((c) => c.trim().split(/\s+/)[0])]
    .map((f) => [f, (/-(\d+)x\d+\.\w+$/.exec(f) || [])[1]])
    .filter(([, w]) => w);
  const set = files.map(([f, w]) => `${asset(f, depth)} ${w}w`).join(', ');
  return `<img src="${esc(asset(src, depth))}"${attr('srcset', set)}${attr('sizes', set && sizes)} alt="" loading="lazy" decoding="async" />`;
}

/** Large thumbnail + always-visible caption, on the Projects page. */
function card(p, depth) {
  return `        <a class="card" href="${esc(link('/' + p.slug, depth))}" data-slug="${esc(p.slug)}">
          <div class="card-media">${thumb(p, depth, '(max-width: 640px) 100vw, (max-width: 900px) 50vw, 600px')}</div>
          <div class="card-text">
            <h3>${esc(p.title)}</h3>
            ${p.with ? `<p class="meta">${esc(p.with)}</p>` : ''}
          </div>
        </a>`;
}

/** Side list that filters the sheet next to it. */
function filterList(label, total, entries) {
  const button = (id, text, count, on) =>
    `<button type="button" data-filter="${esc(id)}" aria-pressed="${on}">${esc(text)} <span>${count}</span></button>`;
  return `      <nav class="side" aria-label="${esc(label)}">
        <ul>
          <li>${button('', 'All', total, true)}</li>
${entries
  .map(
    (e) =>
      `          <li>${button(e.id, e.label, e.count, false)}${e.href ? `<a class="meta" href="${esc(e.href)}">View project →</a>` : ''}</li>`
  )
  .join('\n')}
        </ul>
      </nav>`;
}

/* ---------------------------------------------------------------- gallery */

/** Nothing loads from Vimeo until the visitor presses play. */
const vimeo = (id) => `https://player.vimeo.com/video/${id}?autoplay=1&dnt=1&title=0&byline=0&portrait=0`;

/** A short clip that plays silently in place while on screen, and opens larger like a picture. */
const loop = (item, depth, box = '') =>
  zoomButton(`<video class="zoomable" src="${esc(asset(item.src, depth))}"${attr('poster', asset(item.poster, depth))}${box} aria-label="${esc(altText(item))}" muted loop playsinline preload="none"></video>`);

let mediaSeen = 0;

function figure(item, depth) {
  const eager = mediaSeen++ < 2;
  const loadAttrs = eager ? ' fetchpriority="high"' : ' loading="lazy"';
  const r = ratio(item.aspect);
  const caption = item.caption ? `\n          <figcaption>${item.caption}</figcaption>` : '';
  const box = ` style="aspect-ratio:${esc(item.aspect)}"`;

  let inner;
  if (item.type === 'vimeo') {
    inner = `<button class="video" type="button" data-embed="${esc(vimeo(item.id))}" data-title="${esc(item.title)}"${box} aria-label="Play ${esc(item.title || 'video')}">
            <img src="${esc(asset(item.poster, depth))}" alt=""${loadAttrs} decoding="async" />
            <span class="play" aria-hidden="true"></span>
          </button>`;
  } else if (item.type === 'loop') {
    inner = loop(item, depth, box);
  } else if (item.type === 'video') {
    // Poster + play button; site.js swaps in the <video> on click so pages
    // with several films don't preload them all.
    const poster = asset(item.poster, depth);
    inner = `<button class="video" type="button" data-src="${esc(asset(item.src, depth))}"${box} aria-label="${esc(playLabel(item))}">
            ${poster ? `<img src="${esc(poster)}" alt=""${loadAttrs} decoding="async" />` : ''}
            <span class="play" aria-hidden="true"></span>
          </button>`;
  } else {
    const zoom = item.zoom ? ` class="zoomable" data-zoom="${esc(asset(item.zoom, depth))}"` : '';
    const img = `<img${zoom} src="${esc(asset(item.src, depth))}"${attr('srcset', srcset(item.srcset, depth))}${attr('width', item.w)}${attr('height', item.h)}${box} alt="${esc(altText(item))}"${loadAttrs} decoding="async" />`;
    inner = item.zoom ? zoomButton(img) : img;
  }

  // --r is the shape; the row it sits in turns it into a width.
  return `        <figure style="--r:${r.toFixed(4)}">
          ${inner}${caption}
        </figure>`;
}

function gallery(rows, depth, cls) {
  if (!rows.length) return '';
  const html = rows
    .map(
      (row) =>
        `      <div class="row${row.length > 2 ? ' row--many' : ''}">\n${row.map((it) => figure(it, depth)).join('\n')}\n      </div>`
    )
    .join('\n');
  return `    <div class="gallery${cls ? ' ' + cls : ''}">\n${html}\n    </div>`;
}

/* ---------------------------------------------------------------- drawings */

/** Same-size bordered cell; the drawing sits inside it uncropped. */
function tile(item, depth, group) {
  const caption = item.caption ? `\n          <figcaption>${item.caption}</figcaption>` : '';
  let inner;
  if (item.type === 'loop') {
    inner = loop(item, depth);
  } else if (item.type === 'video') {
    const poster = asset(item.poster, depth);
    inner = `<button class="video" type="button" data-src="${esc(asset(item.src, depth))}" aria-label="${esc(playLabel(item))}">
              ${poster ? `<img src="${esc(poster)}" alt="" loading="lazy" decoding="async" />` : ''}
              <span class="play" aria-hidden="true"></span>
            </button>`;
  } else {
    inner = zoomButton(`<img class="zoomable"${attr('data-zoom', asset(item.zoom, depth))} src="${esc(asset(item.src, depth))}"${attr('srcset', srcset(item.srcset, depth))} alt="${esc(altText(item))}" loading="lazy" decoding="async" />`);
  }
  return `        <figure class="tile"${group ? attr('data-group', group.id) : ''}>
          <div class="tile-media">
            ${inner}
          </div>${caption}${group ? `\n          <p class="tile-label">${group.href ? `<a href="${esc(group.href)}">${esc(group.title)}</a>` : esc(group.title)}</p>` : ''}
        </figure>`;
}

const drawingsFor = (slug) => drawings.items.filter((d) => (d.project || null) === slug);
/** What the Drawings page shows: long sets stay on their project's page. */
const onSheet = (slug) => drawingsFor(slug).filter((d) => !d.projectOnly);

for (const d of drawings.items) {
  if (d.project && !projects.has(d.project)) throw new Error(`drawings: unknown project "${d.project}"`);
}

/** Drawings section on a project page, linking to its group on /drawings. */
function projectDrawings(p, depth) {
  // Skip anything the page already shows in its main gallery.
  const shown = new Set(p.media.flat().map((m) => m.src));
  const items = drawingsFor(p.slug).filter((d) => !shown.has(d.src));
  if (!items.length) return '';
  return `    <section class="page-block" id="drawings">
      <header>
        <h2>Drawings</h2>
        <a class="meta" href="${esc(link('/drawings', depth))}#${esc(p.slug)}">All drawings →</a>
      </header>
      <div class="tiles">
${items.map((it) => tile(it, depth)).join('\n')}
      </div>
    </section>`;
}

/** The work being made: pictures and films in even rows, each at its own shape. */
function projectDev(p, depth) {
  if (!p.dev || !p.dev.length) return '';
  return `    <section class="page-block" id="dev">
      <header>
        <h2>Dev</h2>
      </header>
      <div class="dev">
${p.dev.map((it) => figure(it, depth)).join('\n')}
      </div>
    </section>`;
}

/** The tools behind a project, or the other tools a tool page belongs with. */
function projectTools(p, depth) {
  const used = toolsUsed(p.slug);
  if (!used.length) return '';
  return `    <section class="page-block" id="tools">
      <header>
        <h2>Tools</h2>
        <a class="meta" href="${esc(link('/tools', depth))}">All tools →</a>
      </header>
      <ol class="tools-used">
${used.map((t) => toolCell(t, depth, p.slug)).join('\n')}
      </ol>
    </section>`;
}

/* ------------------------------------------------------------------ shell */

/**
 * Google Analytics, on the live domain only so local previews are not counted.
 * Ads stay off, and visitors in Europe get no cookies, since the site has no
 * consent banner.
 */
const EUROPE = 'AT BE BG HR CY CZ DK EE FI FR DE GR HU IS IE IT LV LI LT LU MT NL NO PL PT RO SK SI ES SE GB CH'.split(' ');

function analytics() {
  const id = site.googleAnalytics;
  if (!id) return '';
  const host = new URL(site.url).hostname;
  const noAds = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' };
  return `    <script>
      if (location.hostname.replace(/^www\\./, '') === '${host}') {
        window.dataLayer = window.dataLayer || [];
        function gtag() { dataLayer.push(arguments); }
        gtag('consent', 'default', ${JSON.stringify({ ...noAds, analytics_storage: 'granted' })});
        gtag('consent', 'default', ${JSON.stringify({ ...noAds, analytics_storage: 'denied', region: EUROPE })});
        gtag('js', new Date());
        gtag('config', '${id}', { allow_google_signals: false, allow_ad_personalization_signals: false });
        const s = document.createElement('script');
        s.async = true;
        s.src = 'https://www.googletagmanager.com/gtag/js?id=${id}';
        document.head.append(s);
      }
    </script>
`;
}

function page({ title, description, bodyClass, depth, current, main }) {
  const a = (p) => asset(p, depth);
  const full = title ? `${title} — ${site.title}` : site.title;
  mediaSeen = 0;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(full)}</title>
    <meta name="description" content="${esc(description || site.description)}" />
    <meta property="og:title" content="${esc(full)}" />
    <meta property="og:description" content="${esc(description || site.description)}" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta property="og:image" content="${esc(`${site.url}/${site.ogImage}`)}" />
${site.googleSiteVerification ? `    <meta name="google-site-verification" content="${esc(site.googleSiteVerification)}" />\n` : ''}    <link rel="icon" type="image/png" href="${esc(a(site.favicon))}" sizes="32x32" />
    <link rel="preload" href="${esc(a('assets/fonts/PlexSans.woff2'))}" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="${esc(a('assets/style.css'))}" />
${analytics()}  </head>
  <body class="${esc(bodyClass)}">
${header(depth, current)}
    <main>
${main()}
    </main>
${footer()}
    <dialog class="lightbox" id="lightbox" aria-label="Enlarged picture">
      <div class="lightbox-bar">
        <p class="lightbox-count" aria-hidden="true"></p>
        <button class="lightbox-size" type="button">Full size</button>
        <button class="lightbox-close" type="button">Close <span aria-hidden="true">×</span></button>
      </div>
      <button class="lightbox-prev" type="button" aria-label="Previous picture"><span aria-hidden="true">←</span></button>
      <div class="lightbox-stage"><img alt="" /><video muted loop playsinline controls hidden></video></div>
      <button class="lightbox-next" type="button" aria-label="Next picture"><span aria-hidden="true">→</span></button>
      <p class="lightbox-caption"></p>
      <p class="lightbox-status sr-only" aria-live="polite"></p>
    </dialog>
    <script src="${esc(a('assets/site.js'))}" defer></script>
  </body>
</html>
`;
}

/* ------------------------------------------------------------------ pages */

function renderWork() {
  return page({
    bodyClass: 'page-work',
    depth: 0,
    current: '/',
    main: () => `    <div class="split">
      <h1 class="sr-only">Projects</h1>
      <nav class="side side--titles" aria-label="All projects">
        <ol>
${work.projects.map((s) => `          <li><a href="${esc(link('/' + s, 0))}" data-for="${esc(s)}">${esc(projects.get(s).title)}</a></li>`).join('\n')}
        </ol>
      </nav>
      <section class="feed" aria-label="Projects">
${work.projects.map((s) => card(projects.get(s), 0)).join('\n')}
      </section>
    </div>`,
  });
}

const newestFirst = (list) => [...list].sort((a, b) => parseInt(b.year, 10) - parseInt(a.year, 10));

/** Publications that cover this project, linked to their entry on /publications. */
function publicationsCredit(slug, depth) {
  const about = newestFirst(publications.items.filter((p) => (p.projects || []).includes(slug)));
  if (!about.length) return null;
  return {
    label: 'Publications',
    entries: about.map((p) => [
      `<a href="${esc(link('/publications', depth))}#${slugify(p.title)}"><em>${esc(p.title)}</em></a>`,
      esc([p.venue.split(':')[0], p.year].join(', ')),
    ]),
  };
}

/** The tools a project used, newest first. */
const toolsUsed = (slug) => newestFirst(tools.index.filter((t) => (t.usedIn || []).includes(slug)));

/** Index rows that name this project in `usedIn` become a Tools credit. */
function toolsCredit(slug, depth) {
  const used = toolsUsed(slug);
  if (!used.length) return null;
  return {
    label: 'Tools',
    entries: used.map((t) => [
      `<a href="${esc(link('/tools', depth))}#${slugify(t.name)}">${esc(t.name)}</a>`,
      esc(t.stack),
    ]),
  };
}

/** The other way round: a tool's page names the projects made with it. */
function usedInCredit(slug, depth) {
  const made = [...new Set(tools.index.filter((t) => t.page === slug).flatMap((t) => t.usedIn || []))];
  if (!made.length) return null;
  return {
    label: 'Used in',
    entries: made.map((s) => [`<a href="${esc(link('/' + s, depth))}">${esc(projects.get(s).title)}</a>`]),
  };
}

function credits(groups) {
  if (!groups.length) return '';
  return `<dl class="credits">
${groups
  .map(
    (g) => `          <div>
            <dt>${esc(g.label)}</dt>
${g.entries
  .map(
    (e) =>
      `            <dd>${e[0]}${e
        .slice(1)
        .filter(Boolean)
        .map((l) => `<span>${l}</span>`)
        .join('')}</dd>`
  )
  .join('\n')}
          </div>`
  )
  .join('\n')}
        </dl>`;
}

function pager(p, depth) {
  const order = SECTIONS[p.section].order;
  const i = order.indexOf(p.slug);
  if (i === -1) return '';
  const item = (slug, dir, label) => {
    if (!slug) return '<span></span>';
    const q = projects.get(slug);
    return `<a class="${dir}" href="${esc(link('/' + slug, depth))}"><span class="meta">${label}</span><span class="pager-title">${esc(q.title)}</span></a>`;
  };
  return `    <nav class="pager" aria-label="Projects">
      ${item(order[i - 1], 'prev', '← Previous')}
      ${item(order[i + 1], 'next', 'Next →')}
    </nav>`;
}

function renderProject(p) {
  const depth = 1;
  const section = SECTIONS[p.section];
  const groups = [...p.credits];
  const pc = publicationsCredit(p.slug, depth);
  if (pc) groups.push(pc);
  const tc = toolsCredit(p.slug, depth);
  if (tc) groups.push(tc);
  const uc = usedInCredit(p.slug, depth);
  if (uc) groups.push(uc);
  const meta = p.year ? esc(p.year) : '';

  return page({
    title: p.title,
    description: p.body[0] ? stripTags(p.body[0]).slice(0, 200) : null,
    bodyClass: 'page-project',
    depth,
    current: section.href,
    main: () => `    <header class="project-head">
      <p class="meta"><a href="${esc(link(section.href, depth))}">${esc(section.label)}</a>${meta ? ` <i>·</i> ${meta}` : ''}</p>
      <h1>${esc(p.title)}${p.subtitle ? ` <span>${esc(p.subtitle)}</span>` : ''}</h1>
    </header>
${gallery(p.media.slice(0, 1), depth)}
    <div class="project-body">
      <div class="project-credits">
        ${credits(groups)}
      </div>
      <div class="prose">
${p.body.map((b) => `        <p>${b}</p>`).join('\n')}
      </div>
${gallery(p.media.slice(1), depth)}
    </div>
${projectDev(p, depth)}
${projectTools(p, depth)}
${projectDrawings(p, depth)}
${pager(p, depth)}`,
  });
}

/** Its own image, else its project page's thumbnail, else nothing. */
function toolMedia(t, depth) {
  const sizes = '(max-width: 640px) 210px, 550px';
  if (!t.image) {
    return t.page ? `<div class="card-media">${thumb(projects.get(t.page), depth, sizes)}</div>` : '';
  }
  const src = esc(asset(t.image.src, depth));
  if (t.image.vimeo) {
    return `<div class="card-media tool-media"><button class="video" type="button" data-embed="${esc(vimeo(t.image.vimeo))}" data-title="${esc(t.name)}" aria-label="Play ${esc(t.name)} film"><img src="${src}" alt="" loading="lazy" decoding="async" /><span class="play" aria-hidden="true"></span></button></div>`;
  }
  const media = /\.mp4$/.test(t.image.src)
    ? `<video src="${src}" autoplay loop muted playsinline preload="metadata"></video>`
    : `<img src="${src}" alt="" loading="lazy" decoding="async" />`;
  return `<div class="card-media${t.image.fit === 'contain' ? ' is-drawing' : ''}">${media}</div>`;
}

/** `within` is the project page showing it, which has no need to name itself. */
function toolCell(t, depth, within) {
  const outside = ' target="_blank" rel="noopener noreferrer"';
  const pageHref = t.page && link('/' + t.page, depth);
  const href = pageHref || t.link || t.repo;
  const go = (inner, rest = '') =>
    href ? `<a href="${esc(href)}"${pageHref ? '' : outside}${rest}>${inner}</a>` : inner;
  const more = (to, label, mark, rest) =>
    to ? `<a href="${esc(to)}"${rest} aria-label="${esc(`${t.name}: ${label}`)}">${label} ${mark}</a>` : '';

  const media = toolMedia(t, depth);
  const film = t.image && t.image.vimeo;
  const used = (t.usedIn || [])
    .filter((s) => s !== within)
    .map((s) => `<a href="${esc(link('/' + s, depth))}">${esc(projects.get(s).title)}</a>`)
    .join(', ');
  const lines = [
    [t.stack || (t.kind === 'hardware' ? 'Hardware' : ''), t.year].filter(Boolean).map(esc).join(', '),
    used && `${within ? 'Also used' : 'Used'} in ${used}`,
    t.publication && `Published in <a href="${esc(link('/publications', depth))}#${slugify(t.publication)}">${esc(t.publication)}</a>`,
    ...(t.credits || []).map((c) => `${esc(c.role)}: ${esc(c.name)}`),
    t.image && t.image.credit && esc(t.image.credit),
    [
      more(t.repo, 'Code', '↗', outside),
      more(t.link, 'Site', '↗', outside),
      more(pageHref, 'Page', '→', ''),
    ]
      .filter(Boolean)
      .join(' '),
  ].filter(Boolean);

  return `        <li id="${slugify(t.name)}" class="card tool${t.key && !within ? ' is-key' : ''}${media ? ' has-media' : ''}" data-group="${slugify(t.type)}">
          ${media && !film ? go(media, ' class="tool-media" tabindex="-1" aria-hidden="true"') : media}
          <h3>${go(esc(t.name))}</h3>
          ${t.description ? `<p>${esc(t.description)}</p>` : ''}
          <div class="tool-foot meta">
${lines.map((l) => `            <div>${l}</div>`).join('\n')}
          </div>
        </li>`;
}

function renderTools() {
  const depth = 1;
  for (const t of tools.index) {
    if (!tools.types.includes(t.type)) throw new Error(`tools: "${t.name}" has type "${t.type}", not in types`);
    if (t.publication && !publications.items.some((p) => p.title === t.publication)) throw new Error(`tools: "${t.name}" names unknown publication "${t.publication}"`);
  }

  // Key tools first, then newest. Within each, those with a picture lead.
  const start = (t) => parseInt(t.year, 10) || 0;
  const flag = (f) => (a, b) => Boolean(f(b)) - Boolean(f(a));
  const byKey = flag((t) => t.key);
  const byMedia = flag((t) => t.image || t.page);
  const ordered = [...tools.index].sort((a, b) => byKey(a, b) || byMedia(a, b) || start(b) - start(a));

  return page({
    title: tools.title,
    description: tools.lede,
    bodyClass: 'page-tools',
    depth,
    current: '/tools',
    main: () => `    <div class="split">
      <h1 class="sr-only">Tools</h1>
${filterList(
  'Filter by type',
  tools.index.length,
  tools.types
    .map((type) => ({ id: slugify(type), label: type, count: tools.index.filter((t) => t.type === type).length }))
    .filter((e) => e.count)
)}
      <ol class="sheet sheet--tools">
${ordered.map((t) => toolCell(t, depth)).join('\n')}
      </ol>
    </div>`,
  });
}

function renderDrawings() {
  const depth = 1;
  // In site order, then everything untagged.
  const order = [...new Set([...work.projects, ...tools.featured, ...projects.keys()])];
  const groups = [
    ...order.map((slug) => ({
      id: slug,
      title: projects.get(slug).title,
      href: link('/' + slug, depth),
      items: onSheet(slug),
    })),
    { id: 'studio', title: drawings.generalLabel || 'Studio', items: onSheet(null) },
  ].filter((g) => g.items.length);

  return page({
    title: drawings.title,
    bodyClass: 'page-drawings',
    depth,
    current: '/drawings',
    main: () => `    <div class="split">
      <h1 class="sr-only">Drawings</h1>
${filterList(
  'Filter by project',
  groups.reduce((n, g) => n + g.items.length, 0),
  groups.map((g) => ({ id: g.id, label: g.title, count: g.items.length, href: g.href }))
)}
      <div class="sheet">
${groups.flatMap((g) => g.items.map((it) => tile(it, depth, g))).join('\n')}
      </div>
    </div>`,
  });
}

function publicationRow(p, depth) {
  const title = p.link
    ? `<a href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">${esc(p.title)} <span class="mark" aria-hidden="true">↗</span></a>`
    : esc(p.title);
  const venue = [
    `<em>${esc(p.venue)}</em>`,
    p.editors && `ed. ${esc(p.editors.join(', '))}`,
    p.pages && `<span class="nowrap">${/–/.test(p.pages) ? 'pp.' : 'p.'} ${esc(p.pages)}</span>`,
  ].filter(Boolean);
  const about = (p.projects || []).map(
    (s) => `<li><a href="${esc(link('/' + s, depth))}">${esc(projects.get(s).title)}</a></li>`
  );
  // A paper from a student's thesis says whose project it is.
  const out = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text);
  const by = p.advisee;
  const thesis = by
    ? `            <p class="pub-advisee">${out(by.site, esc(by.name))}’s ${out(by.thesis, 'MDes thesis project')}. Nick Puckett, advisor.</p>\n`
    : '';
  // Tools that name this entry in `publication` are linked after the projects.
  const made = tools.index
    .filter((t) => t.publication === p.title)
    .map((t) => `<li><a href="${esc(link('/tools', depth))}#${slugify(t.name)}">${esc(t.name)}</a></li>`);
  return `        <li id="${slugify(p.title)}" class="pub" data-group="${slugify(p.type)}">
          <p class="meta">${esc(p.year)}</p>
          <div class="pub-text">
            <h2>${title}</h2>
${p.authors ? `            <p>${esc(p.authors.join(', '))}</p>\n` : ''}            <p class="pub-venue">${venue.join(', ')}</p>
${thesis}          </div>
${about.length || made.length ? `          <ul class="pub-projects meta" aria-label="${made.length ? 'Projects and tools' : 'Projects'}">${[...about, ...made].join('')}</ul>\n` : ''}        </li>`;
}

function renderPublications() {
  const depth = 1;
  for (const p of publications.items) {
    if (!publications.types.includes(p.type)) throw new Error(`publications: "${p.title}" has type "${p.type}", not in types`);
    for (const s of p.projects || []) {
      if (!projects.has(s)) throw new Error(`publications: "${p.title}" names unknown project "${s}"`);
    }
  }
  const newest = newestFirst(publications.items);
  return page({
    title: publications.title,
    description: publications.lede,
    bodyClass: 'page-publications',
    depth,
    current: '/publications',
    main: () => `    <div class="split">
      <h1 class="sr-only">Publications</h1>
${filterList(
  'Filter by type',
  newest.length,
  publications.types.map((type) => ({
    id: slugify(type),
    label: type,
    count: newest.filter((p) => p.type === type).length,
  }))
)}
      <ol class="sheet sheet--pubs">
${newest.map((p) => publicationRow(p, depth)).join('\n')}
      </ol>
    </div>`,
  });
}

/* One group of positions or degrees, newest first. */
function positionBlock(group) {
  return `      <section class="page-block">
        <header>
          <h2>${esc(group.label)}</h2>
        </header>
        <ul class="positions">
${group.items
  .map(
    (p) => `          <li>
            <p class="meta">${esc(p.years)}</p>
            <div>
              <h3>${esc(p.place)}</h3>
${p.roles.map((r) => `              <p>${esc(r)}</p>`).join('\n')}
            </div>
          </li>`
  )
  .join('\n')}
        </ul>
      </section>
`;
}

function renderAbout() {
  const depth = 1;
  return page({
    title: about.title,
    bodyClass: 'page-about',
    depth,
    current: '/about',
    main: () => `    <section class="about">
      <img class="about-photo" src="${esc(asset(about.image, depth))}"${attr('srcset', srcset(about.imageSrcset, depth))} sizes="(max-width: 1520px) 100vw, 1520px" alt="${esc(about.imageAlt || '')}" fetchpriority="high" />
      <div class="project-body">
        <div class="project-credits">
          <dl class="credits">
            <div>
              <dt>Contact</dt>
              <dd><a href="mailto:${esc(about.email)}">${esc(about.email)}</a></dd>
            </div>
            <div>
              <dt>Elsewhere</dt>
${site.social.map((s) => `              <dd><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a></dd>`).join('\n')}
            </div>
          </dl>
        </div>
        <div class="prose prose--large">
${about.body.map((b) => `          <p>${b}</p>`).join('\n')}
        </div>
      </div>
${(about.positions || []).map(positionBlock).join('')}    </section>`,
  });
}

/* ------------------------------------------------------------------ output */

function write(rel_, html) {
  const full = path.join(DIST, rel_);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, html);
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dst = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

function main() {
  fs.rmSync(DIST, { recursive: true, force: true });

  write('index.html', renderWork());
  for (const p of projects.values()) write(`${p.slug}/index.html`, renderProject(p));
  write('tools/index.html', renderTools());
  write('drawings/index.html', renderDrawings());
  write('publications/index.html', renderPublications());
  write('about/index.html', renderAbout());

  // GitHub Pages serves this for unknown paths, at any depth, so its relative
  // links have to resolve from the root rather than from the mistyped address
  write(
    '404.html',
    renderWork().replace('<title>', '<title>Not found — ').replace('<head>', '<head>\n    <base href="/" />')
  );

  copyDir(path.join(ROOT, 'assets'), path.join(DIST, 'assets'));
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '');

  const cname = path.join(ROOT, 'CNAME');
  if (fs.existsSync(cname)) fs.copyFileSync(cname, path.join(DIST, 'CNAME'));

  console.log(`built ${projects.size + 4} pages -> dist/`);
}

main();
