// PROTOTYPE (OPE-417 "Web viewer design"), round 2. Throwaway: three layout directions for the read-only Web viewer.
// Run `bun prototypes/web-viewer-design/build.ts`, then `node prototypes/web-viewer-design/render.mjs`.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { toQR } from "../../node_modules/toqr/dist/toqr.mjs";

const here = import.meta.dir;
const icons = `${import.meta.dir}/../../node_modules/lucide-react-native/dist/esm/icons/`;
const icon = (name: string, size = 18) => {
  const source = readFileSync(`${icons}${name}.js`, "utf8");
  const nodes = new Function(
    `return ${source.slice(source.indexOf("[", source.indexOf("createLucideIcon(")), source.lastIndexOf("]") + 1)}`,
  )() as [string, Record<string, string>][];
  const body = nodes
    .map(
      ([tag, attrs]) =>
        `<${tag} ${Object.entries(attrs)
          .filter(([k]) => k !== "key")
          .map(([k, v]) => `${k}="${v}"`)
          .join(" ")}/>`,
    )
    .join("");
  return `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
};
const iconButton = (name: string, label: string, cls = "") =>
  `<button class="ib ${cls}" aria-label="${label}">${icon(name)}</button>`;

type Person = {
  id: string;
  name: string;
  initials: string;
  color: string;
  status: string;
  tone: "live" | "normal" | "warn";
  age: string;
  battery: string;
  x: number;
  y: number;
  ring?: string;
};

const people: Person[] = [
  { id: "emma", name: "Emma", initials: "Em", color: "#E85D4C", status: "Updating live", tone: "live", age: "Now", battery: "46%", x: 46, y: 55 },
  { id: "you", name: "You", initials: "Sa", color: "#FF1464", status: "At Home", tone: "normal", age: "2 min", battery: "81%", x: 30, y: 27 },
  { id: "alice", name: "Alice", initials: "Al", color: "#2A9D8F", status: "At School", tone: "normal", age: "5 min", battery: "63%", x: 62, y: 41 },
  { id: "joe", name: "Grandad Joe", initials: "GJ", color: "#9B5DE5", status: "Phone may have run out", tone: "warn", age: "3 hr", battery: "2%", x: 78, y: 72 },
];
const [emma, you, alice, joe] = people as [Person, Person, Person, Person];

const places = [
  { emoji: "🏠", name: "Home", x: 30, y: 27 },
  { emoji: "🏫", name: "School", x: 62, y: 41 },
  { emoji: "💼", name: "Work", x: 84, y: 30 },
];

const mark = (size = 24) =>
  `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 40 40" role="img" aria-label="OpenBeacon"><circle cx="20" cy="20" r="18.5" fill="none" stroke="#FF1464" stroke-opacity=".3" stroke-width="2"/><circle cx="20" cy="20" r="12" fill="none" stroke="#FF1464" stroke-opacity=".6" stroke-width="2.5"/><circle cx="20" cy="20" r="6" fill="#FF1464"/></svg>`;

const avatar = (p: Person, size = 36) =>
  `<span class="av" style="width:${size}px;height:${size}px;background:${p.color};font-size:${Math.round(size * 0.38)}px${p.ring ? `;--ring:${p.ring}` : ""}">${p.initials}</span>`;

const nudge = (p: Person) => (p.id === "you" || p.id === "alice" ? { x: p.x + 2.2, y: p.y - 3.6 } : p);

const pin = (p: Person, extra = "", cls = "") => {
  const at = nudge(p);
  return `<div class="pin ${cls}" style="left:${at.x}%;top:${at.y}%">${avatar(p, 44)}${extra}</div>`;
};
const placePins = () => places.map((pl) => `<div class="place" style="left:${pl.x}%;top:${pl.y}%">${pl.emoji}</div>`).join("");

const points = "30,27 33,33 38,38 41,46 46,55 52,52 57,47 62,41";
const route = (color: string, pts = points) => `
  <svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${pts}" fill="none" stroke="#fff" stroke-width="8" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="4" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;

const mapControls = () =>
  `<div class="ctl">${iconButton("layers", "Map labels")}${iconButton("scan", "Show everyone")}<div class="zoom">${iconButton("plus", "Zoom in")}${iconButton("minus", "Zoom out")}</div></div>`;

const group = () => `<button class="group"><i style="background:#FF1464"></i>Family${icon("chevron-down", 16)}</button>`;
const sections = (current: string) =>
  ["Map", "Timeline", "Places", "History"].map((s) => `<a${s === current ? ' class="on" aria-current="page"' : ""}>${s}</a>`).join("");

const css = readFileSync(`${here}/mock.css`, "utf8");
const page = (theme: "light" | "dark", cls: string, body: string) =>
  `<!doctype html><html lang="en" class="${theme}"><meta charset="utf-8"><title>OpenBeacon</title><style>${css}</style><body class="${cls}">${body}</body></html>`;

const personRow = (p: Person, selected = false, more = "") =>
  `<li class="person${selected ? " on" : ""}">${avatar(p)}<div class="who"><b>${p.name}</b><span class="${p.tone}">${p.status}</span>${more}</div><div class="meta"><span>${p.age}</span><span class="${p.tone === "warn" ? "low" : ""}">${p.battery}</span></div></li>`;

const transport = () =>
  `${iconButton("skip-back", "Previous stop", "plain")}${iconButton("play", "Play", "play")}${iconButton("skip-forward", "Next stop", "plain")}`;

// ---------- 1 · Timetable: a column beside the map, the day set like a timetable ----------
const columnTop = (current: string) =>
  `<header>${mark()}${group()}${iconButton("settings", "Settings", "plain end")}</header><nav class="tabs">${sections(current)}</nav>`;

const one = {
  map: (theme: "light" | "dark") =>
    page(
      theme,
      "one desk",
      `<aside>${columnTop("Map")}<ul class="people">${personRow(emma, true, `<span class="facts">6 mph</span><a class="go">Today’s route</a>`)}${personRow(you)}${personRow(alice)}${personRow(joe)}</ul></aside>
       <main class="map">${placePins()}${pin(you)}${pin(alice)}${pin(joe)}${pin(emma, "", "sel")}${mapControls()}</main>`,
    ),
  timeline: (theme: "light" | "dark") =>
    page(
      theme,
      "one desk",
      `<aside>${columnTop("Timeline")}
        <div class="date">${iconButton("chevron-left", "Previous day", "plain")}<h1>Friday 27 November</h1>${iconButton("chevron-right", "Next day", "plain")}</div>
        <div class="choose"><button>Everyone</button>${[emma, you, alice, joe].map((p, i) => `<button class="${i === 0 ? "on" : ""}" aria-label="${p.name}">${avatar(p, 30)}</button>`).join("")}<b>Emma</b></div>
        <ol class="timetable">
          <li><time>00:00</time><i></i><b>🏠 Home</b><span>8 hr 12 min</span></li>
          <li class="move on"><time>08:12</time><i></i><b>Moving</b><span>24 min, 3.1 mi</span></li>
          <li><time>08:36</time><i></i><b>🏫 School</b><span>6 hr 44 min</span></li>
          <li class="move"><time>15:20</time><i></i><b>Moving</b><span>28 min, 3.4 mi</span></li>
          <li><time>15:48</time><i></i><b>🏠 Home</b><span>1 hr 56 min</span></li>
        </ol></aside>
       <main class="map">${route(emma.color)}<div class="place" style="left:30%;top:27%">🏠</div><div class="place" style="left:62%;top:41%">🏫</div>${pin(emma, "", "sel")}${mapControls()}
        <div class="strip">${transport()}<div class="clock"><b>08:24</b><span>14 mph</span></div><div class="track"><i style="left:0;width:34.2%"></i><s style="left:34.2%;width:1.6%"></s><i style="left:35.8%;width:28.1%"></i><s style="left:63.9%;width:2%"></s><i style="left:65.9%;width:8%"></i><u style="left:35%"></u></div></div>
       </main>`,
    ),
  phone: (theme: "light" | "dark") =>
    page(
      theme,
      "one phone",
      `<main class="map">${pin(you)}${pin(alice)}${pin(joe)}${pin(emma, "", "sel")}<div class="plate tl">${group()}</div>${mapControls()}</main>
       <section class="sheet"><ul class="people">${personRow(emma, true, `<span class="facts">6 mph</span><a class="go">Today’s route</a>`)}${personRow(you)}${personRow(alice)}</ul></section>
       <nav class="tabs bottom">${sections("Map")}<a>Settings</a></nav>`,
    ),
};

// ---------- 2 · Open map: nothing but the map, people labelled where they are ----------
const label = (p: Person) => `<span class="label"><b>${p.name}</b><span class="${p.tone}">${p.status === "Phone may have run out" ? "3 hr ago, 2%" : p.status}</span></span>`;
const popover = () =>
  `<div class="pop"><h2>Emma</h2><p class="live">Updating live</p><dl><div><dt>Speed</dt><dd>6 mph</dd></div><div><dt>Battery</dt><dd>46%</dd></div></dl><a class="go">Today’s route</a>${iconButton("x", "Close", "plain close")}</div>`;
const dock = (current: string, cls = "") => `<nav class="plate dock ${cls}">${sections(current)}${iconButton("settings", "Settings", "plain")}</nav>`;

const two = {
  map: (theme: "light" | "dark") =>
    page(
      theme,
      "two desk",
      `<main class="map">${placePins()}${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, popover(), "sel")}
        <div class="plate tl">${mark(22)}${group()}</div>${mapControls()}${dock("Map")}</main>`,
    ),
  timeline: (theme: "light" | "dark") =>
    page(
      theme,
      "two desk",
      `<main class="map">${route(emma.color)}<div class="place" style="left:30%;top:27%">🏠</div><div class="place" style="left:62%;top:41%">🏫</div>${pin(emma, `<span class="label"><b>08:24</b><span>14 mph</span></span>`, "sel")}
        <div class="plate tl">${mark(22)}${group()}</div>
        <div class="plate day">${iconButton("chevron-left", "Previous day", "plain")}<h1>Friday 27 November</h1>${iconButton("chevron-right", "Next day", "plain")}<div class="choose"><button>Everyone</button>${[emma, you, alice, joe].map((p, i) => `<button class="${i === 0 ? "on" : ""}" aria-label="${p.name}">${avatar(p, 30)}</button>`).join("")}</div></div>
        ${mapControls()}${dock("Timeline", "lift")}
        <div class="scrub">${transport()}<div class="band"><i style="left:0;width:34.2%">🏠 Home</i><s style="left:34.2%;width:1.6%"></s><i style="left:35.8%;width:28.1%">🏫 School</i><s style="left:63.9%;width:2%"></s><i style="left:65.9%;width:8%">🏠 Home</i><u style="left:35%"></u><div class="hours"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div></div>
       </main>`,
    ),
  phone: (theme: "light" | "dark") =>
    page(
      theme,
      "two phone",
      `<main class="map">${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, "", "sel")}<div class="plate tl">${group()}</div>${mapControls()}
        <section class="plate card"><h2>Emma</h2><p class="live">Updating live</p><dl><div><dt>Speed</dt><dd>6 mph</dd></div><div><dt>Battery</dt><dd>46%</dd></div></dl><a class="go">Today’s route</a>${iconButton("x", "Close", "plain close")}</section>
        ${dock("Map")}</main>`,
    ),
};

// ---------- 3 · Day board: the day is always on screen, live is the right-hand end ----------
const block = (left: number, width: number, text: string, color: string) => `<i style="left:${left}%;width:${width}%;background:${color}">${text}</i>`;
const move = (left: number, width: number, color: string) => `<s style="left:${left}%;width:${width}%;background:${color}"></s>`;
const lanes: [Person, string][] = [
  [emma, `${block(0, 34.2, "🏠 Home", emma.color)}${move(34.2, 1.6, emma.color)}${block(35.8, 28.1, "🏫 School", emma.color)}${move(63.9, 2, emma.color)}${block(65.9, 5, "🏠", emma.color)}${move(70.9, 3, emma.color)}`],
  [you, `${block(0, 36, "🏠 Home", you.color)}${move(36, 2.5, you.color)}${block(38.5, 31, "💼 Work", you.color)}${move(69.5, 2.4, you.color)}${block(71.9, 2, "", you.color)}`],
  [alice, `${block(0, 34, "🏠 Home", alice.color)}${move(34, 1.8, alice.color)}${block(35.8, 38.1, "🏫 School", alice.color)}`],
  [joe, `${block(0, 61, "", joe.color)}<em style="left:61%;width:12.9%">Nothing sent</em>`],
];
const board = (at: number, clock: string, live: boolean, compact = false) => `
  <section class="board">
    <div class="axis"><div class="lead">${transport()}<b class="now">${clock}</b></div><div class="hours"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div>
    ${lanes
      .map(
        ([p, blocks], i) =>
          `<div class="lane${i === 0 ? " on" : ""}"><div class="lead">${avatar(p, 32)}${compact ? "" : `<div class="who"><b>${p.name}</b><span class="${live ? p.tone : "normal"}">${live ? p.status : ["Moving, 14 mph", "At Home", "At Home", "Stopped"][i]}</span></div><span class="bat${live && p.tone === "warn" ? " low" : ""}">${live ? p.battery : ""}</span>`}</div><div class="bar">${blocks}</div></div>`,
      )
      .join("")}
    <u class="head" style="--at:${at}"></u>
  </section>`;
const topbar = (dateText: string, live = true) =>
  `<header class="top">${mark()}${group()}<div class="date">${iconButton("chevron-left", "Previous day", "plain")}<h1>${dateText}</h1>${iconButton("chevron-right", "Next day", "plain")}${live ? "" : `<button class="text">Back to now</button>`}</div><nav class="tabs">${["Places", "History"].map((s) => `<a>${s}</a>`).join("")}</nav>${iconButton("settings", "Settings", "plain")}</header>`;

const three = {
  map: (theme: "light" | "dark") =>
    page(
      theme,
      "three desk",
      `${topbar("Today")}<main class="map">${placePins()}${pin(you)}${pin(alice)}${pin(joe)}${pin(emma, "", "sel")}${mapControls()}</main>${board(0.739, "17:44", true)}`,
    ),
  timeline: (theme: "light" | "dark") =>
    page(
      theme,
      "three desk",
      `${topbar("Friday 27 November", false)}<main class="map">${route(emma.color)}${placePins()}<div class="pin" style="left:32.2%;top:23.4%">${avatar(you, 44)}</div><div class="pin" style="left:57%;top:47%">${avatar(alice, 44)}</div>${pin(joe)}${pin(emma, "", "sel")}${mapControls()}</main>${board(0.35, "08:24", false)}`,
    ),
  phone: (theme: "light" | "dark") =>
    page(
      theme,
      "three phone",
      `<header class="top">${group()}<nav class="tabs"><a>Places</a><a>History</a></nav>${iconButton("settings", "Settings", "plain")}</header><main class="map">${pin(you)}${pin(alice)}${pin(joe)}${pin(emma, "", "sel")}${mapControls()}</main>${board(0.739, "17:44", true, true)}`,
    ),
};


// ---------- Mix of 2 and 3: open map with labelled pins, the day board floating at the bottom ----------
// Lane shapes, route lines, key and wording follow the app's Timeline (TimelineScrubber, TimelineMapLayers).
type Run = ["move" | "stay" | "pause" | "none", number, number, string?];
const mixLanes: [Person, Run[]][] = [
  [emma, [["stay", 0, 34.2, "🏠 Home"], ["move", 34.2, 35.8], ["stay", 35.8, 63.9, "🏫 School"], ["move", 63.9, 65.9], ["stay", 65.9, 70.9, "🏠 Home"], ["move", 70.9, 73.9]]],
  [you, [["stay", 0, 36, "🏠 Home"], ["move", 36, 38.5], ["stay", 38.5, 69.5, "💼 Work"], ["move", 69.5, 71.9], ["stay", 71.9, 73.9, "🏠 Home"]]],
  [alice, [["stay", 0, 34, "🏠 Home"], ["move", 34, 35.8], ["stay", 35.8, 50, "🏫 School"], ["pause", 50, 54.5], ["stay", 54.5, 73.9, "🏫 School"]]],
  [joe, [["stay", 0, 44], ["move", 44, 47], ["stay", 47, 61], ["none", 61, 73.9]]],
];
const run = ([kind, from, to, text]: Run, color: string, compact = false) =>
  `<i class="${kind}" style="left:${from}%;width:${to - from}%;--c:${color}">${text ? (compact ? text.split(" ")[0] : text) : ""}</i>`;
const key = () =>
  `<ul class="key">${[["move", "Moving"], ["stay", "Stopped"], ["pause", "Paused"], ["none", "No location"]].map(([kind, text]) => `<li><i class="${kind}"></i>${text}</li>`).join("")}</ul>`;
const mixTransport = () =>
  `${iconButton("skip-back", "Previous stop", "plain")}${iconButton("rewind", "Back 15 minutes", "plain")}${iconButton("play", "Play", "play")}${iconButton("fast-forward", "Forward 15 minutes", "plain")}${iconButton("skip-forward", "Next stop", "plain")}`;
const pastStatus = ["Moving", "At Home", "Moving", "Stopped"];
const mixBoard = (at: number, clock: string, live: boolean, compact = false) => `
  <section class="plate board">
    <div class="axis"><div class="lead">${compact ? transport() : mixTransport()}</div><b class="now">${clock}</b>${compact ? "" : key()}${iconButton("chevron-down", "Hide the day", "plain fold")}</div>
    ${mixLanes
      .map(
        ([p, runs], i) =>
          `<div class="lane${i === 0 ? " on" : ""}"><div class="lead">${avatar(p, 28)}${compact ? "" : `<b>${p.name}</b><span class="bat${live && p.tone === "warn" ? " low" : ""}">${live ? p.battery : ""}</span>`}</div><div class="bar">${runs.map((r) => run(r, p.color, compact)).join("")}</div></div>`,
      )
      .join("")}
    <div class="ticks"><div class="hours"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div>
    <u class="head" style="--at:${at}"></u>
  </section>`;
const mixTop = (dateText: string, live: boolean, phone = false) =>
  `<div class="plate tl">${phone ? "" : mark(22)}${group()}${phone ? "" : `<div class="date">${iconButton("chevron-left", "Previous day", "plain")}<h1>${dateText}</h1>${iconButton("chevron-right", "Next day", "plain")}${live ? "" : `<button class="text">Back to now</button>`}</div>`}</div>
   <nav class="plate tr"><a>Places</a><a>History</a>${iconButton("settings", "Settings", "plain")}</nav>`;
const pastLabel = (p: Person, i: number, extra = "") => `<span class="label"><b>${p.name}</b><span>${pastStatus[i]}${extra}</span></span>`;
const chevrons = (pts: [number, number][]) =>
  pts
    .slice(0, -1)
    .map(([x, y], i) => {
      const [nx, ny] = pts[i + 1]!;
      const angle = (Math.atan2((ny - y) * 0.4375, nx - x) * 180) / Math.PI;
      return `<span class="chev" style="left:${(x + nx) / 2}%;top:${(y + ny) / 2}%;transform:translate(-50%,-50%) rotate(${angle + 45}deg)"></span>`;
    })
    .join("");
const appRoute = (color: string, casing: string) => {
  const pts: [number, number][] = [[30, 27], [33, 33], [38, 38], [41, 46], [46, 55]];
  const line = pts.map((p) => p.join(",")).join(" ");
  return `<svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <polyline points="${line}" fill="none" stroke="${casing}" stroke-width="9" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="${line}" fill="none" stroke="${color}" stroke-width="6" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>${chevrons(pts)}<span class="stopdot" style="left:30%;top:27%;border-color:${color}"></span><span class="placetag" style="left:30%;top:27%">🏠 Home</span>`;
};

const mix = {
  map: (theme: "light" | "dark") =>
    page(
      theme,
      "mix desk",
      `<main class="map"><div class="stage">${placePins()}${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, popover(), "sel")}</div>${mixTop("Today", true)}${mapControls()}${mixBoard(0.739, "17:44", true)}</main>`,
    ),
  timeline: (theme: "light" | "dark") =>
    page(
      theme,
      "mix desk",
      `<main class="map"><div class="stage">${appRoute(emma.color, theme === "dark" ? "#191113" : "rgb(34 25 27 / 0.4)")}<div class="pin" style="left:33.5%;top:22%">${avatar(you, 44)}${pastLabel(you, 1)}</div><div class="pin" style="left:56%;top:34%">${avatar(alice, 44)}${pastLabel(alice, 2)}</div>${pin(joe, pastLabel(joe, 3))}${pin(emma, pastLabel(emma, 0, ", 14 mph"), "sel")}</div>${mixTop("Friday 27 November", false)}${mapControls()}${mixBoard(0.35, "08:24", false)}</main>`,
    ),
  phone: (theme: "light" | "dark") =>
    page(
      theme,
      "mix phone",
      `<main class="map"><div class="stage">${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, label(emma), "sel")}</div>${mixTop("Today", true, true)}${mapControls()}${mixBoard(0.739, "17:44", true, true)}</main>`,
    ),
};


// ---------- Final: the locked direction, every screen, both themes ----------
const FAMILY = "#FF1464";
const FOOTBALL = "#457B9D";
for (const p of people) p.ring = FAMILY;
const priya: Person = { id: "priya", name: "Priya", initials: "Pr", color: "#E9A23B", status: "At Pitch", tone: "normal", age: "1 min", battery: "74%", x: 15, y: 66, ring: FOOTBALL };
const pitch = `<div class="place" style="left:12.5%;top:72%">⚽</div>`;
const fGroup = () => `<button class="group"><span class="dots"><i style="background:${FAMILY}"></i><i style="background:${FOOTBALL}"></i></span>Groups${icon("chevron-down", 16)}</button>`;
type Theme = "light" | "dark";
const qrSvg = (() => {
  const cells = toQR("https://viewer.openbeacon.net/#l=4f1c9a7e2b6d4c0e&k=MCowBQYDK2VuAyEA3p7bfXt9ShTl1q0Jf8Z2m4c5v6n7b8a9s0d1f2g3&s=9d2f7a1c5e8b3046&c=7b1e0c9a4d6f2835", 3);
  const n = Math.sqrt(cells.length);
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (cells[y * n + x]) d += `M${x} ${y}h1v1h-1z`;
  const hole = Math.round(n * 0.22);
  const at = (n - hole) / 2;
  return `<svg class="qr" viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="QR code to scan with your phone"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" rx="2" fill="#fff"/><path d="${d}" fill="#22191b"/><rect x="${at}" y="${at}" width="${hole}" height="${hole}" rx="1.5" fill="#fff"/><circle cx="${n / 2}" cy="${n / 2}" r="${hole * 0.2}" fill="#FF1464"/><circle cx="${n / 2}" cy="${n / 2}" r="${hole * 0.36}" fill="none" stroke="#FF1464" stroke-opacity=".5" stroke-width=".5"/></svg>`;
})();

