// Writes the contact sheet: one HTML page with every screenshot of a run,
// screens down the side and viewports across, so a reviewer sees all of it
// at once. The page loads the PNG files that sit next to it.
"use strict";
const fs = require("fs");
const path = require("path");

function esc(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}

function cell(record) {
  if (!record) {
    return '<td class="none">not run</td>';
  }
  const failed = record.checks.filter((c) => !c.ok);
  const shots = record.shots
    .map((s) => `<figure><a href="${esc(s.file)}"><img loading="lazy" src="${esc(s.file)}" alt="${esc(s.label)}"></a><figcaption>${esc(s.label)}</figcaption></figure>`)
    .join("");
  const pace = record.frameMs === null ? "" : `, <b class="pace">${record.frameMs.toFixed(0)} ms/frame</b> (${(1000 / Math.max(record.frameMs, 1)).toFixed(1)} fps)`;
  const checks = record.checks.map((c) => `<li class="${c.ok ? "ok" : "bad"}">${esc(c.name)}${!c.ok && c.detail ? `<br><code>${esc(c.detail)}</code>` : ""}</li>`).join("");
  const notes = record.notes.map((n) => `<p class="note">${esc(n)}</p>`).join("");
  return `<td class="${record.ok ? "pass" : "fail"}">
    <div class="head"><b>${record.ok ? "PASS" : "FAIL"}</b> ${esc(record.info || "")}
      <span>${record.frames} frames in ${record.seconds.toFixed(0)} s${pace}${record.play ? ", " + esc(record.play) : ""}</span></div>
    <div class="shots">${shots}</div>${notes}
    <details${failed.length ? " open" : ""}><summary>${record.checks.length - failed.length} of ${record.checks.length} checks passed</summary><ul>${checks}</ul></details>
  </td>`;
}

function writeReport(dir, summary) {
  const screens = [];
  for (const r of summary.records) {
    if (!screens.includes(r.screen)) {
      screens.push(r.screen);
    }
  }
  const failed = summary.records.filter((r) => !r.ok);
  const head = summary.viewports.map((v) => `<th>${esc(v.name)}<br><small>${v.width}x${v.height} @${v.dpr}x, ${v.touch ? "touch" : "mouse and keys"}</small></th>`).join("");
  const rows = screens
    .map((screen) => {
      const cells = summary.viewports.map((v) => cell(summary.records.find((r) => r.screen === screen && r.viewport === v.name))).join("");
      return `<tr><th class="side">${esc(screen)}</th>${cells}</tr>`;
    })
    .join("\n");
  const failures = failed
    .map((r) => `<li><b>${esc(r.viewport)} / ${esc(r.screen)}</b><ul>${r.checks.filter((c) => !c.ok).map((c) => `<li>${esc(c.name)}${c.detail ? `: <code>${esc(c.detail)}</code>` : ""}</li>`).join("")}</ul></li>`)
    .join("");
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Neon Arcade browser check: ${summary.ok ? "passed" : "FAILED"}</title>
<style>
  body { margin: 16px; background: #14131c; color: #e6e6f0; font: 14px/1.4 system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .verdict { display: inline-block; padding: 2px 10px; border-radius: 4px; color: #fff; }
  .verdict.pass { background: #1c7c3c; } .verdict.fail { background: #b3261e; }
  p.meta { color: #a5a5ba; margin: 4px 0 12px; }
  .failures { border: 1px solid #b3261e; border-radius: 6px; padding: 8px 12px; margin-bottom: 12px; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid #33324a; padding: 8px; vertical-align: top; text-align: left; }
  th small { color: #a5a5ba; font-weight: normal; }
  th.side { white-space: nowrap; }
  td.pass { background: #171f1c; } td.fail { background: #2a1616; } td.none { color: #77778a; }
  .head b { margin-right: 6px; } .head b.pace { color: #e6e6f0; margin: 0; } td.pass .head b { color: #5fd38a; } td.fail .head b { color: #ff7b72; }
  .head span { display: block; color: #a5a5ba; font-size: 12px; }
  .shots { display: flex; gap: 8px; margin: 6px 0; align-items: flex-start; }
  figure { margin: 0; } figcaption { font-size: 11px; color: #a5a5ba; max-width: 220px; }
  img { display: block; max-width: 220px; max-height: 240px; border: 1px solid #44435e; }
  ul { margin: 4px 0; padding-left: 18px; } li.ok { color: #9fd8b3; } li.bad { color: #ff9a92; }
  code { color: #ffd7a8; white-space: pre-wrap; word-break: break-word; } summary { cursor: pointer; color: #a5a5ba; }
  .note { color: #e8c468; margin: 4px 0; font-size: 12px; }
</style>
</head>
<body>
<h1>Neon Arcade browser check <span class="verdict ${summary.ok ? "pass" : "fail"}">${summary.ok ? "PASSED" : "FAILED"}</span></h1>
<p class="meta">${summary.records.length - failed.length} of ${summary.records.length} screens passed in ${summary.seconds.toFixed(0)} s. Seed ${summary.seed}. Chromium flags: ${esc(summary.chromium) || "none"}. Click a picture for full size.</p>
<p class="meta">wasm: ${summary.wasmBytes.toLocaleString("en-US")} bytes${summary.wasmBudgetBytes ? `, ${Math.round((summary.wasmBytes * 100) / summary.wasmBudgetBytes)}% of the ${summary.wasmBudgetBytes.toLocaleString("en-US")} byte budget` : ""}. Frame times are wall-clock per frame with these Chromium flags; under the software renderer they say how heavy a screen is to draw, not how it runs on a device.</p>
${failed.length ? `<div class="failures"><b>Failures</b><ul>${failures}</ul></div>` : ""}
<table>
<tr><th></th>${head}</tr>
${rows}
</table>
</body>
</html>
`;
  const file = path.join(dir, "index.html");
  fs.writeFileSync(file, html);
  return file;
}

function printRecord(record) {
  console.log(`${record.ok ? "PASS" : "FAIL"}  ${record.viewport} / ${record.screen}  (${record.seconds.toFixed(0)} s)`);
  for (const n of record.notes) console.log(`      - ${n}`);
  for (const i of record.issues) console.log(`      x ${i.kind}: ${i.text}`);
  for (const c of record.checks.filter((c) => !c.ok)) console.log(`      x ${c.name}${c.detail ? ": " + c.detail : ""}`);
}

module.exports = { writeReport, printRecord };
