#!/usr/bin/env node
/**
 * Zero-dependency verifier for Harrow & Kiln (Shopify OS 2.0 Reference Specimen)
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`PASS  ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL  ${label}${detail ? ` -> ${detail}` : ''}`);
  }
}

function readRel(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing file: ${relPath}`);
  }
  return fs.readFileSync(full, 'utf8');
}

function extractSchemaJson(liquidSource, label) {
  const match = liquidSource.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
  check(`${label}: has {% schema %}...{% endschema %} block`, Boolean(match));
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1].trim());
    check(`${label}: {% schema %} JSON parses cleanly`, true);
    return parsed;
  } catch (err) {
    check(`${label}: {% schema %} JSON parses cleanly`, false, err.message);
    return null;
  }
}

function verifyLiquidTagBalance(liquidSource, label) {
  // Strip {% comment %}...{% endcomment %} and {% schema %}...{% endschema %} body content after checking their outer pairs
  const pairs = [
    ['comment', 'endcomment'],
    ['schema', 'endschema'],
    ['if', 'endif'],
    ['for', 'endfor'],
    ['unless', 'endunless'],
    ['capture', 'endcapture'],
  ];

  // Check comment & schema counts on raw source
  for (const [openTag, closeTag] of pairs.slice(0, 2)) {
    const openCount = (liquidSource.match(new RegExp(`\\{%-?\\s*${openTag}\\b`, 'g')) || []).length;
    const closeCount = (liquidSource.match(new RegExp(`\\{%-?\\s*${closeTag}\\b`, 'g')) || []).length;
    check(
      `${label}: balanced {% ${openTag} %}/{% ${closeTag} %} (${openCount}/${closeCount})`,
      openCount === closeCount
    );
  }

  // Strip comment, schema, and liquid blocks before counting standard block tags
  const stripped = liquidSource
    .replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '')
    .replace(/\{%-?\s*schema\s*-?%\}[\s\S]*?\{%-?\s*endschema\s*-?%\}/g, '');

  // Also check {% liquid ... %} internal if/for/unless pairs separately if present
  const liquidBlocks = [];
  const withoutLiquidBlocks = stripped.replace(/\{%-?\s*liquid\b([\s\S]*?)-?%\}/g, (_, body) => {
    liquidBlocks.push(body);
    return '';
  });

  for (const [openTag, closeTag] of pairs.slice(2)) {
    const openCount = (withoutLiquidBlocks.match(new RegExp(`\\{%-?\\s*${openTag}\\b`, 'g')) || []).length;
    const closeCount = (withoutLiquidBlocks.match(new RegExp(`\\{%-?\\s*${closeTag}\\b`, 'g')) || []).length;
    check(
      `${label}: balanced {% ${openTag} %}/{% ${closeTag} %} (${openCount}/${closeCount})`,
      openCount === closeCount
    );
  }

  for (let i = 0; i < liquidBlocks.length; i += 1) {
    const lines = liquidBlocks[i]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const [openTag, closeTag] of pairs.slice(2)) {
      const o = lines.filter((l) => new RegExp(`^${openTag}\\b`).test(l)).length;
      const c = lines.filter((l) => new RegExp(`^${closeTag}\\b`).test(l)).length;
      check(
        `${label}: balanced {% liquid %} #${i + 1} ${openTag}/${closeTag} (${o}/${c})`,
        o === c
      );
    }
  }
}

console.log('--- Verifying Harrow & Kiln Shopify OS 2.0 Specimen ---\n');

// 1. Theme files & Liquid schemas
const builderLiquid = readRel('shopify-theme/sections/harrow-bundle-builder.liquid');
const drawerLiquid = readRel('shopify-theme/sections/harrow-cart-drawer.liquid');
const preloadLiquid = readRel('shopify-theme/snippets/lcp-preload-hygiene.liquid');
const bundleJs = readRel('shopify-theme/assets/harrow-bundle-cart.js');

const builderSchema = extractSchemaJson(builderLiquid, 'harrow-bundle-builder.liquid');
if (builderSchema) {
  check('harrow-bundle-builder.liquid: schema has settings, blocks, presets',
    Array.isArray(builderSchema.settings) &&
    Array.isArray(builderSchema.blocks) &&
    builderSchema.blocks.length >= 3 &&
    Array.isArray(builderSchema.presets)
  );
}

const drawerSchema = extractSchemaJson(drawerLiquid, 'harrow-cart-drawer.liquid');
if (drawerSchema) {
  check('harrow-cart-drawer.liquid: static section schema has settings and omits presets',
    Array.isArray(drawerSchema.settings) && !('presets' in drawerSchema)
  );
}

verifyLiquidTagBalance(builderLiquid, 'harrow-bundle-builder.liquid');
verifyLiquidTagBalance(drawerLiquid, 'harrow-cart-drawer.liquid');
verifyLiquidTagBalance(preloadLiquid, 'lcp-preload-hygiene.liquid');

check('harrow-bundle-builder.liquid: uses preview_image + image_tag (no pipe in alt) + widths + fetchpriority high + real variants + no duplicate section ID',
  builderLiquid.includes('featured_media.preview_image') &&
  builderLiquid.includes('image_tag:') &&
  builderLiquid.includes('widths:') &&
  builderLiquid.includes("fetchpriority: 'high'") &&
  builderLiquid.includes('alt: hero_alt') &&
  !/image_tag:[\s\S]*?alt:[^\n]*\|/.test(builderLiquid) &&
  !builderLiquid.includes('id="shopify-section-') &&
  !builderLiquid.includes('442910482101') &&
  builderLiquid.includes('data-product-variants') &&
  builderLiquid.includes('assign is_available = false') &&
  builderLiquid.includes('| escape')
);

const drawerMarkupOnly = drawerLiquid.replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '');
check('harrow-cart-drawer.liquid: static drawer with role="dialog", persistent aria-live outside dynamic swap, no pipe in image_tag alt, Total discounts',
  drawerMarkupOnly.includes('role="dialog"') &&
  drawerMarkupOnly.includes('aria-modal="true"') &&
  drawerMarkupOnly.includes('data-drawer-live-status') &&
  drawerMarkupOnly.includes('data-drawer-dynamic') &&
  drawerMarkupOnly.indexOf('data-drawer-live-status') < drawerMarkupOnly.indexOf('data-drawer-dynamic') &&
  !/image_tag:[\s\S]*?alt:[^\n]*\|/.test(drawerMarkupOnly) &&
  drawerMarkupOnly.includes('Total discounts') &&
  drawerMarkupOnly.includes('role="progressbar"')
);

check('lcp-preload-hygiene.liquid: preloads preview_image imagesrcset + imagesizes + fetchpriority="high", no cdn preconnect, no dead /checkouts guard',
  preloadLiquid.includes('rel="preload"') &&
  preloadLiquid.includes('lcp_media.preview_image') &&
  preloadLiquid.includes('imagesrcset=') &&
  preloadLiquid.includes('imagesizes=') &&
  preloadLiquid.includes('fetchpriority="high"') &&
  !preloadLiquid.includes('rel="preconnect"') &&
  !preloadLiquid.includes('/checkouts')
);

// 2. Vanilla ES6 JS syntax & architecture checks
try {
  execFileSync(process.execPath, ['--check', path.join(ROOT, 'shopify-theme/assets/harrow-bundle-cart.js')], {
    stdio: 'pipe',
  });
  check('harrow-bundle-cart.js: passes node --check syntax verification', true);
} catch (err) {
  check('harrow-bundle-cart.js: passes node --check syntax verification', false, err.message);
}

const bundleJsNoComments = bundleJs
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/.*$/gm, '');

check('harrow-bundle-cart.js: IIFE, locale-safe routes, safeParseJson, DOMContentLoaded drawer init, body.children inert, focus restore, serialized qty, /cart fallback, zero jQuery',
  /^\s*\(\(\)\s*=>\s*\{/.test(bundleJsNoComments) &&
  bundleJsNoComments.includes("customElements.define('harrow-bundle-builder'") &&
  bundleJsNoComments.includes('AbortController') &&
  bundleJsNoComments.includes('window.Shopify.routes.root') &&
  bundleJsNoComments.includes('safeParseJson') &&
  bundleJsNoComments.includes('DOMContentLoaded') &&
  bundleJsNoComments.includes('document.body.children') &&
  bundleJsNoComments.includes('restoreFocusAfterSwap') &&
  bundleJsNoComments.includes('this.isUpdating') &&
  bundleJsNoComments.includes('disconnectedCallback()') &&
  bundleJsNoComments.includes('?sections=') &&
  bundleJsNoComments.includes('window.location.assign') &&
  !/\bjQuery\b|\$\(/.test(bundleJsNoComments)
);

// 3. Preview & Slides checks
const previewHtml = readRel('preview/index.html');
const slide1Html = readRel('slides/slide-1.html');
const slide2Html = readRel('slides/slide-2.html');
const slide3Html = readRel('slides/slide-3.html');
const readmeMd = readRel('README.md');
const upworkMd = readRel('UPWORK-COPY.md');

const htmlFiles = [
  ['preview/index.html', previewHtml],
  ['slides/slide-1.html', slide1Html],
  ['slides/slide-2.html', slide2Html],
  ['slides/slide-3.html', slide3Html],
];

for (const [name, content] of htmlFiles) {
  check(`${name}: has noindex, nofollow meta`, content.includes('content="noindex, nofollow, noarchive, nosnippet"'));
  check(`${name}: has global [hidden] { display: none !important; }`, /\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/.test(content));
  check(`${name}: zero pure #FFFFFF / #fff color`, !/#(?:ffffff|fff)\b/i.test(content));
  check(`${name}: zero CSS gradients or backdrop-filter`, !/(?:linear|radial|conic)-gradient|backdrop-filter/i.test(content));
  check(`${name}: zero <figcaption> under photos`, !/<figcaption\b/i.test(content));
  check(`${name}: zero contact or GitHub links`, !/(?:mailto:|tel:|github\.com|@gmail\.com)/i.test(content));
  check(`${name}: has font-variant-ligatures: none`, content.includes('font-variant-ligatures: none'));
}

check('preview/index.html: Instrument Sans pairing, H1 before H2 DOM order, body.children inert, aria-pressed toggles, fetchpriority="high", overflow-x: clip',
  previewHtml.includes('Instrument Sans') &&
  !previewHtml.includes("family=Inter") &&
  previewHtml.indexOf('<h1 class="pdp-title">') < previewHtml.indexOf('<h2 class="section-heading">Merchant-Editable Firing Specifications</h2>') &&
  previewHtml.includes('document.body.children') &&
  previewHtml.includes('aria-pressed=') &&
  !previewHtml.includes('role="tablist"') &&
  previewHtml.includes('fetchpriority="high"') &&
  previewHtml.includes('prefers-reduced-motion') &&
  previewHtml.includes('overflow-x: clip') &&
  !/image_tag:[\s\S]*?alt:[^\n]*\|/.test(previewHtml)
);

check('slides/slide-2.html: no pipe inside image_tag alt argument',
  !/image_tag:[\s\S]*?alt:[^\n]*\|/.test(slide2Html)
);

check('slides/slide-1.html: exact 1600px x 1200px full-bleed deep cobalt cover with overflow: hidden',
  slide1Html.includes('width: 1600px;') &&
  slide1Html.includes('height: 1200px;') &&
  slide1Html.includes('overflow: hidden;') &&
  slide1Html.includes('#13233C') &&
  slide1Html.includes('white-space: nowrap;')
);

for (const [name, content] of htmlFiles.slice(2)) {
  check(`${name}: exact 1600px x 1200px overflow: hidden and 72px padding`,
    content.includes('width: 1600px;') &&
    content.includes('height: 1200px;') &&
    content.includes('overflow: hidden;') &&
    content.includes('padding: 72px;') &&
    content.includes('white-space: nowrap;')
  );
}

// 4. Local photography existence
const stagedPhotos = [
  'harrow-kiln-espresso.jpg',
  'harrow-kiln-speckled.jpg',
  'harrow-kiln-ash.jpg',
  'harrow-kiln-studio.jpg',
];
for (const dir of ['preview/assets', 'slides/assets']) {
  for (const photo of stagedPhotos) {
    const imgRel = `${dir}/${photo}`;
    const full = path.join(ROOT, imgRel);
    const exists = fs.existsSync(full) && fs.statSync(full).size > 10000;
    check(`${imgRel}: staged photo exists on disk`, exists);
  }
}

// 5. Global hygiene: zero em dashes, zero AI mentions across all text files
const allTextFiles = [
  ['shopify-theme/sections/harrow-bundle-builder.liquid', builderLiquid],
  ['shopify-theme/sections/harrow-cart-drawer.liquid', drawerLiquid],
  ['shopify-theme/snippets/lcp-preload-hygiene.liquid', preloadLiquid],
  ['shopify-theme/assets/harrow-bundle-cart.js', bundleJs],
  ['preview/index.html', previewHtml],
  ['slides/slide-1.html', slide1Html],
  ['slides/slide-2.html', slide2Html],
  ['slides/slide-3.html', slide3Html],
  ['README.md', readmeMd],
  ['UPWORK-COPY.md', upworkMd],
];

const aiRegex = /\b(?:claude|codex|gemini|openai|chatgpt|anthropic|llm|subagent|ai-generated|artificial intelligence)\b/i;

for (const [name, content] of allTextFiles) {
  check(`${name}: zero em dashes (U+2014)`, !content.includes('\u2014'));
  check(`${name}: zero AI/tooling mentions`, !aiRegex.test(content));
}

// 6. UPWORK-COPY.md constraints
const titleMatch = upworkMd.match(/## Title[^\n]*\n([^\n]+)/);
const roleMatch = upworkMd.match(/## Role[^\n]*\n([^\n]+)/);
const descMatch = upworkMd.match(/## Description[^\n]*\n([\s\S]*?)\n\n## Upwork Skills/);

const title = titleMatch ? titleMatch[1].trim() : '';
const role = roleMatch ? roleMatch[1].trim() : '';
const desc = descMatch ? descMatch[1].trim() : '';

check(`UPWORK-COPY.md: Title <= 70 chars (${title.length} chars)`, title.length > 0 && title.length <= 70);
check(`UPWORK-COPY.md: Role present`, role.length > 5);
check(`UPWORK-COPY.md: Description <= 580 chars (${desc.length} chars)`, desc.length > 100 && desc.length <= 580);
check('UPWORK-COPY.md: honestly labeled fictional concept / reference specimen',
  /fictional/i.test(desc) && /reference specimen/i.test(desc)
);

const expectedSkills = ['Shopify', 'Liquid', 'JavaScript', 'Page Speed Optimization', 'CSS'];
const skillsSection = (upworkMd.split(/## Upwork Skills[^\n]*\n/)[1] || '').split('## ')[0] || '';
const parsedSkills = skillsSection
  .split(/\r?\n/)
  .filter((line) => /^\d+\.\s+/.test(line.trim()))
  .map((line) => line.replace(/^\d+\.\s*/, '').trim());

check('UPWORK-COPY.md: exact 5 Upwork skills match',
  parsedSkills.length === 5 && expectedSkills.every((s, idx) => parsedSkills[idx] === s),
  `Got: ${JSON.stringify(parsedSkills)}`
);

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