const fRuns: [Person, Run[], number][] = [
  [emma, mixLanes[0]![1], 0],
  [you, mixLanes[1]![1], 0],
  [alice, mixLanes[2]![1], 0],
  [joe, mixLanes[3]![1], 12.5],
  [priya, [["stay", 0, 31], ["move", 31, 33], ["stay", 33, 62], ["move", 62, 64.5], ["stay", 64.5, 68], ["move", 68, 70], ["stay", 70, 73.9, "⚽ Pitch"]], 0],
];
const fKey = (na: boolean) =>
  `<ul class="key">${[["move", "Moving"], ["stay", "Stopped"], ["pause", "Paused"], ["none", "No location"], ...(na ? [["na", "Not available"]] : [])].map(([kind, text]) => `<li><i class="${kind}"></i>${text}</li>`).join("")}</ul>`;
const fBoard = (at: number, clock: string, live: boolean, compact = false) => `
  <section class="plate board">
    <div class="axis"><div class="lead">${compact ? transport() : mixTransport()}</div><b class="now">${clock}</b><button class="rate" aria-label="Playback speed, 60 times">60×</button>${compact ? "" : fKey(!live)}${iconButton("chevron-down", "Hide the day", "plain fold")}</div>
    ${fRuns
      .map(
        ([p, runs, na], i) =>
          `<div class="lane${i === 0 ? " on" : ""}"><div class="lead">${avatar(p, 28)}${compact ? "" : `<b>${p.name}</b><span class="bat${live && p.tone === "warn" ? " low" : ""}">${live ? p.battery : ""}</span>`}</div><div class="bar">${!live && na ? `<i class="na" style="left:0;width:${na}%"></i>` : ""}${runs.filter((r) => live || r[2] > na).map((r) => run(!live && r[1] < na ? [r[0], na, r[2], r[3]] : r, p.color, compact)).join("")}</div></div>`,
      )
      .join("")}
    <div class="ticks"><div class="hours"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div>
    <u class="head" style="--at:${at}"></u>
    ${compact ? `<div class="keyrow">${fKey(!live)}</div>` : ""}
  </section>`;
