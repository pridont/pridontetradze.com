const fs = require("fs");
const path = require("path");
const CleanCSS = require("clean-css");
const esbuild = require("esbuild");
const { DateTime } = require("luxon");
const pluginRss = require("@11ty/eleventy-plugin-rss");
const MarkdownIt = require("markdown-it");
const markdownItBiblatex = require("@arothuis/markdown-it-biblatex");
const mdAnchor = require("markdown-it-anchor");
const mdTableOfContents = require("markdown-it-table-of-contents");
const mdHighlightjs = require("markdown-it-highlightjs");
const mdFootnote = require("markdown-it-footnote");
const linksPlugin = require("./lib/md-plugins/links");
const bibListPlugin = require("./lib/md-plugins/bib-list.js");
const citeTooltipPlugin = require("./lib/md-plugins/cite-tooltip.js");
const lazyImagesPlugin = require("./lib/md-plugins/lazy-images.js");
const figuresPlugin = require("./lib/md-plugins/figures.js");
const codeTitlePlugin = require("./lib/md-plugins/code-title.js");
const images = require("./lib/images.js");

module.exports = function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy("./src/assets");
  eleventyConfig.addPassthroughCopy("./src/fonts");
  eleventyConfig.addPassthroughCopy("./src/_headers");
  eleventyConfig.addPassthroughCopy("./src/_redirects");
  // Only the scripts loaded via <script src> need copying. main.js, theme/, and
  // palette/ are inlined (bundled by inlineJs from source).
  eleventyConfig.addPassthroughCopy({ "src/scripts/cats.js": "scripts/cats.js" });
  eleventyConfig.addPassthroughCopy({ "src/scripts/music.js": "scripts/music.js" });

  // CSS is inlined into <head> (minified) rather than shipped as render-blocking
  // <link> stylesheets — see head.njk. The filter reads each sheet from
  // src/styles/, minifies it once (cached), and returns the string. Since these
  // reads happen outside Eleventy's template graph, watch the styles dir so
  // `--serve` re-renders on CSS edits.
  const cssMinifier = new CleanCSS({});
  const cssCache = new Map();
  eleventyConfig.addFilter("inlineCss", (relPath) => {
    if (cssCache.has(relPath)) return cssCache.get(relPath);
    const full = path.join(__dirname, "src", "styles", relPath);
    const out = cssMinifier.minify(fs.readFileSync(full, "utf-8")).styles;
    cssCache.set(relPath, out);
    return out;
  });
  eleventyConfig.addWatchTarget("./src/styles");

  // JS is bundled + minified into an inline <script> rather than shipped as a
  // module with a separate import — see head.njk. Bundling main.js pulls in its
  // theme/index.js import, collapsing the HTML → main.js → theme critical-path
  // chain down to the document itself. Cached; watch the scripts dir for reloads.
  const jsCache = new Map();
  eleventyConfig.addFilter("inlineJs", (relPath) => {
    if (jsCache.has(relPath)) return jsCache.get(relPath);
    const out = esbuild.buildSync({
      entryPoints: [path.join(__dirname, "src", "scripts", relPath)],
      bundle: true,
      minify: true,
      format: "iife",
      write: false,
    }).outputFiles[0].text.trim();
    jsCache.set(relPath, out);
    return out;
  });
  eleventyConfig.addWatchTarget("./src/scripts");

  // The CSS/JS caches above live for the whole process, which spans every
  // watch rebuild under `--serve`. Without this they'd hand back the stale
  // minified string after an edit, so a `--serve` session would never show CSS
  // or JS changes. Clear them before each rebuild; the one-shot `build` is
  // unaffected (beforeWatch never fires).
  eleventyConfig.on("eleventy.beforeWatch", () => {
    cssCache.clear();
    jsCache.clear();
  });

  // Responsive image variants are written before anything renders, so the sync
  // helpers used by the `image` shortcode and the markdown renderer can trust
  // the files exist. See lib/images.js.
  eleventyConfig.on("eleventy.before", images.generateAll);

  // <picture> with AVIF + WebP sources and intrinsic width/height, for local
  // images. Remote covers (imgur/ytimg/angular.dev) aren't ours to re-encode,
  // so they fall through to a plain <img> with the same attributes.
  eleventyConfig.addShortcode("image", (src, alt, sizes, attrs = {}) => {
    if (!src) return "";
    const common = { alt: alt || "", sizes, ...attrs };
    const html = images.picture(src, common);
    if (html) return html;
    const extra = Object.entries(attrs)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("");
    return `<img src="${src}" alt="${common.alt}"${extra}>`;
  });

  // <link rel="preload"> for a local cover so the LCP image is discovered in
  // <head> rather than after ~17KB of inlined CSS. Empty for remote images.
  eleventyConfig.addFilter("imagePreload", (src, sizes) =>
    images.preloadLink(src, sizes),
  );

  // Node modules
  eleventyConfig.addPassthroughCopy({
    "node_modules/wavesurfer.js/dist/wavesurfer.min.js": "wavesurfer.js",
  });

  eleventyConfig.addPlugin(pluginRss);

  // Renders a mail link whose address is absent from the HTML: the two halves
  // ship as separate data attributes with no "@" anywhere between them, so the
  // user@host.tld pattern address harvesters grep for has nothing to match.
  // main.js joins them into a real mailto: href on load.
  //
  // This is friction, not protection — a scraper executing JS still gets the
  // address. It stops the regex-over-raw-HTML harvesters, which is nearly all
  // of them. The href is deliberately omitted rather than stubbed: with JS off
  // the result is inert text, never a link that looks live and goes nowhere.
  eleventyConfig.addShortcode("mailLink", (email, text) => {
    const [user, host] = String(email).split("@");
    return `<a class="mail-link" data-mail-user="${user}" data-mail-host="${host}">${text}</a>`;
  });

  // The real, author-assigned tags — every tag on a post minus Eleventy's two
  // automatic collections. `all` and `post` would each render a /tags/*/ page
  // duplicating /blog/, linked from nowhere.
  //
  // tags.njk paginates over this rather than over `collections` directly, and
  // sitemap.njk reads it to enumerate the tag pages: paginated output lands in
  // `collections.all` too late for another template to read it reliably (only
  // the first-written tag page shows up there), so the sitemap derives the URLs
  // from this list instead of trying to observe the generated pages.
  const AUTO_COLLECTIONS = new Set(["all", "post"]);
  eleventyConfig.addCollection("tagList", (collectionApi) => {
    const tags = new Set();
    for (const item of collectionApi.getAll()) {
      for (const tag of item.data.tags || []) {
        if (!AUTO_COLLECTIONS.has(tag)) tags.add(tag);
      }
    }
    return [...tags].sort();
  });

  eleventyConfig.addFilter("postDate", (dateObj) => {
    return DateTime.fromJSDate(dateObj).toLocaleString(DateTime.DATE_MED);
  });

  eleventyConfig.addFilter("shorten", (path) => {
    if (path.length > 19) {
      return path.substring(0, 16) + "...";
    } else {
      return path;
    }
  });

  // Estimate reading time (minutes) from a post's source file. Reading the
  // file (rather than templateContent) keeps paginated tag pages free of
  // circular collection references.
  eleventyConfig.addFilter("readingTime", (inputPath) => {
    try {
      const raw = fs
        .readFileSync(inputPath, "utf-8")
        .replace(/^---[\s\S]*?\n---/, "");
      const words = raw
        .replace(/[#>*_`\[\]()!|=-]/g, " ")
        .split(/\s+/)
        .filter(Boolean).length;
      return Math.max(1, Math.round(words / 180));
    } catch (e) {
      return 1;
    }
  });

  // True when a string contains Georgian script (used to flag ქართული posts).
  eleventyConfig.addFilter("hasGeorgian", (str) =>
    /[Ⴀ-ჿᲐ-Ჿ]/.test(String(str || "")),
  );

  // "Pridon Tetradze" -> "Tetradze, P." for the APA-style citation box.
  eleventyConfig.addFilter("citeAuthor", (name) => {
    const parts = String(name || "")
      .trim()
      .split(/\s+/);
    if (parts.length < 2) return name;
    const last = parts[parts.length - 1];
    const initials = parts
      .slice(0, -1)
      .map((p) => p[0].toUpperCase() + ".")
      .join(" ");
    return `${last}, ${initials}`;
  });

  eleventyConfig.addFilter("citeYear", (dateObj) =>
    DateTime.fromJSDate(dateObj).year,
  );

  // The post's category tag (tech | academic | personal), ignoring "post".
  eleventyConfig.addFilter("category", (tags) => {
    const list = tags || [];
    if (list.length > 1) return tags[1];
    return "tech";
  });

  // Split rendered post HTML into ledger sections at each top-level <h2>.
  // Each <h2> is kept intact (real, focusable heading with its anchor + id) and
  // placed in the section's index column via CSS; its content follows in the
  // body column. Content before the first heading becomes an "intro" section.
  eleventyConfig.addFilter("articleLedger", (html) => {
    if (!html) return "";
    let content = String(html);
    const sections = [];

    // Pull the wrapped bibliography out first: its title is a <p> (so the h2
    // splitter can't reach it) and its <div> wrapper must stay intact. It
    // becomes its own ledger section with a real heading in the margin.
    let bibliography = "";
    content = content.replace(
      /<div class="bibliography">[\s\S]*?<\/div>/,
      (m) => {
        bibliography = m;
        return "";
      },
    );

    // Same treatment for the footnote block markdown-it-footnote appends: it
    // becomes the "notes" ledger row that sits between the body and the
    // references. Only the <ol> is kept — the plugin's <hr> and <section>
    // wrapper both become redundant once the row's own rule and heading are
    // doing that job.
    let notes = "";
    content = content.replace(
      /<hr class="footnotes-sep">\s*<section class="footnotes">([\s\S]*?)<\/section>/,
      (m, inner) => {
        notes = (inner.match(/<ol class="footnotes-list">[\s\S]*<\/ol>/) ||
          [])[0] || "";
        return "";
      },
    );

    const parts = content.split(/(<h2\b[^>]*>[\s\S]*?<\/h2>)/g);

    // Headings are numbered by CSS counters (03 — name, 03.1 name), unless the
    // author already numbered them by hand ("## 5 Conditions…").
    const numbered = !parts.some(
      (p, i) => i % 2 && /^\s*\d/.test(p.replace(/<[^>]*>/g, "")),
    );
    const num = numbered ? " is-numbered" : "";

    // Each heading and the prose it opens form one row group. On desktop the
    // group is display: contents, so its two cells sit straight in the
    // section grid; on mobile it is the block a sticky heading travels in, so
    // the next heading pushes the previous one out. Each <h3> opens a group of
    // its own: the heading in the margin (indented under its h2), its prose
    // beside it.
    const row = (index, body, sub = "") =>
      '<div class="section__row">' +
      `<div class="section__index${sub && " section__index--sub"}">${index}</div>` +
      `<div class="section__body${sub && " section__body--sub"} prose">${body}</div>` +
      "</div>";

    const rows = (index, body) => {
      const sub = body.split(/(<h3\b[^>]*>[\s\S]*?<\/h3>)/g);
      let html = row(index, sub[0]);
      for (let j = 1; j < sub.length; j += 2) {
        const h3 = sub[j].replace(
          /^<h3\b/,
          `<h3 class="section__subheading${num}"`,
        );
        html += row(h3, sub[j + 1] || "", "sub");
      }
      return html;
    };

    const intro = parts[0] || "";
    if (intro.replace(/<[^>]*>/g, "").trim().length > 0) {
      sections.push(
        '<section class="section">' +
          rows('<p class="section__eyebrow" aria-hidden="true">intro</p>', intro) +
          "</section>",
      );
    }

    for (let i = 1; i < parts.length; i += 2) {
      const heading = (parts[i] || "").replace(
        /^<h2\b/,
        `<h2 class="section__heading${num}"`,
      );
      const body = parts[i + 1] || "";
      sections.push(
        '<section class="section">' + rows(heading, body) + "</section>",
      );
    }

    // Notes before references, matching the design's reading order.
    if (notes) {
      sections.push(
        '<section class="section" aria-label="Notes">' +
          '<div class="section__index">' +
          '<p class="section__eyebrow" aria-hidden="true">notes</p>' +
          "</div>" +
          `<div class="section__body prose footnotes">${notes}</div>` +
          "</section>",
      );
    }

    if (bibliography) {
      const bibId =
        (bibliography.match(/class="bibliography-title"[^>]*id="([^"]+)"/) ||
          [])[1] || "references";
      const titleText = (
        (bibliography.match(
          /<p class="bibliography-title"[^>]*>([\s\S]*?)<\/p>/,
        ) || [, "References"])[1] || "References"
      )
        .replace(/<[^>]+>/g, "")
        .trim();
      const list =
        (bibliography.match(
          /<ul class="bibliography-contents">[\s\S]*?<\/ul>/,
        ) || [])[0] || "";
      sections.push(
        '<section class="section">' +
          '<div class="section__index">' +
          `<h2 class="section__heading" id="${bibId}"><a href="#${bibId}">${titleText}</a></h2>` +
          "</div>" +
          `<div class="section__body prose bibliography">${list}</div>` +
          "</section>",
      );
    }

    return sections.join("");
  });

  // Render a page URL as a shell-style working directory: "/" → "~",
  // "/about/" → "~/about", "/blog/facade/" → "~/blog/facade".
  eleventyConfig.addFilter("shellPath", (url) => {
    if (!url || url === "/") return "~/";
    const clean = String(url)
      .replace(/index\.html$/, "")
      .replace(/\.html$/, "")
      .replace(/\/+$/, "");
    return clean ? "~" + clean : "~/";
  });

  // aria-current for a src/data/nav.js entry. Each entry carries its own match
  // rules so header.njk does not repeat a bespoke URL test per link: a plain
  // string is a substring test, "exact:" demands the whole URL (without it,
  // "/" would match every page).
  eleventyConfig.addFilter("navCurrent", (pageUrl, item) =>
    (item.match || []).some((m) =>
      m.startsWith("exact:") ? pageUrl === m.slice(6) : pageUrl.includes(m),
    ),
  );

  // Sort a tag list into the editorial order from src/data/categories.js.
  // Anything not in that list keeps its alphabetical position, after the
  // ordered ones — so a new tag appears in the pills without a data edit.
  eleventyConfig.addFilter("orderTags", (tags, order = []) => {
    const rank = (t) => {
      const i = order.indexOf(t);
      return i === -1 ? order.length : i;
    };
    return [...(tags || [])].sort((a, b) => rank(a) - rank(b));
  });

  eleventyConfig.addShortcode("year", () => `${new Date().getFullYear()}`);

  md = new MarkdownIt({
    typographer: true,
    linkify: true,
  });

  md.use(markdownItBiblatex, {
    bibPath: "src/assets/bibliography.bib",
    // Non-h2 so the article-ledger splitter (which splits on top-level h2s)
    // doesn't tear the wrapped bibliography apart.
    bibliographyTitle:
      '<p class="bibliography-title" id="references">References</p>',
    wrapBibliography: true,
    bibliographyContentsWrapper: "ul",
    bibliographyEntryWrapper: "li",
    linkToBibliography: true,
  });

  md.use(mdAnchor, {
    permalink: mdAnchor.permalink.headerLink(),
  });

  md.use(mdTableOfContents, {
    // Non-h2 title so it isn't picked up by the article-ledger h2 splitter.
    containerHeaderHtml: '<p class="toc-title">contents</p>',
    containerClass: "table-of-contents",
  });

  md.use(mdFootnote);

  // markdown-it-footnote's own caption is "[1]"; the design sets the marker as
  // a bare superscript numeral, with the accent colour doing the work the
  // brackets would otherwise do.
  md.renderer.rules.footnote_caption = (tokens, idx) =>
    String(Number(tokens[idx].meta.id + 1));

  md.use(linksPlugin);
  md.use(bibListPlugin);
  md.use(citeTooltipPlugin);
  md.use(lazyImagesPlugin);
  md.use(figuresPlugin);

  md.use(mdHighlightjs, { auto: false });

  // After the highlighter, which wraps renderer.rules.fence itself — see the
  // note in lib/md-plugins/code-title.js.
  md.use(codeTitlePlugin);

  eleventyConfig.setLibrary("md", md);

  return {
    dir: {
      input: "src",
      output: "public",
      includes: "includes/partials",
      layouts: "includes/layouts",
      data: "data",
    },
  };
};
