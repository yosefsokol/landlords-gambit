#!/usr/bin/env node
/*
 * Packs the whole game into ONE self-contained HTML file that can be emailed,
 * dropped in a shared drive, or opened by double-clicking. No server needed.
 *
 *   node tools/build-single-file.js
 *
 * Output: dist/landlords-gambit.html
 *
 * What it does:
 *   - inlines css/*.css, with the two woff2 fonts embedded as base64
 *   - inlines js/*.js in their original load order
 *   - embeds the favicon as base64
 *   - drops the web-app manifest and the service worker, which only work when
 *     the game is served from a website (index.html still uses them there)
 *
 * Run it again after changing any file under css/, js/, fonts/ or index.html.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'dist');
const OUT_FILE = path.join(OUT_DIR, 'landlords-gambit.html');

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const dataUri = (rel, mime) =>
  `data:${mime};base64,${fs.readFileSync(path.join(ROOT, rel)).toString('base64')}`;

// Replace exactly one occurrence, so a change to index.html fails loudly here
// instead of silently producing a half-inlined file.
function replaceOnce(html, pattern, replacement, label) {
  const matches = html.match(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'));
  if (!matches || matches.length !== 1)
    throw new Error(`expected exactly one ${label}, found ${matches ? matches.length : 0}`);
  return html.replace(pattern, () => replacement);
}

function inlineCss(rel) {
  const cssDir = path.dirname(rel);
  // The stylesheet lists each font twice (as woff2-variations, then woff2)
  // pointing at the same file. Embedded, that would carry the font twice, so
  // keep the plain woff2 entry, which current browsers treat as variable too.
  const css = read(rel).replace(
    /url\((['"]?)([^'")]+)\1\)\s*format\(['"]woff2-variations['"]\),\s*(url\((['"]?)\2\4\)\s*format\(['"]woff2['"]\))/g,
    '$3');
  return css.replace(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g, (whole, ref) => {
    if (/^(data:|#|https?:)/.test(ref)) return whole;
    const target = path.join(cssDir, ref);
    const mime = { '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(ref)];
    if (!mime) throw new Error(`don't know how to embed ${ref} from ${rel}`);
    return `url('${dataUri(target, mime)}')`;
  });
}

function guardScript(src, rel) {
  // A literal "</script" inside inlined code would end the tag early.
  if (/<\/script/i.test(src)) throw new Error(`${rel} contains "</script", cannot inline safely`);
  return src;
}

let html = read('index.html');

// Things that only make sense when served from a website.
html = replaceOnce(html, /\s*<link rel="manifest"[^>]*>/, '', 'manifest link');
html = html.replace(/\s*<link rel="preload"[^>]*>/g, '');
html = replaceOnce(html, /\s*<!-- Offline support\.[\s\S]*?<\/script>/, '', 'service worker block');

// Icons.
const icon = dataUri('icons/icon-192.png', 'image/png');
html = replaceOnce(html, /<link rel="icon" href="[^"]*">/, `<link rel="icon" href="${icon}">`, 'icon link');
html = replaceOnce(html, /<link rel="apple-touch-icon" href="[^"]*">/, `<link rel="apple-touch-icon" href="${icon}">`, 'apple-touch-icon link');

// Stylesheets, in order.
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, rel) =>
  `<style>/* ${rel} */\n${inlineCss(rel)}\n</style>`);

// Scripts, in order.
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_, rel) =>
  `<script>/* ${rel} */\n${guardScript(read(rel), rel)}\n</script>`);

// Nothing should still point at a local file.
const leftover = html.match(/\s(?:src|href)="(?!data:|#|https?:)[^"]+"/g);
if (leftover) throw new Error('still references local files: ' + leftover.join(', '));

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, html);
console.log(`wrote ${path.relative(ROOT, OUT_FILE)} (${(Buffer.byteLength(html) / 1024).toFixed(0)} KB)`);