const fFolded = (clock: string) => `<section class="plate folded"><b class="now">${clock}</b>${iconButton("chevron-up", "Show the day", "plain")}</section>`;
const groupsMenu = () =>
  `<ul class="plate menu">${[["Family", FAMILY, true], ["Football club", FOOTBALL, true], ["Grandparents", "#9B5DE5", false]].map(([name, color, on]) => `<li><i style="background:${color}"></i>${name}<button class="switch${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="Show ${name} on the map"></button></li>`).join("")}</ul>`;
const fTop = (o: { date: string; live: boolean; phone?: boolean; active?: string; menu?: boolean }) =>
  `<div class="plate tl">${o.phone ? "" : mark(22)}${fGroup()}${o.phone ? "" : `<div class="date">${iconButton("chevron-left", "Previous day", "plain")}<h1>${o.date}</h1>${iconButton("chevron-right", "Next day", "plain")}${o.live ? "" : `<button class="text">Back to now</button>`}</div>`}</div>${o.menu ? groupsMenu() : ""}${o.phone ? `<div class="plate pdate">${iconButton("chevron-left", "Previous day", "plain")}<h1>${o.date}</h1>${iconButton("chevron-right", "Next day", "plain")}${o.live ? "" : `<button class="text">Back to now</button>`}</div>` : ""}
   <nav class="plate tr">${["Places", "History"].map((s) => `<a${s === o.active ? ' class="on" aria-current="page"' : ""}>${s}</a>`).join("")}${iconButton("settings", "Settings", o.active === "Settings" ? "plain act" : "plain")}</nav>`;

