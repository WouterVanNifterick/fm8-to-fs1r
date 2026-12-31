// FM8 to FS1R, by Wouter van Nifterick
/** The page with the numbers. It asks for the key once and keeps it in that browser. */
export const PAGE = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FM8 to FS1R: numbers</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#1c2426;color:#e9f1f1;font:500 16px/1.45 "Segoe UI",system-ui,sans-serif}
main{max-width:980px;margin:0 auto;padding:28px 20px 60px;display:grid;gap:22px}
h1{margin:0;font-size:24px}h2{margin:0;font-size:17px}h1+p,.quiet{margin:0;color:#a9babc}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:end;justify-content:space-between}
nav{display:flex;gap:4px;padding:4px;border-radius:9px;background:#0f1516}
button{font:inherit;font-weight:650;color:#c9d6d7;background:none;border:0;border-radius:6px;padding:6px 12px;cursor:pointer}
button[aria-pressed=true]{background:#8fe0ab;color:#10231a}button:focus-visible,input:focus-visible{outline:2px solid #8fe0ab;outline-offset:2px}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.tile,.card{background:#263032;border:1px solid #36444770;border-radius:10px;padding:14px 16px;min-width:0}
.tile b{display:block;font-size:34px;line-height:1.15;font-weight:700}.tile span{color:#a9babc}
.card{display:grid;gap:10px}svg{display:block;width:100%;height:auto;overflow:visible}svg text{fill:#a9babc;font-size:12px}
.bar{fill:#4dab72}.day:hover .bar{fill:#8fe0ab}.grid{stroke:#3a484b}
table{border-collapse:collapse;width:100%}td,th{padding:6px 10px 6px 0;text-align:left;border-bottom:1px solid #36444799;font-weight:500}th{color:#a9babc}td+td,th+th{text-align:right;font-variant-numeric:tabular-nums}
.pairs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.pairs .card{align-content:start}.share span:nth-child(3n+2){text-align:right}.share{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px}.share span:nth-child(3n+2){font-variant-numeric:tabular-nums}.share i{grid-column:1/-1;height:6px;border-radius:3px;background:#1a2224;margin-bottom:8px;overflow:hidden}.share u{display:block;height:100%;border-radius:3px;background:#4dab72}.share small{color:#a9babc;font-size:14px;display:inline-block;width:46px;text-align:right}
.scroll{max-height:340px;overflow:auto}form{display:flex;flex-wrap:wrap;gap:8px}input{font:inherit;padding:8px 12px;border-radius:7px;border:1px solid #52666a;background:#0f1516;color:inherit;min-width:260px}form button{background:#8fe0ab;color:#10231a}
#tip{position:fixed;pointer-events:none;background:#0b1011;border:1px solid #4a5b5e;border-radius:7px;padding:5px 10px;font-size:14px;white-space:nowrap}[hidden]{display:none!important}
@media(max-width:700px){.pairs{grid-template-columns:minmax(0,1fr)}}@media(max-width:560px){.tile b{font-size:25px}.tile{padding:10px 12px}}
</style></head><body><main id="main"></main><div id="tip" hidden></div>
<script>
"use strict";
const main = document.getElementById("main"), tip = document.getElementById("tip");
const KEPT = "key";
let data = null, days = 30;
const make = (tag, set = {}, ...inside) => { const e = Object.assign(document.createElement(tag), set); e.append(...inside); return e; };
const draw = (tag, set, ...inside) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in set) e.setAttribute(k, set[k]); e.append(...inside); return e; };
const n = (x) => x.toLocaleString("en-US");
const nice = (day) => new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const back = (day, by) => new Date(Date.parse(day + "T12:00:00Z") - by * 864e5).toISOString().slice(0, 10);

function ask(wrong) {
  const input = make("input", { type: "password", placeholder: "Key", autocomplete: "current-password", ariaLabel: "Key" });
  const form = make("form", {}, input, make("button", { textContent: "Show the numbers" }));
  form.onsubmit = (event) => { event.preventDefault(); localStorage.setItem(KEPT, input.value.trim()); load(); };
  main.replaceChildren(make("h1", { textContent: "FM8 to FS1R" }), make("p", { className: "quiet", textContent: wrong ? "That key isn't right. Try again." : "Enter your key to see the numbers." }), form);
  input.focus();
}

async function load() {
  const key = localStorage.getItem(KEPT);
  if (!key) return ask(false);
  let answer;
  try { answer = await fetch("numbers", { headers: { authorization: "Bearer " + key } }); } catch { answer = null; }
  if (answer?.status === 401) { localStorage.removeItem(KEPT); return ask(true); }
  if (!answer?.ok) return main.replaceChildren(make("h1", { textContent: "FM8 to FS1R" }), make("p", { className: "quiet", textContent: "The numbers couldn't be read. Reload to try again." }));
  data = await answer.json();
  show();
}

function chart(title, list) {
  const [W, H, L, B] = [Math.max(260, main.clientWidth - 74), 170, 44, 22], most = Math.max(1, ...list.map((d) => d.value));
  const pow = 10 ** Math.floor(Math.log10(most)), top = Math.max(4, [1, 2, 4, 5, 10].map((f) => f * pow).find((t) => t >= most)), y = (v) => H - B - (v / top) * (H - B - 8), step = (W - L) / list.length;
  const svg = draw("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": title + " per day" });
  for (const v of [0, top / 2, top]) svg.append(draw("line", { x1: L, x2: W, y1: y(v), y2: y(v), class: "grid" }), draw("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, n(v)));
  const each = Math.max(1, Math.ceil(list.length / Math.max(3, Math.floor(W / 130)))), w = Math.min(38, Math.max(1.5, step - 2));
  list.forEach((d, i) => {
    const x = L + step * i, h = H - B - y(d.value), r = Math.min(4, w / 2, h), left = x + (step - w) / 2;
    const g = draw("g", { class: "day" }, draw("rect", { x, y: 0, width: step, height: H - B, fill: "transparent" }));
    if (h > 0) g.append(draw("path", { class: "bar", d: "M" + left + " " + (H - B) + "v" + (r - h) + "q0 " + -r + " " + r + " " + -r + "h" + (w - 2 * r) + "q" + r + " 0 " + r + " " + r + "v" + (h - r) + "z" }));
    g.onpointermove = (event) => { tip.textContent = nice(d.day) + ": " + n(d.value); tip.hidden = false; tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, event.clientX + 12) + "px"; tip.style.top = event.clientY - 40 + "px"; };
    g.onpointerleave = () => { tip.hidden = true; };
    svg.append(g);
    if ((list.length - 1 - i) % each === 0) svg.append(draw("text", { x: Math.min(W - 18, Math.max(L + 14, x + step / 2)), y: H - 5, "text-anchor": "middle" }, nice(d.day)));
  });
  return make("section", { className: "card" }, make("h2", { textContent: title }), svg);
}

const table = (heads, rows) => make("table", {}, make("thead", {}, make("tr", {}, ...heads.map((h) => make("th", { textContent: h })))), make("tbody", {}, ...rows.map((row) => make("tr", {}, ...row.map((cell) => make("td", { textContent: typeof cell === "number" ? n(cell) : cell }))))));

const LANDS = new Intl.DisplayNames(["en"], { type: "region" });
/** What each kind of total is called, how it is counted, and its words in order; without words the biggest comes first. */
const KINDS = [
  ["Countries", "country", "times", null],
  ["Devices", "device", "times", null],
  ["How often people come back", "visits", "times", [["first", "First visit"], ["2 to 5", "2nd to 5th visit"], ["more", "6th visit or later"]]],
  ["What they do, of all visits", "used", "times", [["played", "Play sounds on the page"], ["sent", "Send a sound to a real FS1R"]]],
  ["What they will use it for", "answer", "times", [["FS1R", "A real FS1R"], ["FSVR", "FSVR"], ["curious", "Just curious"], ["other", "Something else"]]],
  ["Presets added from", "place", "presets", [["factory", "FM8's factory folder"], ["own", "Their own FM8 folder"], ["folder", "Another folder"], ["files", "Chosen files"], ["drop", "Dropped on the page"]]],
  ["Presets added at a time", "batch", "times", [["1", "1"], ["2 to 10", "2 to 10"], ["11 to 100", "11 to 100"], ["more than 100", "More than 100"]]],
  ["Quality", "quality", "presets", [["best", "Best"], ["quick", "Quick"]]],
  ["Presets that couldn't be converted", "failed", "presets", [["effect", "Effect for outside sound, or silent"], ["not FM8", "Not an FM8 preset"], ["FM7", "FM7 or SysEx file"], ["error", "Something went wrong"]]],
];
function shares([title, what, unit, words], picked) {
  const sum = new Map();
  for (const t of picked) if (t.what === what) sum.set(t.source, (sum.get(t.source) ?? 0) + t[unit]);
  const all = [...sum.values()].reduce((a, b) => a + b, 0);
  // Of all visits, how many did this: one may do both.
  const whole = what === "used" ? Math.max(all, picked.reduce((a, t) => a + (t.what === "visit" ? t.times : 0), 0)) : all;
  const nameOf = (source) => source === "" ? "Unknown" : what === "country" ? LANDS.of(source) : source;
  const rows = words ? words.map(([word, name]) => [name, sum.get(word) ?? 0]) : [...sum].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([source, value]) => [nameOf(source), value]);
  const list = rows.flatMap(([name, value]) => [make("span", { textContent: name }), make("span", {}, n(value), make("small", { textContent: Math.round((100 * value) / whole) + "%" })), make("i", {}, (() => { const u = make("u"); u.style.width = (100 * value) / whole + "%"; return u; })())]);
  return make("section", { className: "card" }, make("h2", { textContent: title }), all ? make("div", { className: "share" }, ...list) : make("p", { className: "quiet", textContent: "Nothing yet." }));
}

function show() {
  const { today, totals } = data, first = totals[0]?.day ?? today;
  const count = days || Math.max(7, Math.round((Date.parse(today) - Date.parse(first)) / 864e5) + 1);
  const list = Array.from({ length: count }, (_, i) => ({ day: back(today, count - 1 - i), visit: 0, converted: 0, downloaded: 0 }));
  const byDay = new Map(list.map((d) => [d.day, d])), from = new Map(), picked = [];
  for (const t of totals) {
    const d = byDay.get(t.day);
    if (!d) continue;
    picked.push(t);
    if (!(t.what in d)) continue;
    d[t.what] += t.what === "visit" ? t.times : t.presets;
    if (t.what === "visit") from.set(t.source || "Direct or unknown", (from.get(t.source || "Direct or unknown") ?? 0) + t.times);
  }
  const all = (what) => list.reduce((sum, d) => sum + d[what], 0);
  const nav = make("nav", {}, ...[[7, "Week"], [30, "Month"], [365, "Year"], [0, "All"]].map(([d, name]) => { const b = make("button", { textContent: name, onclick: () => { days = d; show(); } }); b.setAttribute("aria-pressed", String(d === days)); return b; }));
  const kinds = [["visit", "Visits"], ["converted", "Presets converted"], ["downloaded", "Presets downloaded"]];
  const sites = [...from].sort((a, b) => b[1] - a[1]);
  const used = list.filter((d) => d.visit || d.converted || d.downloaded).reverse();
  main.replaceChildren(
    make("header", {}, make("div", {}, make("h1", { textContent: "FM8 to FS1R" }), make("p", { textContent: nice(list[0].day) + " to today" })), nav),
    make("section", { className: "tiles" }, ...kinds.map(([what, name]) => make("div", { className: "tile" }, make("b", { textContent: n(all(what)) }), make("span", { textContent: name })))),
    ...kinds.map(([what, name]) => chart(name, list.map((d) => ({ day: d.day, value: d[what] })))),
    make("div", { className: "pairs" }, ...KINDS.map((kind) => shares(kind, picked))),
    make("section", { className: "card" }, make("h2", { textContent: "Sites visitors came from" }), sites.length ? table(["Site", "Visits"], sites) : make("p", { className: "quiet", textContent: "No visits yet." })),
    make("section", { className: "card" }, make("h2", { textContent: "Day by day" }), used.length ? make("div", { className: "scroll" }, table(["Day", "Visits", "Converted", "Downloaded"], used.map((d) => [nice(d.day), d.visit, d.converted, d.downloaded]))) : make("p", { className: "quiet", textContent: "Nothing yet." })),
  );
}
let width = innerWidth;
addEventListener("resize", () => { if (data && innerWidth !== width) { width = innerWidth; show(); } });
load();
</script></body></html>`;
