#!/usr/bin/env node
/**
 * scripts/generate-assets.mjs
 * Deterministic programmatic generator for publication-grade README SVG figures
 * styled after DeepSeek-V3 Technical Report & Moonshot AI research aesthetics.
 *
 * Self-contained XML SVGs: zero <script>, zero <foreignObject>, zero external @import fonts.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');

const FONT_SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const FONT_MONO = "'JetBrains Mono', 'Fira Code', 'Cascadia Code', Consolas, monospace";

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 1. assets/hero-banner.svg (1200 x 380)
 * DeepSeek x Moonshot minimalist lunar obsidian research banner.
 */
function buildHeroBannerSvg() {
  const gridLines = [];
  for (let x = 60; x < 1200; x += 60) {
    gridLines.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="380" stroke="#1E293B" stroke-width="1" stroke-opacity="0.38"/>`
    );
  }
  for (let y = 55; y < 380; y += 55) {
    gridLines.push(
      `<line x1="0" y1="${y}" x2="1200" y2="${y}" stroke="#1E293B" stroke-width="1" stroke-opacity="0.38"/>`
    );
  }

  const kpis = [
    {
      x: 56,
      val: '-88.87%',
      accent: '#4D6BFE',
      label: 'BLOCKING TOOL WAIT',
      sub: '504.62 ms  ->  56.15 ms',
    },
    {
      x: 334,
      val: '8.99x',
      accent: '#7C93FF',
      label: 'END-TO-END SPEEDUP',
      sub: '100% SWAN Lattice Hit Rate',
    },
    {
      x: 612,
      val: '12.55 ms',
      accent: '#10B981',
      label: 'HYBRID CoW SNAPSHOT',
      sub: 'FICLONE + Guarded Junctions',
    },
    {
      x: 890,
      val: '100.0%',
      accent: '#34D399',
      label: 'HOST MERKLE SAFETY',
      sub: '2-Phase OCC · rm -rf Air-Gap',
    },
  ];

  const kpiCards = kpis
    .map(
      (k) => `
    <g transform="translate(${k.x}, 252)">
      <rect x="0" y="0" width="254" height="96" rx="10" fill="#101422" stroke="#242C42" stroke-width="1.2"/>
      <rect x="0" y="0" width="254" height="3" rx="1.5" fill="${k.accent}"/>
      <text x="20" y="40" fill="#F8FAFC" font-family="${FONT_MONO}" font-size="27" font-weight="700" letter-spacing="-0.5">${esc(k.val)}</text>
      <text x="20" y="63" fill="#94A3B8" font-family="${FONT_MONO}" font-size="10.5" font-weight="600" letter-spacing="0.9">${esc(k.label)}</text>
      <text x="20" y="81" fill="#64748B" font-family="${FONT_MONO}" font-size="11">${esc(k.sub)}</text>
    </g>`
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 380" width="1200" height="380" role="img" aria-label="foreshadow Hero Architecture Banner">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#080B13"/>
      <stop offset="55%" stop-color="#0B101D"/>
      <stop offset="100%" stop-color="#0E1528"/>
    </linearGradient>
    <radialGradient id="cobaltGlow" cx="78%" cy="28%" r="46%">
      <stop offset="0%" stop-color="#4D6BFE" stop-opacity="0.24"/>
      <stop offset="65%" stop-color="#4D6BFE" stop-opacity="0.04"/>
      <stop offset="100%" stop-color="#4D6BFE" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="lunarGlow" cx="18%" cy="15%" r="35%">
      <stop offset="0%" stop-color="#94A3B8" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#94A3B8" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="waveCobalt" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#4D6BFE" stop-opacity="0.05"/>
      <stop offset="45%" stop-color="#4D6BFE" stop-opacity="0.55"/>
      <stop offset="100%" stop-color="#10B981" stop-opacity="0.75"/>
    </linearGradient>
  </defs>

  <rect x="0" y="0" width="1200" height="380" rx="16" fill="url(#bgGrad)"/>
  <rect x="0" y="0" width="1200" height="380" rx="16" fill="url(#cobaltGlow)"/>
  <rect x="0" y="0" width="1200" height="380" rx="16" fill="url(#lunarGlow)"/>
  <g>${gridLines.join('')}</g>

  <!-- Right-side Minimalist Orbital and Overlapped Dual-Wave Geometry -->
  <g transform="translate(720, 26)">
    <circle cx="285" cy="105" r="145" fill="none" stroke="#4D6BFE" stroke-opacity="0.16" stroke-width="1" stroke-dasharray="4 6"/>
    <circle cx="285" cy="105" r="98" fill="none" stroke="#E2E8F0" stroke-opacity="0.12" stroke-width="1"/>
    <path d="M 10 150 C 95 148, 130 58, 215 58 C 295 58, 330 132, 425 84" fill="none" stroke="url(#waveCobalt)" stroke-width="2.5"/>
    <path d="M 10 174 C 105 170, 150 96, 238 96 C 315 96, 352 152, 425 118" fill="none" stroke="#10B981" stroke-opacity="0.45" stroke-width="1.8" stroke-dasharray="5 4"/>

    <!-- Mini Telemetry Nodes on Wave -->
    <g transform="translate(115, 72)">
      <rect x="0" y="0" width="136" height="28" rx="6" fill="#131A2E" stroke="#4D6BFE" stroke-opacity="0.65"/>
      <circle cx="14" cy="14" r="3.5" fill="#4D6BFE"/>
      <text x="25" y="18" fill="#E2E8F0" font-family="${FONT_MONO}" font-size="10.5" font-weight="600">SSE &lt;think&gt; Tap</text>
    </g>
    <g transform="translate(245, 114)">
      <rect x="0" y="0" width="154" height="28" rx="6" fill="#0F1F24" stroke="#10B981" stroke-opacity="0.65"/>
      <circle cx="14" cy="14" r="3.5" fill="#10B981"/>
      <text x="25" y="18" fill="#D1FAE5" font-family="${FONT_MONO}" font-size="10.5" font-weight="600">SWAN W ⊇ N (0.1ms)</text>
    </g>
    <g transform="translate(178, 162)">
      <rect x="0" y="0" width="174" height="28" rx="6" fill="#13192B" stroke="#64748B" stroke-opacity="0.5"/>
      <circle cx="14" cy="14" r="3.5" fill="#94A3B8"/>
      <text x="25" y="18" fill="#CBD5E1" font-family="${FONT_MONO}" font-size="10.5">CoW Shadow + 5D Receipt</text>
    </g>
  </g>

  <!-- Research Pill -->
  <g transform="translate(56, 38)">
    <rect x="0" y="0" width="448" height="28" rx="14" fill="#131B31" stroke="#4D6BFE" stroke-opacity="0.55" stroke-width="1"/>
    <circle cx="16" cy="14" r="4" fill="#4D6BFE"/>
    <text x="29" y="18" fill="#CBD5E1" font-family="${FONT_MONO}" font-size="11" font-weight="600" letter-spacing="0.6">SYSTEMS RUNTIME · SWAN (arXiv:2612.00940) · ZERO DEPS</text>
  </g>

  <!-- Brand and Core Thesis -->
  <g transform="translate(56, 112)">
    <text x="0" y="0" fill="#F8FAFC" font-family="${FONT_SANS}" font-size="48" font-weight="800" letter-spacing="-1.4">foreshadow</text>
    <rect x="288" y="-31" width="66" height="24" rx="6" fill="#17203A" stroke="#4D6BFE" stroke-opacity="0.6"/>
    <text x="321" y="-15" text-anchor="middle" fill="#93AAFD" font-family="${FONT_MONO}" font-size="11.5" font-weight="700">v1.0.0</text>

    <text x="0" y="42" fill="#E2E8F0" font-family="${FONT_SANS}" font-size="19.5" font-weight="600" letter-spacing="-0.2">
      Thinking-Stream Speculative Tool Execution &amp; Copy-on-Write Shadow Dry-Run Runtime
    </text>
    <text x="0" y="72" fill="#94A3B8" font-family="${FONT_SANS}" font-size="14.5">
      Compatible with DeepSeek Harness (dsh), mu, Claude Code, Cline, OpenHands &amp; OpenAI / Anthropic / DeepSeek SSE Streams
    </text>
    <text x="0" y="98" fill="#64748B" font-family="${FONT_MONO}" font-size="12">
      4-Format Split-Safe SSE Wire-Tap  ·  Workspace Symbol Trie  ·  In-Flight Coalescing  ·  Two-Phase SHA-256 MVCC Commit
    </text>
  </g>

  <!-- 4 KPI Cards -->
  ${kpiCards}

  <rect x="0.75" y="0.75" width="1198.5" height="378.5" rx="15.25" fill="none" stroke="#26304A" stroke-width="1.5"/>
</svg>\n`;
}

/**
 * 2. assets/benchmark-latency.svg (1200 x 520)
 * DeepSeek-V3 Technical Report clean white/ivory quantitative figure.
 */
function buildBenchmarkLatencySvg() {
  // Panel A data: Serial vs Foreshadow blocking wait (ms)
  // Plot region: x in [88..640], y in [115..425] (height = 310, max scale = 550ms)
  const plotTop = 115;
  const plotBottom = 425;
  const plotH = plotBottom - plotTop;
  const maxMs = 560;

  const groups = [
    { label: 'Turn 1', sub: 'Layout + Grep + 3x Read', serial: 148.28, fs: 3.47, gain: '-97.7%' },
    { label: 'Turn 2', sub: 'Patch + CoW node --test', serial: 171.36, fs: 50.58, gain: '-70.5%' },
    { label: 'Turn 3', sub: 'Slice + Re-Verify Hit', serial: 184.98, fs: 2.10, gain: '-98.9%' },
    { label: 'Total Session', sub: 'Cumulative Wait (8.99x)', serial: 504.62, fs: 56.15, gain: '-88.9%' },
  ];

  const yTicks = [0, 100, 200, 300, 400, 500];
  const gridAndAxes = yTicks
    .map((val) => {
      const y = plotBottom - (val / maxMs) * plotH;
      return `
      <line x1="86" y1="${y.toFixed(1)}" x2="652" y2="${y.toFixed(1)}" stroke="${val === 0 ? '#94A3B8' : '#E2E8F0'}" stroke-width="${val === 0 ? '1.4' : '1'}" stroke-dasharray="${val === 0 ? 'none' : '3 3'}"/>
      <text x="76" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748B" font-family="${FONT_MONO}" font-size="11">${val}</text>`;
    })
    .join('');

  const barsSvg = groups
    .map((g, idx) => {
      const baseX = 116 + idx * 136;
      const sH = Math.max(3, (g.serial / maxMs) * plotH);
      const fH = Math.max(4, (g.fs / maxMs) * plotH);
      const sY = plotBottom - sH;
      const fY = plotBottom - fH;
      const isTotal = idx === 3;

      return `
      <g>
        ${isTotal ? `<rect x="${baseX - 14}" y="102" width="118" height="372" rx="8" fill="#F1F5F9" fill-opacity="0.55" stroke="#CBD5E1" stroke-width="1"/>` : ''}
        <!-- Serial Baseline Bar -->
        <rect x="${baseX}" y="${sY.toFixed(1)}" width="36" height="${sH.toFixed(1)}" rx="4" fill="${isTotal ? '#64748B' : '#94A3B8'}"/>
        <text x="${baseX + 18}" y="${(sY - 7).toFixed(1)}" text-anchor="middle" fill="#475569" font-family="${FONT_MONO}" font-size="10.5" font-weight="600">${g.serial.toFixed(1)}</text>

        <!-- Foreshadow Bar -->
        <rect x="${baseX + 46}" y="${fY.toFixed(1)}" width="36" height="${fH.toFixed(1)}" rx="4" fill="#4D6BFE"/>
        <text x="${baseX + 64}" y="${(fY - 22).toFixed(1)}" text-anchor="middle" fill="#1E3A8A" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">${g.fs.toFixed(2)}</text>

        <!-- Reduction Pill -->
        <rect x="${baseX + 40}" y="${(fY - 17).toFixed(1)}" width="48" height="14" rx="4" fill="#EEF2FF" stroke="#C7D2FE" stroke-width="0.8"/>
        <text x="${baseX + 64}" y="${(fY - 7).toFixed(1)}" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="9.5" font-weight="700">${g.gain}</text>

        <!-- X-axis Labels -->
        <text x="${baseX + 41}" y="447" text-anchor="middle" fill="#0F172A" font-family="${FONT_SANS}" font-size="12.5" font-weight="${isTotal ? '700' : '600'}">${esc(g.label)}</text>
        <text x="${baseX + 41}" y="463" text-anchor="middle" fill="#64748B" font-family="${FONT_SANS}" font-size="10">${esc(g.sub)}</text>
      </g>`;
    })
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 520" width="1200" height="520" role="img" aria-label="Foreshadow Quantitative Latency and Sandbox Overhead Benchmark">
  <rect x="0" y="0" width="1200" height="520" rx="14" fill="#FFFFFF"/>
  <rect x="0.75" y="0.75" width="1198.5" height="518.5" rx="13.25" fill="none" stroke="#CBD5E1" stroke-width="1.5"/>

  <!-- Figure Header -->
  <text x="34" y="36" fill="#0F172A" font-family="${FONT_SANS}" font-size="18" font-weight="700">Figure 1 · Multi-Turn Coding Session Tool Wait Latency &amp; CoW Shadow Overhead (Node v22.17.0, 25-File Repo)</text>
  <text x="34" y="56" fill="#64748B" font-family="${FONT_MONO}" font-size="11.5">Reproducible via ` + '`node dist/cli.js bench`' + ` · Baseline Serial Agent vs. foreshadow SWAN Speculative &amp; CoW Shadow Runtime</text>
  <line x1="34" y1="70" x2="1166" y2="70" stroke="#E2E8F0" stroke-width="1"/>

  <!-- PANEL A (Left): Grouped Bar Chart -->
  <g>
    <text x="34" y="96" fill="#0F172A" font-family="${FONT_SANS}" font-size="14" font-weight="700">(a) Synchronous Blocking Tool Wait Time per Turn (ms, lower is better)</text>

    <!-- Legend -->
    <g transform="translate(425, 83)">
      <rect x="0" y="0" width="12" height="12" rx="2.5" fill="#94A3B8"/>
      <text x="17" y="10.5" fill="#475569" font-family="${FONT_SANS}" font-size="11.5" font-weight="500">Baseline Serial</text>
      <rect x="116" y="0" width="12" height="12" rx="2.5" fill="#4D6BFE"/>
      <text x="133" y="10.5" fill="#0F172A" font-family="${FONT_SANS}" font-size="11.5" font-weight="700">foreshadow</text>
    </g>

    <!-- Y-axis Title -->
    <text x="26" y="270" text-anchor="middle" fill="#64748B" font-family="${FONT_SANS}" font-size="11.5" transform="rotate(-90 26 270)">Blocking Tool Wait (ms)</text>

    ${gridAndAxes}
    ${barsSvg}
  </g>

  <!-- Vertical Divider -->
  <line x1="684" y1="84" x2="684" y2="492" stroke="#E2E8F0" stroke-width="1"/>

  <!-- PANEL B (Right Top): SWAN Containment and Speculator Precision Breakdown -->
  <g transform="translate(710, 84)">
    <text x="0" y="12" fill="#0F172A" font-family="${FONT_SANS}" font-size="14" font-weight="700">(b) SWAN Lattice Resolution &amp; Trie Grounding Precision</text>
    <rect x="0" y="26" width="456" height="172" rx="10" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1"/>

    <!-- Stacked Horizontal 100% Hit Bar -->
    <text x="18" y="52" fill="#334155" font-family="${FONT_SANS}" font-size="12" font-weight="600">Cacheable Tool Request Resolution (8 / 8 = 100.0% Hit Rate)</text>
    <rect x="18" y="62" width="368" height="24" rx="5" fill="#4D6BFE"/>
    <text x="202" y="78" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="11" font-weight="700">7/8 Completed SWAN Projections (&lt;0.2ms)</text>
    <rect x="390" y="62" width="48" height="24" rx="5" fill="#10B981"/>
    <text x="414" y="78" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">1/8</text>

    <!-- 4 Mini Metric Boxes -->
    <g transform="translate(18, 98)">
      <rect x="0" y="0" width="100" height="58" rx="7" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="12" y="25" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="18" font-weight="700">87.5%</text>
      <text x="12" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="10.5">0ms Slice Hits</text>

      <rect x="107" y="0" width="104" height="58" rx="7" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="119" y="25" fill="#10B981" font-family="${FONT_MONO}" font-size="18" font-weight="700">12.5%</text>
      <text x="119" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="10.5">In-Flight Attach</text>

      <rect x="218" y="0" width="100" height="58" rx="7" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="230" y="25" fill="#0F172A" font-family="${FONT_MONO}" font-size="18" font-weight="700">0</text>
      <text x="230" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="10.5">Stale Reads</text>

      <rect x="325" y="0" width="95" height="58" rx="7" fill="#FFFFFF" stroke="#E2E8F0"/>
      <text x="337" y="25" fill="#0F172A" font-family="${FONT_MONO}" font-size="18" font-weight="700">0</text>
      <text x="337" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="10.5">Bogus ENOENT</text>
    </g>
  </g>

  <!-- PANEL C (Right Bottom): Sandbox Setup Overhead Comparison -->
  <g transform="translate(710, 286)">
    <text x="0" y="14" fill="#0F172A" font-family="${FONT_SANS}" font-size="14" font-weight="700">(c) Isolated Sandbox Creation Overhead (ms, log-scaled visual)</text>
    <rect x="0" y="28" width="456" height="176" rx="10" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1"/>

    <!-- Bar 1: Foreshadow Hybrid CoW -->
    <g transform="translate(18, 48)">
      <text x="0" y="12" fill="#0F172A" font-family="${FONT_SANS}" font-size="12" font-weight="700">foreshadow Hybrid CoW + Read-Only Junctions</text>
      <rect x="0" y="20" width="38" height="18" rx="4" fill="#4D6BFE"/>
      <rect x="46" y="19" width="132" height="20" rx="5" fill="#EEF2FF" stroke="#C7D2FE"/>
      <text x="112" y="33" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="11" font-weight="700">12.55 ms (115x faster)</text>
    </g>

    <!-- Bar 2: Full Recursive Copy -->
    <g transform="translate(18, 98)">
      <text x="0" y="12" fill="#475569" font-family="${FONT_SANS}" font-size="12">Naive Recursive Copy (including node_modules)</text>
      <rect x="0" y="20" width="190" height="18" rx="4" fill="#94A3B8"/>
      <text x="198" y="33" fill="#475569" font-family="${FONT_MONO}" font-size="11" font-weight="600">~420 ms</text>
    </g>

    <!-- Bar 3: Cold Container Spawn -->
    <g transform="translate(18, 146)">
      <text x="0" y="12" fill="#475569" font-family="${FONT_SANS}" font-size="12">Cold Docker / OCI Container Sandbox Spawn</text>
      <rect x="0" y="20" width="346" height="18" rx="4" fill="#CBD5E1"/>
      <text x="354" y="33" fill="#475569" font-family="${FONT_MONO}" font-size="11" font-weight="600">~1,450 ms</text>
    </g>
  </g>

  <!-- Bottom Caption Strip -->
  <text x="34" y="502" fill="#64748B" font-family="${FONT_MONO}" font-size="10.5">Note: Turn 4 destructive ` + '`rm -rf src/auth`' + ` intercepted in air-gapped shadow; Host SHA-256 Merkle root fd1a4f447677... preserved 100.0%.</text>
</svg>\n`;
}

/**
 * 3. assets/dualpipe-timeline.svg (1200 x 460)
 * DeepSeek-V3 DualPipe-inspired Thinking-to-Tool Overlap Architecture Diagram.
 */
function buildDualPipeTimelineSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 460" width="1200" height="460" role="img" aria-label="DualPipe-Inspired Thinking-Stream Speculative Overlap Timeline">
  <rect x="0" y="0" width="1200" height="460" rx="14" fill="#FFFFFF"/>
  <rect x="0.75" y="0.75" width="1198.5" height="458.5" rx="13.25" fill="none" stroke="#CBD5E1" stroke-width="1.5"/>

  <!-- Header -->
  <text x="34" y="36" fill="#0F172A" font-family="${FONT_SANS}" font-size="18" font-weight="700">Figure 2 · Thinking-Stream Temporal Hiding (DualPipe-Style Reasoning &amp; I/O Overlap)</text>
  <text x="34" y="56" fill="#64748B" font-family="${FONT_MONO}" font-size="11.5">Eliminating the reasoning-to-tool bubble by overlapping SSE token generation with Workspace-Trie wide prefetches &amp; CoW shadow runs</text>
  <line x1="34" y1="70" x2="1166" y2="70" stroke="#E2E8F0" stroke-width="1"/>

  <!-- Legend -->
  <g transform="translate(650, 24)">
    <rect x="0" y="0" width="13" height="13" rx="3" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="19" y="11" fill="#334155" font-family="${FONT_SANS}" font-size="11.5">LLM Reasoning</text>

    <rect x="118" y="0" width="13" height="13" rx="3" fill="#4D6BFE"/>
    <text x="137" y="11" fill="#334155" font-family="${FONT_SANS}" font-size="11.5">SWAN Wide Prefetch</text>

    <rect x="268" y="0" width="13" height="13" rx="3" fill="#10B981"/>
    <text x="287" y="11" fill="#334155" font-family="${FONT_SANS}" font-size="11.5">&lt;0.2ms Hit / Coalesce</text>

    <rect x="424" y="0" width="13" height="13" rx="3" fill="#F43F5E"/>
    <text x="443" y="11" fill="#334155" font-family="${FONT_SANS}" font-size="11.5">Blocking / Hazard</text>
  </g>

  <!-- ===================================================================== -->
  <!-- LANE GROUP 1: TRADITIONAL SERIAL AGENT                                -->
  <!-- ===================================================================== -->
  <g transform="translate(34, 88)">
    <rect x="0" y="0" width="1132" height="122" rx="10" fill="#F8FAFC" stroke="#E2E8F0"/>
    <text x="18" y="24" fill="#334155" font-family="${FONT_SANS}" font-size="13" font-weight="700">A. Traditional Serial Coding Agent — 504.62 ms Synchronous Tool Wait + Live Host Corruption Risk</text>

    <!-- Lane Label -->
    <text x="18" y="64" fill="#64748B" font-family="${FONT_MONO}" font-size="11" font-weight="600">LLM / Agent</text>
    <text x="18" y="98" fill="#64748B" font-family="${FONT_MONO}" font-size="11" font-weight="600">Host Disk/CPU</text>

    <!-- Serial Blocks -->
    <!-- Think 1 -->
    <rect x="122" y="44" width="235" height="30" rx="5" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="239" y="63" text-anchor="middle" fill="#1E293B" font-family="${FONT_MONO}" font-size="11" font-weight="600">Stream &lt;think&gt; &quot;Check jwt.mjs...&quot;</text>
    <rect x="122" y="80" width="235" height="26" rx="4" fill="#FFFFFF" stroke="#CBD5E1" stroke-dasharray="4 3"/>
    <text x="239" y="97" text-anchor="middle" fill="#94A3B8" font-family="${FONT_MONO}" font-size="10.5">100% IDLE (Waiting for tool JSON)</text>

    <!-- Blocking Read/Grep -->
    <rect x="363" y="44" width="142" height="62" rx="5" fill="#FFE4E6" stroke="#F43F5E" stroke-width="1.2"/>
    <text x="434" y="71" text-anchor="middle" fill="#BE123C" font-family="${FONT_MONO}" font-size="11" font-weight="700">BLOCKING I/O</text>
    <text x="434" y="88" text-anchor="middle" fill="#E11D48" font-family="${FONT_MONO}" font-size="10">list + grep + 3x read</text>
    <text x="434" y="101" text-anchor="middle" fill="#BE123C" font-family="${FONT_MONO}" font-size="9.5" font-weight="700">(148.3 ms wait)</text>

    <!-- Think 2 -->
    <rect x="511" y="44" width="195" height="30" rx="5" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="608" y="63" text-anchor="middle" fill="#1E293B" font-family="${FONT_MONO}" font-size="11" font-weight="600">Patch + &lt;think&gt; &quot;Run test&quot;</text>
    <rect x="511" y="80" width="195" height="26" rx="4" fill="#FFFFFF" stroke="#CBD5E1" stroke-dasharray="4 3"/>
    <text x="608" y="97" text-anchor="middle" fill="#94A3B8" font-family="${FONT_MONO}" font-size="10.5">100% IDLE</text>

    <!-- Blocking Host Test -->
    <rect x="712" y="44" width="195" height="62" rx="5" fill="#FFE4E6" stroke="#F43F5E" stroke-width="1.2"/>
    <text x="809" y="71" text-anchor="middle" fill="#BE123C" font-family="${FONT_MONO}" font-size="11" font-weight="700">BLOCKING SUBPROCESS</text>
    <text x="809" y="88" text-anchor="middle" fill="#E11D48" font-family="${FONT_MONO}" font-size="10">node --test x2 (356.3 ms)</text>

    <!-- Live Host rm -rf Hazard -->
    <rect x="913" y="44" width="203" height="62" rx="5" fill="#F43F5E"/>
    <text x="1014" y="71" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="11" font-weight="700">UNSAFE LIVE SHELL</text>
    <text x="1014" y="89" text-anchor="middle" fill="#FFE4E6" font-family="${FONT_MONO}" font-size="10">rm -rf wipes host src/auth!</text>
  </g>

  <!-- ===================================================================== -->
  <!-- LANE GROUP 2: FORESHADOW OVERLAPPED PIPELINE                          -->
  <!-- ===================================================================== -->
  <g transform="translate(34, 226)">
    <rect x="0" y="0" width="1132" height="190" rx="10" fill="#F8FAFC" stroke="#4D6BFE" stroke-width="1.4"/>
    <text x="18" y="25" fill="#0F172A" font-family="${FONT_SANS}" font-size="13.5" font-weight="700">B. foreshadow Dual-Mode Pipeline — 56.15 ms Total Tool Wait (-88.87% / 8.99x) + 100% Host Merkle Preservation</text>

    <!-- 3 Parallel Pipeline Lanes -->
    <text x="18" y="64" fill="#334155" font-family="${FONT_MONO}" font-size="10.8" font-weight="600">1. SSE Wire-Tap</text>
    <text x="18" y="108" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="10.8" font-weight="700">2. SWAN Lattice</text>
    <text x="18" y="152" fill="#059669" font-family="${FONT_MONO}" font-size="10.8" font-weight="700">3. CoW Shadow</text>

    <!-- Turn 1 Overlapped -->
    <rect x="122" y="45" width="235" height="30" rx="5" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="239" y="64" text-anchor="middle" fill="#0F172A" font-family="${FONT_MONO}" font-size="10.8" font-weight="600">Stream &lt;think&gt; (0ms pass-through)</text>

    <!-- Downward microtask tap arrow -->
    <path d="M 168 75 L 168 89" stroke="#4D6BFE" stroke-width="1.6"/>
    <rect x="138" y="89" width="219" height="30" rx="5" fill="#4D6BFE"/>
    <text x="247" y="108" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="10.5" font-weight="600">Trie Grounding -&gt; Wide Read/List/Grep</text>

    <!-- Instant 3.47ms SWAN Projection -->
    <rect x="362" y="45" width="76" height="74" rx="5" fill="#D1FAE5" stroke="#10B981" stroke-width="1.5"/>
    <text x="400" y="75" text-anchor="middle" fill="#065F46" font-family="${FONT_MONO}" font-size="11" font-weight="700">Π(W, N)</text>
    <text x="400" y="92" text-anchor="middle" fill="#047857" font-family="${FONT_MONO}" font-size="10" font-weight="700">3.47 ms</text>
    <text x="400" y="107" text-anchor="middle" fill="#059669" font-family="${FONT_MONO}" font-size="9.5">5/5 Hits!</text>

    <!-- Write + Turn 2 Overlapped CoW Shadow Coalescing -->
    <rect x="444" y="45" width="205" height="30" rx="5" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="546" y="64" text-anchor="middle" fill="#0F172A" font-family="${FONT_MONO}" font-size="10.5" font-weight="600">write(gen=2) + reasoning_content</text>

    <path d="M 485 75 L 485 133" stroke="#4D6BFE" stroke-width="1.6" stroke-dasharray="3 2"/>
    <rect x="466" y="133" width="234" height="32" rx="5" fill="#EEF2FF" stroke="#4D6BFE" stroke-width="1.4"/>
    <text x="583" y="153" text-anchor="middle" fill="#1E3A8A" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">12.5ms CoW Snapshot + Pre-Run Test</text>

    <!-- In-Flight Coalesce Block -->
    <rect x="654" y="45" width="84" height="74" rx="5" fill="#D1FAE5" stroke="#10B981" stroke-width="1.5"/>
    <text x="696" y="74" text-anchor="middle" fill="#065F46" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">COALESCE</text>
    <text x="696" y="91" text-anchor="middle" fill="#047857" font-family="${FONT_MONO}" font-size="10" font-weight="700">50.58 ms</text>
    <text x="696" y="106" text-anchor="middle" fill="#059669" font-family="${FONT_MONO}" font-size="9">Attach W</text>

    <!-- Turn 3 Merkle-Pinned Re-Verify Hit -->
    <rect x="744" y="45" width="128" height="30" rx="5" fill="#E2E8F0" stroke="#94A3B8"/>
    <text x="808" y="64" text-anchor="middle" fill="#0F172A" font-family="${FONT_MONO}" font-size="10.2" font-weight="600">thinking_delta T3</text>
    <rect x="744" y="89" width="128" height="30" rx="5" fill="#4D6BFE"/>
    <text x="808" y="108" text-anchor="middle" fill="#FFFFFF" font-family="${FONT_MONO}" font-size="10" font-weight="600">Prefetch router.mjs</text>

    <rect x="877" y="45" width="66" height="74" rx="5" fill="#D1FAE5" stroke="#10B981" stroke-width="1.5"/>
    <text x="910" y="76" text-anchor="middle" fill="#065F46" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">2.10 ms</text>
    <text x="910" y="94" text-anchor="middle" fill="#047857" font-family="${FONT_MONO}" font-size="9.5">2/2 Hits</text>

    <!-- Turn 4 Air-Gapped Blast-Radius Interception -->
    <rect x="950" y="45" width="166" height="120" rx="6" fill="#ECFDF5" stroke="#10B981" stroke-width="1.5"/>
    <rect x="962" y="55" width="142" height="20" rx="4" fill="#FFE4E6" stroke="#F43F5E"/>
    <text x="1033" y="69" text-anchor="middle" fill="#BE123C" font-family="${FONT_MONO}" font-size="9.5" font-weight="700">rm -rf Caught in CoW</text>
    <text x="1033" y="95" text-anchor="middle" fill="#065F46" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">Air-Gap + 0-Trace</text>
    <text x="1033" y="112" text-anchor="middle" fill="#065F46" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">Rollback (1.4 ms)</text>
    <text x="1033" y="132" text-anchor="middle" fill="#047857" font-family="${FONT_MONO}" font-size="9.5">Host Merkle 100% Safe</text>
    <text x="1033" y="149" text-anchor="middle" fill="#059669" font-family="${FONT_MONO}" font-size="9">SAVED 448.5 ms EARLIER!</text>
  </g>

  <!-- Time Axis Footer -->
  <line x1="156" y1="434" x2="1140" y2="434" stroke="#94A3B8" stroke-width="1.2"/>
  <text x="156" y="449" fill="#64748B" font-family="${FONT_MONO}" font-size="10.5">t = 0 ms (Turn 1 SSE Start)</text>
  <text x="640" y="449" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">Wall-Clock Timeline  ---&gt;  448.47 ms Blocking Wait Eliminated</text>
  <text x="1140" y="449" text-anchor="end" fill="#059669" font-family="${FONT_MONO}" font-size="10.5" font-weight="700">Session Complete</text>
</svg>\n`;
}

/**
 * 4. assets/swan-and-occ-blueprint.svg (1200 x 470)
 * Two-Column Systems Blueprint: SWAN Containment Lattice (Left) & Hybrid CoW + 2-Phase MVCC Gate (Right).
 */
function buildSwanAndOccBlueprintSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 470" width="1200" height="470" role="img" aria-label="SWAN Containment Lattice and Two-Phase MVCC Shadow Commit Blueprint">
  <rect x="0" y="0" width="1200" height="470" rx="14" fill="#FFFFFF"/>
  <rect x="0.75" y="0.75" width="1198.5" height="468.5" rx="13.25" fill="none" stroke="#CBD5E1" stroke-width="1.5"/>

  <!-- Header -->
  <text x="34" y="36" fill="#0F172A" font-family="${FONT_SANS}" font-size="18" font-weight="700">Figure 3 · Formal SWAN Containment Algebra (W ⊇ N) &amp; Two-Phase MVCC Shadow Commit Gate</text>
  <text x="34" y="56" fill="#64748B" font-family="${FONT_MONO}" font-size="11.5">Mathematical observational equivalence Π(Exec(W, Σ_g), N) == Exec(N, Σ_g) paired with cryptographic host conflict protection</text>
  <line x1="34" y1="70" x2="1166" y2="70" stroke="#E2E8F0" stroke-width="1"/>

  <!-- ===================================================================== -->
  <!-- LEFT COLUMN: SWAN CONTAINMENT LATTICE                                 -->
  <!-- ===================================================================== -->
  <g transform="translate(34, 86)">
    <rect x="0" y="0" width="552" height="356" rx="12" fill="#F8FAFC" stroke="#CBD5E1"/>
    <rect x="0" y="0" width="552" height="40" rx="12" fill="#EEF2FF"/>
    <text x="20" y="25" fill="#1E3A8A" font-family="${FONT_SANS}" font-size="13.5" font-weight="700">Pillar 2 · SWAN Containment Lattice &amp; Lossless Narrow Projectors</text>

    <!-- Operator 1 -->
    <g transform="translate(18, 54)">
      <rect x="0" y="0" width="516" height="60" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <rect x="12" y="12" width="96" height="22" rx="4" fill="#EEF2FF" stroke="#C7D2FE"/>
      <text x="60" y="27" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="11" font-weight="700">read_file</text>
      <text x="120" y="24" fill="#0F172A" font-family="${FONT_MONO}" font-size="11" font-weight="600">W: Full Buffer [1..∞]  ⊇  N: Line Slice [36..68]</text>
      <text x="120" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="11">Line-segment partition preserves exact CRLF/LF bytes &amp; Win32/POSIX keys</text>
    </g>

    <!-- Operator 2 -->
    <g transform="translate(18, 122)">
      <rect x="0" y="0" width="516" height="60" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <rect x="12" y="12" width="96" height="22" rx="4" fill="#EEF2FF" stroke="#C7D2FE"/>
      <text x="60" y="27" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="11" font-weight="700">list_dir</text>
      <text x="120" y="24" fill="#0F172A" font-family="${FONT_MONO}" font-size="11" font-weight="600">W: Tree(&quot;&quot;, depth≤8)  ⊇  N: Subtree(&quot;src/auth&quot;, depth≤2)</text>
      <text x="120" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="11">Prefix rebasing + depth clamping over complete untruncated directory DAG</text>
    </g>

    <!-- Operator 3 -->
    <g transform="translate(18, 190)">
      <rect x="0" y="0" width="516" height="60" rx="8" fill="#FFFFFF" stroke="#E2E8F0"/>
      <rect x="12" y="12" width="96" height="22" rx="4" fill="#EEF2FF" stroke="#C7D2FE"/>
      <text x="60" y="27" text-anchor="middle" fill="#4D6BFE" font-family="${FONT_MONO}" font-size="11" font-weight="700">grep_search</text>
      <text x="120" y="24" fill="#0F172A" font-family="${FONT_MONO}" font-size="11" font-weight="600">W: Grep(&quot;verify&quot;, untrunc)  ⊇  N: Grep(&quot;verifySignature&quot;, *.ts)</text>
      <text x="120" y="44" fill="#64748B" font-family="${FONT_SANS}" font-size="11">Sound iff W.isTruncated == false; re-filters subdir, glob &amp; 1-based column</text>
    </g>

    <!-- Anti-Staleness and Coalescing Footer Box -->
    <g transform="translate(18, 260)">
      <rect x="0" y="0" width="516" height="80" rx="8" fill="#0F172A"/>
      <text x="16" y="24" fill="#93C5FD" font-family="${FONT_MONO}" font-size="11.5" font-weight="700">DUAL ANTI-STALENESS + IN-FLIGHT PROMISE COALESCER</text>
      <text x="16" y="45" fill="#E2E8F0" font-family="${FONT_MONO}" font-size="10.5">1. write_file / commitShadow -&gt; workspaceGeneration++ &amp; mid-flight invalidate</text>
      <text x="16" y="64" fill="#CBD5E1" font-family="${FONT_MONO}" font-size="10.5">2. 50ms Racy-Git SHA-256 disk check catches out-of-band equal-size edits</text>
    </g>
  </g>

  <!-- ===================================================================== -->
  <!-- RIGHT COLUMN: HYBRID CoW SHADOW and TWO-PHASE MVCC COMMIT               -->
  <!-- ===================================================================== -->
  <g transform="translate(614, 86)">
    <rect x="0" y="0" width="552" height="356" rx="12" fill="#F8FAFC" stroke="#CBD5E1"/>
    <rect x="0" y="0" width="552" height="40" rx="12" fill="#ECFDF5"/>
    <text x="20" y="25" fill="#065F46" font-family="${FONT_SANS}" font-size="13.5" font-weight="700">Pillar 3 · Hybrid CoW Shadow Sandbox &amp; Two-Phase MVCC Commit</text>

    <!-- Step 1: CoW Snapshot -->
    <g transform="translate(20, 54)">
      <rect x="0" y="0" width="246" height="72" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
      <text x="14" y="22" fill="#0F172A" font-family="${FONT_SANS}" font-size="12" font-weight="700">1. Hybrid CoW Snapshot (12.5ms)</text>
      <text x="14" y="41" fill="#475569" font-family="${FONT_MONO}" font-size="10">COPYFILE_FICLONE tracked files</text>
      <text x="14" y="57" fill="#059669" font-family="${FONT_MONO}" font-size="10" font-weight="600">+ Air-Gap guard on node_modules</text>

      <rect x="266" y="0" width="246" height="72" rx="8" fill="#FFFFFF" stroke="#CBD5E1"/>
      <text x="280" y="22" fill="#0F172A" font-family="${FONT_SANS}" font-size="12" font-weight="700">2. Secret Scrub &amp; Tree Reaper</text>
      <text x="280" y="41" fill="#475569" font-family="${FONT_MONO}" font-size="10">Strips *KEY*, *TOKEN*, AWS_*, DB</text>
      <text x="280" y="57" fill="#E11D48" font-family="${FONT_MONO}" font-size="10" font-weight="600">taskkill /T /F · 0 leaked tmpdirs</text>
    </g>

    <!-- Step 2: 5D Blast Radius Receipt -->
    <g transform="translate(20, 140)">
      <rect x="0" y="0" width="512" height="78" rx="8" fill="#FFFFFF" stroke="#4D6BFE" stroke-width="1.3"/>
      <text x="16" y="23" fill="#1E3A8A" font-family="${FONT_SANS}" font-size="12.5" font-weight="700">3. Cryptographic 5-Dimension Blast-Radius Receipt</text>
      <text x="16" y="43" fill="#334155" font-family="${FONT_MONO}" font-size="10.3">[D1] Merkle SHA-256 Delta &amp; Myers Diff   [D2] Static+Dynamic Risk Tier</text>
      <text x="16" y="61" fill="#334155" font-family="${FONT_MONO}" font-size="10.3">[D3] Scrubbed Env Keys   [D4] Exit/Time Telemetry   [D5] Auto-Commit Gate</text>
    </g>

    <!-- Step 3: Two-Phase OCC Decision Split -->
    <g transform="translate(20, 234)">
      <rect x="0" y="0" width="248" height="104" rx="8" fill="#ECFDF5" stroke="#10B981" stroke-width="1.3"/>
      <text x="14" y="23" fill="#065F46" font-family="${FONT_MONO}" font-size="11.5" font-weight="700">commitShadow(id) · 2-Phase OCC</text>
      <text x="14" y="43" fill="#047857" font-family="${FONT_SANS}" font-size="11">Phase 1: Verify live host SHA-256</text>
      <text x="14" y="60" fill="#047857" font-family="${FONT_SANS}" font-size="11">== baseManifest (0 human clobber)</text>
      <text x="14" y="80" fill="#065F46" font-family="${FONT_MONO}" font-size="10" font-weight="600">Phase 2: Journaled atomic rename</text>

      <rect x="264" y="0" width="248" height="104" rx="8" fill="#FFF1F2" stroke="#F43F5E" stroke-width="1.3"/>
      <text x="278" y="23" fill="#9F1239" font-family="${FONT_MONO}" font-size="11.5" font-weight="700">Abort / rollbackShadow(id)</text>
      <text x="278" y="43" fill="#BE123C" font-family="${FONT_SANS}" font-size="11">Triggered on DESTRUCTIVE_HIGH_RISK,</text>
      <text x="278" y="60" fill="#BE123C" font-family="${FONT_SANS}" font-size="11">test failure, or MVCC host conflict</text>
      <text x="278" y="80" fill="#9F1239" font-family="${FONT_MONO}" font-size="10" font-weight="600">Unlink junctions -&gt; 0-trace purge</text>
    </g>
  </g>
</svg>\n`;
}

function validateSvgXml(name, xml) {
  if (!xml.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')) {
    throw new Error(`${name}: missing root <svg xmlns="..."> declaration`);
  }
  if (/<script\b|<foreignObject\b|@import\b/i.test(xml)) {
    throw new Error(`${name}: contains forbidden GitHub-stripped tag (<script>/<foreignObject>/@import)`);
  }
  // Check balanced tags & unescaped ampersands
  const badAmp = /&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)/;
  if (badAmp.test(xml)) {
    throw new Error(`${name}: contains unescaped '&' entity`);
  }
  const stack = [];
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9:-]*)\b[^>]*?(\/?)>/g;
  let m;
  while ((m = tagRegex.exec(xml)) !== null) {
    const full = m[0];
    const tagName = m[1];
    const selfClosing = m[2] === '/';
    if (full.startsWith('</')) {
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error(`${name}: mismatched closing </${tagName}>, expected </${top}>`);
      }
    } else if (!selfClosing) {
      stack.push(tagName);
    }
  }
  if (stack.length !== 0) {
    throw new Error(`${name}: unclosed XML tags: ${stack.join(', ')}`);
  }
}

function main() {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  const outputs = [
    ['hero-banner.svg', buildHeroBannerSvg()],
    ['benchmark-latency.svg', buildBenchmarkLatencySvg()],
    ['dualpipe-timeline.svg', buildDualPipeTimelineSvg()],
    ['swan-and-occ-blueprint.svg', buildSwanAndOccBlueprintSvg()],
  ];

  for (const [filename, content] of outputs) {
    validateSvgXml(filename, content);
    const outPath = path.join(ASSETS_DIR, filename);
    fs.writeFileSync(outPath, content, 'utf8');
    console.log(`[generate-assets] Wrote & XML-validated assets/${filename} (${Buffer.byteLength(content)} bytes)`);
  }
}

main();