const dayStops = () =>
  `<ol class="stops"><li><time>00:00</time><b>🏠 Home</b><span>8 hr 12 min</span></li><li class="on"><time>08:12</time><b>Moving</b><span>24 min, 3.1 mi</span></li><li><time>08:36</time><b>🏫 School</b><span>6 hr 44 min</span></li><li><time>15:20</time><b>Moving</b><span>28 min, 3.4 mi</span></li><li><time>15:48</time><b>🏠 Home</b><span>1 hr 56 min</span></li></ol>`;
const pastPopover = () => `<div class="pop wide"><h2>Emma</h2><p>Moving, 14 mph</p>${dayStops()}${iconButton("x", "Close", "plain close")}</div>`;

const placeRows = () =>
  [
    ["🏠", "Home", [you], true],
    ["🏫", "School", [alice], false],
    ["💼", "Work", [], false],
  ]
    .map(
      ([emoji, name, here, on]) =>
        `<li class="prow${on ? " on" : ""}"><span class="emo">${emoji}</span><div class="who"><b>${name}</b><span>${(here as Person[]).length ? "Here now" : "Nobody here now"}</span></div>${(here as Person[]).map((p) => avatar(p, 28)).join("")}</li>`,
    )
    .join("");
const pitchRow = () => `<li class="prow"><span class="emo">⚽</span><div class="who"><b>Pitch</b><span>Here now</span></div>${avatar(priya, 28)}</li>`;
const placeGroups = () => `<h3><i style="background:${FAMILY}"></i>Family</h3><ul>${placeRows()}</ul><h3><i style="background:${FOOTBALL}"></i>Football club</h3><ul>${pitchRow()}</ul>`;
const placesPanel = () => `<section class="plate panel"><header><h1>Places</h1>${iconButton("x", "Close", "plain")}</header><div class="grouped">${placeGroups()}</div></section>`;
const historyGroup = () => `<button class="group pick"><i style="background:${FAMILY}"></i>Family${icon("chevron-down", 16)}</button>`;

