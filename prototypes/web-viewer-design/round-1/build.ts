// PROTOTYPE (OPE-417 "Web viewer design"). Throwaway: three layout directions for the read-only Web viewer.
// Run `bun prototypes/web-viewer-design/build.ts` to write out/*.html, then render them with render.mjs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const here = import.meta.dir;
const icons = `${import.meta.dir}/../../node_modules/lucide-react-native/dist/esm/icons/`;
const icon = (name: string, size = 20, stroke = 2) => {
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
  return `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
};

type Person = {
  id: string;
  name: string;
  initials: string;
  color: string;
  status: string;
  tone: "live" | "normal" | "warn";
  battery: string;
  x: number;
  y: number;
};

const people: Person[] = [
  { id: "emma", name: "Emma", initials: "Em", color: "#E85D4C", status: "Updating live", tone: "live", battery: "46%", x: 46, y: 55 },
  { id: "you", name: "You", initials: "Sa", color: "#FF1464", status: "At Home · 2 minutes ago", tone: "normal", battery: "81%", x: 30, y: 27 },
  { id: "alice", name: "Alice", initials: "Al", color: "#2A9D8F", status: "At School · 5 minutes ago", tone: "normal", battery: "63%", x: 62, y: 41 },
  { id: "joe", name: "Grandad Joe", initials: "GJ", color: "#9B5DE5", status: "3 hours ago · may have run out", tone: "warn", battery: "2%", x: 78, y: 72 },
];

const places = [
  { emoji: "🏠", name: "Home", here: "You", x: 30, y: 27 },
  { emoji: "🏫", name: "School", here: "Alice", x: 62, y: 41 },
  { emoji: "💼", name: "Work", here: "Nobody here now", x: 84, y: 30 },
];

const activity = [
  ["🏫", "Alice arrived at School", "08:36"],
  ["🏠", "Emma left Home", "08:12"],
  ["🏠", "Alice left Home", "08:10"],
  ["💼", "You left Work", "Yesterday, 17:42"],
  ["👋", "Grandad Joe joined Family", "Yesterday, 11:05"],
];

const logo = (size = 26) =>
  `<span class="logo"><svg width="${size}" height="${size}" viewBox="0 0 40 40"><circle cx="20" cy="20" r="19" fill="none" stroke="#FF1464" stroke-opacity=".25" stroke-width="1.5"/><circle cx="20" cy="20" r="13" fill="none" stroke="#FF1464" stroke-opacity=".5" stroke-width="2"/><circle cx="20" cy="20" r="6.5" fill="#FF1464"/></svg><b>OpenBeacon</b></span>`;

const avatar = (p: Person, size = 40) =>
  `<span class="av" style="width:${size}px;height:${size}px;background:${p.color};font-size:${Math.round(size * 0.38)}px">${p.initials}</span>`;

const pin = (p: Person, selected = false, shift = { x: 0, y: 0 }) =>
  `<div class="pin${selected ? " sel" : ""}" style="left:${p.x + shift.x}%;top:${p.y + shift.y}%">${avatar(p, 44)}${selected ? `<span class="chip">${icon("gauge", 13)} 6 mph</span>` : ""}</div>`;

const placePin = (pl: (typeof places)[number]) =>
  `<div class="place" style="left:${pl.x}%;top:${pl.y}%"><span>${pl.emoji}</span></div>`;

const livePins = (selected: string | null, placesShown = true) =>
  `${placesShown ? places.map(placePin).join("") : ""}${people
    .map((p) => pin(p, p.id === selected, p.id === "you" || p.id === "alice" ? { x: 2.2, y: -3.5 } : { x: 0, y: 0 }))
    .join("")}`;

const route = () => `
  <svg class="route" viewBox="0 0 100 100" preserveAspectRatio="none">
    <polyline points="30,27 33,33 38,38 41,46 46,55 52,52 57,47 62,41" fill="none" stroke="#fff" stroke-width="8" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
    <polyline points="30,27 33,33 38,38 41,46 46,55 52,52 57,47 62,41" fill="none" stroke="#E85D4C" stroke-width="4.5" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  <div class="stop" style="left:30%;top:27%">🏠</div>
  <div class="stop" style="left:62%;top:41%">🏫</div>
  <div class="pin sel" style="left:46%;top:55%">${avatar(people[0]!, 44)}<span class="chip">08:24</span></div>`;

const controls = (extra = "") =>
  `<div class="ctl">${extra}<button>${icon("layers")}</button><button>${icon("scan")}</button><div class="zoom"><button>${icon("plus")}</button><button>${icon("minus")}</button></div></div>`;

const battery = (p: Person) =>
  `<span class="bat${p.tone === "warn" ? " low" : ""}">${icon(p.tone === "warn" ? "battery-low" : "battery-medium", 16)} ${p.battery}</span>`;

const personRow = (p: Person, selected = false) =>
  `<div class="row${selected ? " on" : ""}">${avatar(p)}<div class="grow"><b>${p.name}</b><small class="${p.tone}">${p.tone === "live" ? icon("radio", 14) : ""}${p.status}</small></div>${battery(p)}</div>`;

const scrubber = () => `
  <div class="scrub">
    <div class="track"><i style="left:0;width:34%"></i><i class="move" style="left:34%;width:3%"></i><i style="left:37%;width:27%"></i><i class="move" style="left:64%;width:4%"></i><i style="left:68%;width:8%"></i><u style="left:35.2%"></u></div>
    <div class="ticks"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>Now</span></div>
  </div>`;

const days = () =>
  ["Sat 21", "Sun 22", "Mon 23", "Tue 24", "Wed 25", "Thu 26", "Today 27"]
    .map((d, i) => `<span class="day${i === 6 ? " on" : ""}"><small>${d.split(" ")[0]}</small><b>${d.split(" ")[1]}</b></span>`)
    .join("");

const dayList = () => `
  <div class="seg"><time>00:00 – 08:12</time><b>🏠 Home</b><small>8 hours and 12 minutes</small></div>
  <div class="seg mv on"><time>08:12 – 08:36</time><b>Moving</b><small>24 minutes · 3.1 mi</small></div>
  <div class="seg"><time>08:36 – 15:20</time><b>🏫 School</b><small>6 hours and 44 minutes</small></div>
  <div class="seg mv"><time>15:20 – 15:48</time><b>Moving</b><small>28 minutes · 3.4 mi</small></div>
  <div class="seg"><time>15:48 – now</time><b>🏠 Home</b><small>1 hour and 56 minutes</small></div>`;

const css = readFileSync(`${here}/mock.css`, "utf8");
const page = (theme: "light" | "dark", cls: string, body: string) =>
  `<!doctype html><html class="${theme}"><meta charset="utf-8"><style>${css}</style><body class="${cls}">${body}</body></html>`;

const nav = (current: string, withIcons = true) =>
  [
    ["Map", "map"],
    ["Timeline", "history"],
    ["Places", "map-pin"],
    ["Activity", "list"],
  ]
    .map(([label, ic]) => `<a class="${label === current ? "on" : ""}">${withIcons ? icon(ic!, 18) : ""}<span>${label}</span></a>`)
    .join("");

const groupSwitch = () => `<button class="group"><i style="background:#FF1464"></i>Family${icon("chevron-down", 16)}</button>`;

// ---------- A: Sidebar ----------
const aSidebarTop = (current: string) => `
  <header>${logo()}<span class="ro">Read-only</span></header>
  ${groupSwitch()}
  <nav class="tabs">${nav(current, false)}</nav>`;
const aFoot = () => `<footer><a>${icon("settings", 18)} Settings</a><a>${icon("log-out", 18)} Sign out</a></footer>`;

const aMap = (theme: "light" | "dark") =>
  page(
    theme,
    "a desk",
    `<aside>${aSidebarTop("Map")}
      <div class="list">
        <div class="card sel">${personRow(people[0]!, true)}
          <div class="facts"><span>${icon("gauge", 16)} 6 mph</span><span>${icon("clock", 16)} Just now</span></div>
          <a class="link">${icon("history", 16)} Today’s route</a>
        </div>
        ${people.slice(1).map((p) => personRow(p)).join("")}
      </div>${aFoot()}</aside>
    <main class="map">${livePins("emma")}${controls()}</main>`,
  );

const aTimeline = (theme: "light" | "dark") =>
  page(
    theme,
    "a desk",
    `<aside>${aSidebarTop("Timeline")}
      <div class="days">${days()}</div>
      <div class="who"><span class="pchip">Everyone</span><span class="pchip on">${avatar(people[0]!, 22)}Emma</span><span class="pchip">${avatar(people[1]!, 22)}You</span><span class="pchip">${avatar(people[2]!, 22)}Alice</span></div>
      <div class="list segs">${dayList()}</div>${aFoot()}</aside>
    <main class="map">${route()}${controls()}
      <div class="player dock"><button class="round">${icon("skip-back", 18)}</button><button class="round big">${icon("play", 20)}</button><button class="round">${icon("skip-forward", 18)}</button><div class="clock"><b>08:24</b><small>Moving · 14 mph</small></div>${scrubber()}</div>
    </main>`,
  );

const aPhone = (theme: "light" | "dark") =>
  page(
    theme,
    "a phone",
    `<main class="map">${livePins("emma", false)}<div class="topbar">${groupSwitch()}<span class="ro">Read-only</span></div>${controls()}</main>
     <section class="sheet"><em></em>${people.slice(0, 3).map((p, i) => personRow(p, i === 0)).join("")}</section>
     <nav class="tabbar">${nav("Map")}<a>${icon("settings", 18)}<span>Settings</span></a></nav>`,
  );

// ---------- B: Floating map ----------
const bTop = (current: string) => `
  <div class="float tl">${logo(22)}${groupSwitch()}</div>
  <nav class="float tc pills">${nav(current)}</nav>
  <div class="float tr"><span class="ro">Read-only</span><button class="ic">${icon("settings", 18)}</button></div>`;

const bMap = (theme: "light" | "dark") =>
  page(
    theme,
    "b desk",
    `<main class="map">${livePins("emma")}${bTop("Map")}
      <section class="float tray"><h4>People <small>4</small></h4>${people.map((p, i) => personRow(p, i === 0)).join("")}</section>
      <section class="float person">${avatar(people[0]!, 56)}<div class="grow"><h3>Emma</h3><small class="live">${icon("radio", 16)}Updating live</small><div class="facts"><span>${icon("battery-medium", 16)} 46%</span><span>${icon("gauge", 16)} 6 mph</span></div></div><a class="tile">${icon("history", 20)}Today’s route</a><button class="ic x">${icon("x", 18)}</button></section>
      ${controls()}</main>`,
  );

const bTimeline = (theme: "light" | "dark") =>
  page(
    theme,
    "b desk",
    `<main class="map">${route()}${bTop("Timeline")}
      <section class="float daybar"><div class="days">${days()}</div><div class="who"><span class="pchip">Everyone</span><span class="pchip on">${avatar(people[0]!, 22)}Emma</span><span class="pchip">${avatar(people[1]!, 22)}You</span><span class="pchip">${avatar(people[2]!, 22)}Alice</span></div></section>
      <section class="float player wide"><div class="prow"><button class="round">${icon("skip-back", 18)}</button><button class="round big">${icon("play", 20)}</button><button class="round">${icon("skip-forward", 18)}</button><div class="clock"><b>08:24</b><small>Moving · 14 mph</small></div><div class="sum"><span>🏠 Home <b>10h 8m</b></span><span>🏫 School <b>6h 44m</b></span><span>Moving <b>52m · 6.5 mi</b></span></div></div>${scrubber()}</section>
      ${controls()}</main>`,
  );

const bPhone = (theme: "light" | "dark") =>
  page(
    theme,
    "b phone",
    `<main class="map">${livePins("emma", false)}<div class="float tl">${groupSwitch()}</div><div class="float tr"><button class="ic">${icon("settings", 18)}</button></div>${controls()}
      <section class="float person"><div class="prow">${avatar(people[0]!, 48)}<div class="grow"><h3>Emma</h3><small class="live">${icon("radio", 16)}Updating live</small></div><button class="ic x">${icon("x", 18)}</button></div><div class="facts"><span>${icon("battery-medium", 16)} 46%</span><span>${icon("gauge", 16)} 6 mph</span></div><a class="tile">${icon("history", 20)}Today’s route</a></section>
      <nav class="float pills bottom">${nav("Map")}</nav></main>`,
  );

// ---------- C: Dashboard ----------
const cTop = (current: string) => `
  <header class="bar">${logo()}<div class="gtabs"><a class="on"><i style="background:#FF1464"></i>Family</a><a><i style="background:#457B9D"></i>Football club</a><a class="dim">${icon("eye-off", 15)}1 hidden</a></div><nav class="under">${nav(current, false)}</nav><span class="ro">Read-only</span><button class="ic">${icon("settings", 18)}</button></header>`;

const lane = (p: Person, blocks: string, on = false) =>
  `<div class="lane${on ? " on" : ""}"><div class="lname">${avatar(p, 26)}<b>${p.name}</b></div><div class="ltrack">${blocks}</div></div>`;
const block = (left: number, width: number, label: string, color: string) =>
  `<i style="left:${left}%;width:${width}%;background:${color}">${label}</i>`;
const move = (left: number, width: number, color: string) => `<s style="left:${left}%;width:${width}%;background:${color}"></s>`;

const cMap = (theme: "light" | "dark") =>
  page(
    theme,
    "c desk",
    `${cTop("Map")}
    <div class="cols">
      <aside class="left"><h4>People</h4>${people
        .map(
          (p, i) =>
            `<div class="card${i === 0 ? " sel" : ""}">${personRow(p, i === 0)}${i === 0 ? `<div class="facts"><span>${icon("gauge", 16)} 6 mph</span><span>${icon("clock", 16)} Just now</span></div><a class="link">${icon("history", 16)} Today’s route</a>` : ""}</div>`,
        )
        .join("")}</aside>
      <main class="map">${livePins("emma")}${controls()}</main>
      <aside class="right"><h4>Places</h4>${places
        .map((pl) => `<div class="row"><span class="emo">${pl.emoji}</span><div class="grow"><b>${pl.name}</b><small>${pl.here === "Nobody here now" ? pl.here : `${pl.here} · here now`}</small></div></div>`)
        .join("")}
        <h4>Activity</h4>${activity.map(([e, t, w]) => `<div class="row act"><span class="emo">${e}</span><div class="grow"><b>${t}</b><small>${w}</small></div></div>`).join("")}</aside>
    </div>`,
  );

const cTimeline = (theme: "light" | "dark") =>
  page(
    theme,
    "c desk",
    `${cTop("Timeline")}
    <div class="cols tl">
      <main class="map">${route()}${controls()}<div class="float daybar"><div class="days">${days()}</div></div></main>
      <section class="lanes">
        <div class="lhead"><button class="round">${icon("skip-back", 16)}</button><button class="round big">${icon("play", 18)}</button><button class="round">${icon("skip-forward", 16)}</button><div class="clock"><b>08:24</b><small>Emma · Moving · 14 mph</small></div></div>
        <div class="lane hrs"><div class="lname"></div><div class="hours"><span>00:00</span><span>04:00</span><span>08:00</span><span>12:00</span><span>16:00</span><span>20:00</span><span>24:00</span></div></div>
        ${lane(people[0]!, `${block(0, 34.2, "🏠 Home", "#E85D4C")}${move(34.2, 1.6, "#E85D4C")}${block(35.8, 28.1, "🏫 School", "#E85D4C")}${move(63.9, 2, "#E85D4C")}${block(65.9, 8, "🏠 Home", "#E85D4C")}`, true)}
        ${lane(people[1]!, `${block(0, 36, "🏠 Home", "#FF1464")}${move(36, 2.5, "#FF1464")}${block(38.5, 31, "💼 Work", "#FF1464")}${move(69.5, 2.4, "#FF1464")}${block(71.9, 2, "", "#FF1464")}`)}
        ${lane(people[2]!, `${block(0, 34, "🏠 Home", "#2A9D8F")}${move(34, 1.8, "#2A9D8F")}${block(35.8, 38.1, "🏫 School", "#2A9D8F")}`)}
        ${lane(people[3]!, `${block(0, 61, "Other stop", "#9B5DE5")}<em style="left:61%;width:12.9%">No location sent</em>`)}
        <u class="playhead" style="left:calc(170px + (100% - 190px) * 0.35)"></u>
      </section>
    </div>`,
  );

const cPhone = (theme: "light" | "dark") =>
  page(
    theme,
    "c phone",
    `<header class="bar">${logo(22)}${groupSwitch()}<button class="ic">${icon("settings", 18)}</button></header>
     <nav class="under">${nav("Map", false)}</nav>
     <main class="map">${livePins("emma", false)}${controls()}</main>
     <section class="stack"><h4>People</h4>${people.slice(0, 3).map((p, i) => `<div class="card${i === 0 ? " sel" : ""}">${personRow(p, i === 0)}</div>`).join("")}</section>`,
  );

mkdirSync(`${here}/out`, { recursive: true });
const files: Record<string, string> = {
  "a-map": aMap("light"),
  "a-timeline": aTimeline("dark"),
  "a-phone": aPhone("light"),
  "b-map": bMap("light"),
  "b-timeline": bTimeline("dark"),
  "b-phone": bPhone("light"),
  "c-map": cMap("light"),
  "c-timeline": cTimeline("dark"),
  "c-phone": cPhone("light"),
};
for (const [name, html] of Object.entries(files)) writeFileSync(`${here}/out/${name}.html`, html);
console.log("built", Object.keys(files).join(" "));