const historyRows = () => `
  <h3>Today</h3>
  <ul><li><time>15:48</time>Emma arrived at Home</li><li><time>15:20</time>Emma left School</li><li><time>09:14</time>You arrived at Work</li><li><time>08:36</time>Emma arrived at School</li><li><time>08:36</time>Alice arrived at School</li><li><time>08:12</time>Emma left Home</li></ul>
  <h3>Yesterday</h3>
  <ul><li><time>17:42</time>You left Work</li><li><time>11:05</time>Grandad Joe joined</li><li><time>10:58</time>You added Work</li></ul>`;
const historyFilter = () => `<nav class="tabs filter" aria-label="Filter history">${["All", "Arrivals", "Members", "Roles", "Group", "Places"].map((f, i) => `<a${i === 0 ? ' class="on"' : ""}>${f}</a>`).join("")}</nav>`;
const historyPanel = () =>
  `<section class="plate panel wide"><header><h1>History</h1>${historyGroup()}${iconButton("x", "Close", "plain")}</header>${historyFilter()}<div class="events">${historyRows()}<a class="go">Show older</a><p class="note">History is kept for 30 days.</p></div></section>`;

const radio = (name: string, options: string[], picked: number) =>
  `<fieldset><legend>${name}</legend>${options.map((o, i) => `<label><input type="radio" name="${name}"${i === picked ? " checked" : ""}>${o}</label>`).join("")}</fieldset>`;
const settingsBody = () =>
  `${radio("Speed", ["Match this browser’s region", "Miles per hour (mph)", "Kilometres per hour (km/h)"], 0)}${radio("Distance", ["Match this browser’s region", "Miles and feet", "Kilometres and metres"], 0)}${radio("Theme", ["Match this browser", "Light", "Dark"], 0)}
   <div class="session"><p>Linked by Sam’s Pixel 8 on 27 November. This web viewer signs out on 27 December.</p><button class="btn">Sign out</button></div>`;
const settingsPanel = () => `<section class="plate panel right"><header><h1>Settings</h1>${iconButton("x", "Close", "plain")}</header><div class="form">${settingsBody()}</div></section>`;

const livePins = (selected = true) =>
  `${placePins()}${pitch}${pin(priya, label(priya))}${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${selected ? pin(emma, popover(), "sel") : pin(emma, label(emma))}`;
const pastPins = (theme: Theme, phone = false) =>
  `${appRoute(emma.color, theme === "dark" ? "#191113" : "rgb(34 25 27 / 0.4)")}<div class="pin" style="left:33.5%;top:22%">${avatar(you, 44)}${pastLabel(you, 1)}</div><div class="pin" style="left:56%;top:34%">${avatar(alice, 44)}${pastLabel(alice, 2)}</div>${pin(joe, pastLabel(joe, 3))}${phone ? "" : `<div class="pin" style="left:11%;top:40%">${avatar(priya, 44)}<span class="label"><b>Priya</b><span>Stopped</span></span></div>`}${pin(emma, phone ? pastLabel(emma, 0, ", 14 mph") : pastPopover(), "sel")}`;

const linkSteps = () =>
  `<ol class="steps"><li>Open OpenBeacon on your phone.</li><li>Go to Account, then Devices.</li><li>Tap Link a web viewer and scan this code.</li></ol>`;
const signIn = (theme: Theme, kind: "new" | "again" | "linked", phone = false) =>
  page(
    theme,
    `door ${phone ? "phone" : "desk"}`,
    `<main><div class="words"><div class="brand">${mark(28)}<b>OpenBeacon</b></div>
      ${
        kind === "linked"
          ? `<h1>Linked</h1><p class="lede" role="status">Loading your groups.</p>`
          : `<h1>${kind === "new" ? "See your map in this browser" : "Link this web viewer again"}</h1>
      <p class="lede">${kind === "new" ? "The web viewer shows everything your phone can see, including history, for 30 days. It can’t change anything." : "This web viewer was signed out. Scan the code with your phone to carry on."}</p>
      ${linkSteps()}
      <label class="check"><input type="checkbox"><span><b>This is a shared computer</b><span>Signs out when you close this tab.</span></span></label>`
      }</div>
      ${kind === "linked" ? "" : `<div class="code">${qrSvg}<p class="count">New code in <b>4:12</b></p></div>`}</main>`,
  );

const sheetPage = (theme: Theme, title: string, body: string) =>
  page(theme, "mix phone sheetpage", `<header class="top"><h1>${title}</h1>${iconButton("x", "Close", "plain")}</header>${body}`);

const final: Record<string, (theme: Theme) => string> = {
  "map": (t) => page(t, "mix desk", `<main class="map"><div class="stage">${livePins()}</div>${fTop({ date: "Today", live: true })}${mapControls()}${fBoard(0.739, "17:44", true)}</main>`),
  "groups": (t) => page(t, "mix desk", `<main class="map"><div class="stage">${livePins(false)}</div>${fTop({ date: "Today", live: true, menu: true })}${mapControls()}${fBoard(0.739, "17:44", true)}</main>`),
  "timeline": (t) => page(t, "mix desk", `<main class="map"><div class="stage">${pastPins(t)}</div>${fTop({ date: "Friday 27 November", live: false })}${mapControls()}${fBoard(0.35, "08:24", false)}</main>`),
  "places": (t) => page(t, "mix desk", `<main class="map"><div class="stage tall">${placePins()}${pitch}${pin(priya, label(priya))}<span class="ring" style="left:30%;top:27%"></span>${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, label(emma))}</div>${fTop({ date: "Today", live: true, active: "Places" })}${placesPanel()}${mapControls()}${fFolded("17:44")}</main>`),
  "history": (t) => page(t, "mix desk", `<main class="map"><div class="stage tall">${livePins(false)}</div>${fTop({ date: "Today", live: true, active: "History" })}${historyPanel()}${mapControls()}${fFolded("17:44")}</main>`),
  "settings": (t) => page(t, "mix desk", `<main class="map"><div class="stage tall">${livePins(false)}</div>${fTop({ date: "Today", live: true, active: "Settings" })}${settingsPanel()}${fFolded("17:44")}</main>`),
  "signin": (t) => signIn(t, "new"),
  "relink": (t) => signIn(t, "again"),
  "linked": (t) => signIn(t, "linked"),
  "map-phone": (t) => page(t, "mix phone", `<main class="map"><div class="stage">${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, label(emma), "sel")}</div>${fTop({ date: "Today", live: true, phone: true })}${mapControls()}${fBoard(0.739, "17:44", true, true)}</main>`),
  "timeline-phone": (t) => page(t, "mix phone", `<main class="map"><div class="stage">${pastPins(t, true)}</div>${fTop({ date: "Fri 27 Nov", live: false, phone: true })}${mapControls()}${fBoard(0.35, "08:24", false, true)}</main>`),
  "folded-phone": (t) => page(t, "mix phone", `<main class="map"><div class="stage tall">${pin(you, label(you))}${pin(alice, label(alice))}${pin(joe, label(joe))}${pin(emma, label(emma), "sel")}</div>${fTop({ date: "Today", live: true, phone: true })}${mapControls()}${fFolded("17:44")}</main>`),
  "places-phone": (t) => sheetPage(t, "Places", `<div class="grouped">${placeGroups()}</div>`),
  "history-phone": (t) => sheetPage(t, "History", `<div class="pickrow">${historyGroup()}</div>${historyFilter()}<div class="events">${historyRows()}<a class="go">Show older</a><p class="note">History is kept for 30 days.</p></div>`),
  "settings-phone": (t) => sheetPage(t, "Settings", `<div class="form">${settingsBody()}</div>`),
  "signin-phone": (t) => signIn(t, "new", true),
  "relink-phone": (t) => signIn(t, "again", true),
};

mkdirSync(`${here}/out`, { recursive: true });
const files: Record<string, string> = {
  "1-map": one.map("light"),
  "1-timeline": one.timeline("dark"),
  "1-phone": one.phone("light"),
  "2-map": two.map("light"),
  "2-timeline": two.timeline("dark"),
  "2-phone": two.phone("light"),
  "3-map": three.map("light"),
  "3-timeline": three.timeline("dark"),
  "3-phone": three.phone("light"),
  "mix-map": mix.map("light"),
  "mix-map-dark": mix.map("dark"),
  "mix-timeline": mix.timeline("dark"),
  "mix-timeline-light": mix.timeline("light"),
  "mix-phone": mix.phone("light"),
};
for (const [name, make] of Object.entries(final)) for (const theme of ["light", "dark"] as const) files[`final-${name}-${theme}`] = make(theme);
for (const [name, html] of Object.entries(files)) writeFileSync(`${here}/out/${name}.html`, html);
console.log("built", Object.keys(files).length);
