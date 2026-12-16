/* ocean casino: every game is decided by the bot. This page only shows it. */
"use strict";

const S = {
  api: null, clientId: null, server: null,
  token: localStorage.getItem("ocean_token"),
  me: null, game: localStorage.getItem("ocean_game") || "crash",
};

// ------------------------------------------------------------------ helpers
const $ = (sel, el = document) => el.querySelector(sel);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const money = (n) => "$" + Math.round(n).toLocaleString();
const icon = (n) => `icons/${n}.png`;
const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

let toastTimer;
function toast(msg, kind = "error") {
  const t = $("#toast");
  t.replaceChildren(h("img", { src: icon(kind === "error" ? "error" : "success") }), msg);
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2800);
}

// ------------------------------------------------------------------ connection
async function discover(force = false) {
  if (OCEAN.api) return { api: OCEAN.api, client_id: OCEAN.clientId || "0", server: OCEAN.server || "test" };  // local testing
  const cached = sessionStorage.getItem("ocean_api");
  if (cached && !force) return JSON.parse(cached);
  let info = null;
  try {
    // Freshest copy straight from GitHub (limited to 60 lookups an hour per connection)
    const r = await fetch(`https://api.github.com/repos/${OCEAN.repo}/contents/api.json`, {
      headers: { Accept: "application/vnd.github.raw+json" }, cache: "no-store",
    });
    if (r.ok) info = await r.json();
  } catch { }
  if (!info || !info.api) {
    // Backup: the copy this site serves itself (can lag a minute behind, but has no limit)
    const r = await fetch("api.json?t=" + Date.now(), { cache: "no-store" });
    if (r.ok) info = await r.json();
  }
  if (!info || !info.api) throw new Error("not published");
  sessionStorage.setItem("ocean_api", JSON.stringify(info));
  return info;
}

async function api(path, body, method = "POST") {
  let r;
  try {
    r = await fetch(S.api + path, {
      method,
      headers: { "Content-Type": "application/json", ...(S.token ? { Authorization: "Bearer " + S.token } : {}) },
      body: method === "GET" ? undefined : JSON.stringify(body || {}),
    });
  } catch {
    sessionStorage.removeItem("ocean_api");
    throw new Error("Can't reach the bot. It may be offline.");
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) { logout(true); throw new Error(data.error || "Log in again"); }
  if (!r.ok) throw new Error(data.error || "Something went wrong");
  if (typeof data.balance === "number") setBalance(data.balance);
  return data;
}

// Always the same address, so it matches the one saved in the Discord Developer Portal.
function redirectUri() {
  let path = location.pathname.replace(/index\.html$/, "");
  if (!path.endsWith("/")) path += "/";
  return location.origin + path;
}

function login() {
  const state = crypto.getRandomValues(new Uint32Array(2)).join("");
  sessionStorage.setItem("ocean_state", state);
  const q = new URLSearchParams({
    client_id: S.clientId, response_type: "code", scope: "identify", redirect_uri: redirectUri(), state,
  });
  location.href = "https://discord.com/oauth2/authorize?" + q;
}

async function handleCallback() {
  const q = new URLSearchParams(location.search);
  const code = q.get("code");
  if (!code) return;
  history.replaceState(null, "", location.pathname);
  if (q.get("state") !== sessionStorage.getItem("ocean_state")) return toast("Login expired, try again");
  const data = await api("/auth/exchange", { code, redirect_uri: redirectUri() });
  S.token = data.token;
  localStorage.setItem("ocean_token", S.token);
}

function logout(silent) {
  if (S.token && !silent) api("/auth/logout").catch(() => {});
  S.token = null;
  localStorage.removeItem("ocean_token");
  renderLogin();
}

// ------------------------------------------------------------------ screens
function splash(title, text, ...extra) {
  $("#app").replaceChildren(h("div", { class: "splash" },
    h("img", { src: icon("gem"), class: "brand-mark" }), h("h1", {}, title), h("p", {}, text), ...extra));
}

function renderLogin() {
  splash("ocean", `Play with your ${S.server || "server"} balance. Log in with the Discord account you use there.`,
    h("button", { class: "btn primary big", style: "width:auto;padding:14px 28px", onclick: login }, "Log in with Discord"));
}

function setBalance(n) {
  if (!S.me) return;
  S.me.wallet = n;
  const el = $("#bal");
  if (el) {
    el.textContent = money(n);
    const pill = el.parentElement;
    pill.classList.remove("bump"); void pill.offsetWidth; pill.classList.add("bump");
  }
}

function renderShell() {
  const me = S.me;
  $("#app").replaceChildren(
    h("header", { class: "top" },
      h("div", { class: "logo" }, h("img", { src: icon("gem") }), "ocean", h("small", {}, me.server)),
      h("div", { class: "spacer" }),
      h("div", { id: "luck" }),
      h("div", { class: "balance", title: "Wallet" }, h("img", { src: icon("dollar") }), h("span", { id: "bal" }, money(me.wallet))),
      h("div", { class: "user" }, h("img", { src: me.avatar }), h("span", {}, me.name),
        h("button", { class: "linkish", onclick: () => logout() }, "Log out"))),
    h("div", { class: "layout" }, h("nav", { class: "nav", id: "nav" }), h("main", { class: "main", id: "main" })));
  renderNav();
  openGame(S.game);
  renderLuck(S.me.luck);
  if (S.me.welcome) showWelcome();
}

// ------------------------------------------------------------------ luck badge
let luckTimer;
function renderLuck(luck) {
  const slot = $("#luck");
  clearInterval(luckTimer);
  if (!slot) return;
  if (!luck || luck.seconds_left <= 0) return slot.replaceChildren();
  const ends = Date.now() + luck.seconds_left * 1000;
  const time = h("span");
  slot.replaceChildren(h("div", { class: "luck", title: `Every website game rolls ${luck.mult} times and keeps your best result. Website games only, not Discord.` },
    h("img", { src: icon("star") }), `${luck.mult}x luck`, time));
  const tick = () => {
    const left = Math.max(0, Math.round((ends - Date.now()) / 1000));
    time.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    if (!left) { clearInterval(luckTimer); slot.replaceChildren(); toast("Your luck boost ran out", "ok"); }
  };
  tick();
  luckTimer = setInterval(tick, 1000);
}

// ------------------------------------------------------------------ welcome reward
const PRIZES = {
  cash500: ["$500", "cash"], cash1000: ["$1,000", "cash"], cash3000: ["$3,000", "cash"], cash5000: ["$5,000", "cash"],
  luck5: ["5x", "luck · 10 min"], luck20: ["20x", "luck · 5 min"],
};
const REEL = ["cash500", "cash1000", "cash3000", "cash500", "luck5", "cash1000", "cash5000", "cash500", "cash1000", "luck20", "cash3000", "cash1000"];

function showWelcome() {
  const PANEL = 110, REPEAT = 10;
  const strip = h("div", { class: "reel-v" }, Array.from({ length: REEL.length * REPEAT }, (_, i) => {
    const key = REEL[i % REEL.length];
    const cls = key.startsWith("luck") ? key : i % 2 ? "c1" : "c0";
    return h("div", { class: "panel " + cls }, h("b", {}, PRIZES[key][0]), h("small", {}, PRIZES[key][1]));
  }));
  const frame = h("div", { class: "frame" });
  const win = h("div", { class: "window" }, strip, frame);
  const knob = h("div", { class: "knob" });
  const lever = h("div", { class: "lever" }, h("div", { class: "slot" }), knob);
  const hint = h("div", { class: "lever-hint" }, "Pull the lever");
  const result = h("div", { class: "welcome-result" });
  const done = h("button", { class: "btn primary big", style: "display:none" }, "Start playing");
  const overlay = h("div", { class: "overlay" }, h("div", { class: "welcome" },
    h("img", { src: icon("gem"), style: "width:44px;height:44px" }),
    h("h2", {}, "Thanks for using ocean"),
    h("p", {}, "Here's a free reward to get you started. Pull the lever down to spin."),
    h("div", { class: "machine" }, win, h("div", { style: "display:flex;flex-direction:column;align-items:center;gap:8px" }, lever, hint)),
    result, done));
  document.body.append(overlay);

  const place = (idx, animate) => {
    strip.style.transition = animate ? "transform 4.4s cubic-bezier(.1,.7,.1,1)" : "none";
    strip.style.transform = `translateY(${330 / 2 - PANEL / 2 - idx * PANEL}px)`;
  };
  place(REEL.length + 1, false);

  const MAX = 214;
  let pulled = false, dragging = false, startY = 0;
  const setKnob = (y) => (knob.style.top = y + "px");
  knob.addEventListener("pointerdown", (e) => {
    if (pulled) return;
    dragging = true; startY = e.clientY; knob.classList.add("drag"); knob.setPointerCapture(e.pointerId);
  });
  knob.addEventListener("pointermove", (e) => {
    if (dragging) setKnob(Math.max(0, Math.min(MAX, e.clientY - startY)));
  });
  knob.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false; knob.classList.remove("drag");
    const y = Math.max(0, e.clientY - startY);
    if (y > MAX * 0.6 || y < 6) pull(); else setKnob(0);   // a full pull or a simple click both work
  });

  async function pull() {
    if (pulled) return;
    pulled = true; lever.classList.add("used"); hint.textContent = "Spinning...";
    setKnob(MAX); await sleep(220); setKnob(0);
    let data;
    try { data = await api("/api/welcome/spin"); }
    catch (e) { toast(e.message); overlay.remove(); return; }
    const spots = REEL.map((k, i) => (k === data.prize ? i : -1)).filter((i) => i >= 0);
    const target = REEL.length * (REPEAT - 2) + spots[Math.floor(Math.random() * spots.length)];
    place(target, true);
    await sleep(4600);
    frame.classList.add("won"); hint.textContent = "";
    if (data.luck) {
      result.replaceChildren(h("h3", {}, `${data.luck.mult}x luck for ${Math.round(data.luck.seconds_left / 60)} minutes`),
        h("p", {}, `Every game here rolls ${data.luck.mult} times and keeps your best result. Works on website games only, not in Discord.`));
      renderLuck(data.luck);
    } else {
      result.replaceChildren(h("h3", {}, `You won ${data.label}`), h("p", {}, "Added to your wallet."));
    }
    S.me.welcome = false;
    done.style.display = "";
  }
  done.onclick = () => overlay.remove();
}

function renderNav() {
  const nav = $("#nav");
  nav.replaceChildren();
  for (const group of ["Originals", "Table", "Classic"]) {
    nav.append(h("h4", {}, group));
    for (const g of GAMES.filter((x) => x.group === group)) {
      nav.append(h("a", { class: g.id === S.game ? "on" : "", onclick: () => openGame(g.id) },
        h("img", { src: icon(g.icon) }), g.name, (S.me.active || []).includes(g.id) ? h("span", { class: "dot" }) : null));
    }
  }
}

let cleanup = null;
function openGame(id) {
  const g = GAMES.find((x) => x.id === id) || GAMES[0];
  if (cleanup) { cleanup(); cleanup = null; }
  S.game = g.id;
  localStorage.setItem("ocean_game", g.id);
  renderNav();
  const controls = h("div", { class: "controls" });
  const stage = h("div", { class: "stage" });
  $("#main").replaceChildren(
    h("div", { class: "game-head" }, h("img", { src: icon(g.icon) }), h("div", {}, h("h2", {}, g.name), h("p", {}, g.desc))),
    h("div", { class: "game" }, controls, stage));
  cleanup = g.render(controls, stage) || null;
}

// ------------------------------------------------------------------ shared controls
function field(label, ...kids) { return h("div", { class: "field" }, h("label", {}, label), ...kids); }

function betField() {
  const input = h("input", { class: "input", type: "number", min: "1", step: "1", value: localStorage.getItem("ocean_bet") || "100" });
  const set = (v) => { input.value = Math.max(1, Math.floor(v)); localStorage.setItem("ocean_bet", input.value); };
  input.addEventListener("change", () => set(Number(input.value) || 1));
  const el = field("Bet", h("div", { class: "input-row" }, input,
    h("button", { class: "btn", onclick: () => set((Number(input.value) || 2) / 2) }, "½"),
    h("button", { class: "btn", onclick: () => set((Number(input.value) || 1) * 2) }, "2x"),
    h("button", { class: "btn", onclick: () => set(S.me.wallet || 1) }, "Max")));
  return {
    el,
    get() {
      const v = Math.floor(Number(input.value));
      if (!v || v < 1) { toast("Enter a bet"); return null; }
      localStorage.setItem("ocean_bet", String(v));
      return v;
    },
    lock(on) { el.querySelectorAll("input,button").forEach((x) => (x.disabled = on)); },
  };
}

function segmented(options, value, onchange, wrap) {
  const box = h("div", { class: "seg" + (wrap ? " wrap" : "") });
  let current = value;
  const draw = () => {
    box.replaceChildren(...options.map(([v, label]) => h("button", {
      class: "btn" + (v === current ? " sel" : ""), onclick: () => { current = v; draw(); onchange && onchange(v); },
    }, label)));
  };
  draw();
  return { el: box, get: () => current, set: (v) => { current = v; draw(); }, lock: (on) => box.querySelectorAll("button").forEach((b) => (b.disabled = on)) };
}

function stat(label, value) {
  const b = h("b", {}, value);
  return { el: h("div", { class: "stat" }, h("span", {}, label), b), set: (v) => (b.textContent = v) };
}

function showResult(el, data, extra) {
  const won = data.payout > data.bet, even = data.payout === data.bet;
  el.className = "result " + (won ? "win" : even ? "" : "lose");
  el.replaceChildren(
    ...[won ? `You won ${money(data.profit)}` : even ? "Bet returned" : `You lost ${money(data.bet - data.payout)}`,
      extra ? h("small", {}, extra) : null].filter(Boolean));
}

async function guarded(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message); } finally { btn.disabled = false; }
}

function cardEl(card, opts = {}) {
  const [rank, suit] = card;
  const red = suit === "♥" || suit === "♦";
  return h("div", { class: "pcard" + (red ? " red" : "") + (opts.big ? " big" : "") }, h("div", {}, rank), h("div", { class: "s" }, suit));
}
const hiddenCard = () => h("div", { class: "pcard hidden" }, h("div", {}, "?"), h("div", { class: "s" }, "?"));

// ------------------------------------------------------------------ games
const GAMES = [
  // ================================================================ crash
  {
    id: "crash", name: "Crash", icon: "chart", group: "Originals", desc: "Cash out before it crashes.",
    render(ctrl, stage) {
      const bet = betField();
      const auto = h("input", { class: "input", type: "number", min: "1.01", step: "0.01", placeholder: "Off" });
      const btn = h("button", { class: "btn primary big" }, "Bet");
      const profit = stat("Profit on cash out", "-");
      ctrl.append(bet.el, field("Auto cash out", auto, h("div", { class: "hint" }, "Optional, e.g. 2.00")), h("div", { class: "stats" }, profit.el), btn);

      const canvas = h("canvas", { width: 760, height: 380 });
      const mult = h("div", { class: "crash-mult" }, "1.00x");
      const result = h("div", { class: "result" });
      const history = h("div", { class: "seg", style: "width:100%;max-width:760px" });
      stage.append(h("div", { class: "crash-box" }, canvas, mult), result, history);
      const ctx = canvas.getContext("2d");
      let round = null, raf = 0, poll = 0, betAmount = 0, alive = true;
      const recent = JSON.parse(localStorage.getItem("ocean_crash_hist") || "[]");
      const drawHistory = () => history.replaceChildren(...recent.slice(-8).map((p) => h("div", { class: "stat", style: "text-align:center" }, h("b", { style: p >= 2 ? "color:var(--accent-2)" : "color:var(--muted)" }, p.toFixed(2) + "x"))));
      drawHistory();

      function draw(t, g, dead) {
        const W = canvas.width, H = canvas.height, pad = 40;
        ctx.clearRect(0, 0, W, H);
        const maxT = Math.max(8, t * 1.15), maxM = Math.max(2, Math.exp(g * maxT));
        ctx.strokeStyle = "#26262d"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(pad, 10); ctx.lineTo(pad, H - pad); ctx.lineTo(W - 10, H - pad); ctx.stroke();
        ctx.fillStyle = "#8a8a96"; ctx.font = "12px Inter";
        for (const m of [1, (1 + maxM) / 2, maxM]) {
          const y = H - pad - ((m - 1) / (maxM - 1)) * (H - pad - 20);
          ctx.fillText(m.toFixed(1) + "x", 4, y + 4);
        }
        ctx.beginPath();
        for (let i = 0; i <= 120; i++) {
          const tt = (t * i) / 120, m = Math.exp(g * tt);
          const x = pad + (tt / maxT) * (W - pad - 20), y = H - pad - ((m - 1) / (maxM - 1)) * (H - pad - 20);
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        }
        ctx.strokeStyle = dead ? "#e5484d" : "#8b5cf6"; ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.stroke();
      }
      draw(0, 0.09, false);

      function loop() {
        if (!round || !alive) return;
        const t = (performance.now() - round.start) / 1000;
        const m = Math.floor(Math.exp(round.g * t) * 100) / 100;
        mult.textContent = m.toFixed(2) + "x";
        profit.set(money(betAmount * m - betAmount));
        draw(t, round.g, false);
        raf = requestAnimationFrame(loop);
      }
      function finish(data) {
        cancelAnimationFrame(raf); clearInterval(poll);
        const t = Math.log(data.cashed || data.point || 1) / (round ? round.g : 0.09);
        round = null;
        if (data.cashed) {
          mult.className = "crash-mult cashed"; mult.textContent = data.cashed.toFixed(2) + "x";
          showResult(result, data, data.point ? `Crashed at ${data.point.toFixed(2)}x` : "Auto cash out hit");
        } else {
          mult.className = "crash-mult dead"; mult.textContent = (data.point || 1).toFixed(2) + "x";
          showResult(result, data, "Crashed before you cashed out");
        }
        draw(Math.max(t, 0.01), 0.09, !data.cashed);
        recent.push(data.point || data.cashed || 1); localStorage.setItem("ocean_crash_hist", JSON.stringify(recent.slice(-20))); drawHistory();
        btn.textContent = "Bet"; btn.className = "btn primary big"; bet.lock(false); auto.disabled = false; profit.set("-");
      }
      function settledByBot(balance) {
        // The bot ends rounds on its own the moment they crash (or hit auto cash out).
        // If that happens between our checks, the round is gone, so read the outcome from the balance.
        if (!round) return;
        const payout = Math.max(0, (balance ?? round.afterBet) - round.afterBet);
        const cashed = payout > 0 && betAmount ? Math.floor((payout / betAmount) * 100) / 100 : null;
        finish({ bet: betAmount, payout, profit: payout - betAmount, cashed, point: cashed ? null : round.lastMult });
      }
      function begin(elapsed, g, afterBet) {
        round = { start: performance.now() - elapsed * 1000, g, afterBet: afterBet ?? S.me.wallet, lastMult: 1 };
        mult.className = "crash-mult"; result.textContent = "";
        btn.textContent = "Cash out"; btn.className = "btn primary big"; bet.lock(true); auto.disabled = true;
        loop();
        poll = setInterval(async () => {
          try {
            const s = await api("/api/crash/status");
            if (!round) return;
            if (s.none) settledByBot(s.balance);
            else if (s.over) finish(s);
            else round.lastMult = s.mult;
          } catch { }
        }, 400);
      }
      btn.onclick = () => guarded(btn, async () => {
        if (round) {
          try { finish(await api("/api/crash/cashout")); }
          catch (e) {
            if (!/no game/i.test(e.message)) throw e;
            const s = await api("/api/crash/status");    // already settled by the bot
            settledByBot(s.balance);
          }
          return;
        }
        const b = bet.get(); if (!b) return;
        const a = auto.value ? Number(auto.value) : null;
        const d = await api("/api/crash/start", { bet: b, auto: a });
        betAmount = b; begin(0, d.growth, d.balance);
      });
      api("/api/crash/status").then((s) => { if (!s.over) { betAmount = 0; begin(s.elapsed, s.growth); } }).catch(() => { });
      return () => { alive = false; cancelAnimationFrame(raf); clearInterval(poll); };
    },
  },

  // ================================================================ mines
  {
    id: "mines", name: "Mines", icon: "gem", group: "Originals", desc: "Find gems, dodge mines, cash out anytime.",
    render(ctrl, stage) {
      const bet = betField();
      const minesIn = h("input", { class: "input", type: "number", min: "1", max: "24", value: "3" });
      const btn = h("button", { class: "btn primary big" }, "Start");
      const multS = stat("Multiplier", "1.00x"), nextS = stat("Next gem", "-");
      ctrl.append(bet.el, field("Mines", minesIn), h("div", { class: "stats" }, multS.el, nextS.el), btn);
      const grid = h("div", { class: "grid mines" });
      const result = h("div", { class: "result" });
      stage.append(grid, result);
      let game = null;

      function draw(over) {
        grid.replaceChildren(...Array.from({ length: 25 }, (_, i) => {
          const revealed = game && game.revealed.includes(i);
          if (over) {
            const bomb = over.bombs.includes(i);
            return h("div", { class: "tile off " + (bomb ? (i === over.hit ? "boom" : "faded") : revealed ? "gem" : "faded") },
              h("img", { src: icon(bomb ? "bomb" : "gem") }));
          }
          if (revealed) return h("div", { class: "tile off gem" }, h("img", { src: icon("gem") }));
          return h("div", { class: "tile" + (game ? "" : " off"), onclick: () => game && pick(i) });
        }));
      }
      function sync() {
        multS.set(game ? game.mult.toFixed(2) + "x" : "1.00x");
        nextS.set(game ? game.next.toFixed(2) + "x" : "-");
        btn.textContent = game ? `Cash out ${money(game.bet * game.mult)}` : "Start";
        btn.disabled = game ? game.revealed.length === 0 : false;
        bet.lock(!!game); minesIn.disabled = !!game;
      }
      async function pick(i) {
        try {
          const d = await api("/api/mines/pick", { tile: i });
          if (d.over) {
            const g = d.game; game = null;
            draw({ bombs: d.bombs, hit: d.hit });
            grid.querySelectorAll(".tile").forEach((t, idx) => { if (g.revealed.includes(idx)) t.className = "tile off gem"; });
            showResult(result, d, d.hit != null ? "You hit a mine" : `${g.revealed.length} gems at ${g.mult.toFixed(2)}x`); sync();
          }
          else { game = d.game; draw(); sync(); }
        } catch (e) { toast(e.message); }
      }
      btn.onclick = () => guarded(btn, async () => {
        if (game) {
          const d = await api("/api/mines/cashout"); const g = d.game; game = null;
          draw({ bombs: d.bombs }); grid.querySelectorAll(".tile").forEach((t, idx) => { if (g.revealed.includes(idx)) t.className = "tile off gem"; });
          showResult(result, d, `${g.revealed.length} gem${g.revealed.length === 1 ? "" : "s"} at ${g.mult.toFixed(2)}x`); sync(); return;
        }
        const b = bet.get(); if (!b) return;
        const d = await api("/api/mines/start", { bet: b, mines: Number(minesIn.value) || 3 });
        game = d.game; result.textContent = d.resumed ? "Resumed your game" : ""; result.className = "result"; draw(); sync();
      });
      draw(); sync();
      api("/api/mines/state").then((d) => { if (d.game) { game = d.game; minesIn.value = game.mines; draw(); sync(); } }).catch(() => { });
    },
  },

  // ================================================================ towers
  {
    id: "towers", name: "Towers", icon: "tower", group: "Originals", desc: "Climb 8 floors. Each safe tile multiplies.",
    render(ctrl, stage) {
      const MODES = { easy: [4, 1], medium: [3, 1], hard: [2, 1], expert: [3, 2] };
      const bet = betField();
      const mode = segmented([["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"], ["expert", "Expert"]], "medium", () => draw());
      const btn = h("button", { class: "btn primary big" }, "Start");
      const multS = stat("Multiplier", "1.00x"), floorS = stat("Floor", "0 / 8");
      ctrl.append(bet.el, field("Difficulty", mode.el), h("div", { class: "stats" }, multS.el, floorS.el), btn);
      const tower = h("div", { class: "tower" });
      const result = h("div", { class: "result" });
      stage.append(tower, result);
      let game = null;

      function draw(over) {
        const [tiles, bombs] = game ? [game.tiles, 0] : MODES[mode.get()];
        const step = game ? game.step : MODES[mode.get()][0] / (MODES[mode.get()][0] - MODES[mode.get()][1]);
        const picks = game ? game.picks : over ? over.picks : [];
        const t = game ? game.tiles : over ? over.tiles : tiles;
        tower.replaceChildren(...Array.from({ length: 8 }, (_, f) => {
          const current = game && f === picks.length;
          const row = h("div", { class: "row" + (current ? " current" : "") });
          for (let i = 0; i < t; i++) {
            let cls = "tile off", content = "";
            if (f < picks.length && picks[f] === i) {
              const lostHere = over && over.lost && f === picks.length - 1;
              cls = "tile off " + (lostHere ? "boom" : "gem"); content = h("img", { src: icon(lostHere ? "bomb" : "gem") });
            } else if (over && over.layout && over.layout[f].includes(i)) {
              cls = "tile off faded"; content = h("img", { src: icon("bomb") });
            } else if (current) {
              cls = "tile";
            }
            row.append(h("div", { class: cls, onclick: current ? () => pick(i) : null }, content));
          }
          row.append(h("span", { class: "m" }, Math.pow(step, f + 1).toFixed(2) + "x"));
          return row;
        }));
      }
      function sync() {
        multS.set(game ? game.mult.toFixed(2) + "x" : "1.00x");
        floorS.set(`${game ? game.picks.length : 0} / 8`);
        btn.textContent = game ? `Cash out ${money(game.bet * game.mult)}` : "Start";
        btn.disabled = game ? game.picks.length === 0 : false;
        bet.lock(!!game); mode.lock(!!game);
      }
      async function pick(i) {
        try {
          const d = await api("/api/towers/pick", { tile: i });
          if (d.over) {
            const g = d.game, lost = d.payout === 0; game = null;
            draw({ picks: g.picks, tiles: g.tiles, layout: d.layout, lost });
            showResult(result, d, lost ? `Fell on floor ${g.picks.length}` : "Reached the top"); sync();
          } else { game = d.game; draw(); sync(); }
        } catch (e) { toast(e.message); }
      }
      btn.onclick = () => guarded(btn, async () => {
        if (game) {
          const d = await api("/api/towers/cashout"); const g = d.game; game = null;
          draw({ picks: g.picks, tiles: g.tiles, layout: d.layout }); showResult(result, d, `${g.picks.length} floors at ${g.mult.toFixed(2)}x`); sync(); return;
        }
        const b = bet.get(); if (!b) return;
        const d = await api("/api/towers/start", { bet: b, mode: mode.get() });
        game = d.game; mode.set(game.mode); result.textContent = ""; draw(); sync();
      });
      draw(); sync();
      api("/api/towers/state").then((d) => { if (d.game) { game = d.game; mode.set(game.mode); draw(); sync(); } }).catch(() => { });
    },
  },

  // ================================================================ plinko
  {
    id: "plinko", name: "Plinko", icon: "plinko", group: "Originals", desc: "Drop balls down the pegs.",
    render(ctrl, stage) {
      const TABLES = {
        low: [5.66, 2.12, 1.11, 1.01, 0.51, 1.01, 1.11, 2.12, 5.66],
        medium: [13.14, 3.03, 1.31, 0.71, 0.4, 0.71, 1.31, 3.03, 13.14],
        high: [29.27, 4.04, 1.51, 0.3, 0.2, 0.3, 1.51, 4.04, 29.27],
      };
      const bet = betField();
      const risk = segmented([["low", "Low"], ["medium", "Medium"], ["high", "High"]], "medium", () => drawBoard());
      const btn = h("button", { class: "btn primary big" }, "Drop ball");
      ctrl.append(bet.el, field("Risk", risk.el), btn);
      const canvas = h("canvas", { width: 560, height: 470 });
      const result = h("div", { class: "result" });
      stage.append(canvas, result);
      const ctx = canvas.getContext("2d");
      const ROWS = 8, GAP = 54, TOP = 40, ROWGAP = 44, CX = 280;
      let table = TABLES.medium, balls = [], flash = {}, raf = 0, alive = true;

      const pegX = (r, i) => CX + (i - (r + 2) / 2) * GAP;
      function drawBoard() {
        if (!balls.length) table = TABLES[risk.get()];
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#3a3a44";
        for (let r = 0; r < ROWS; r++) for (let i = 0; i < r + 3; i++) { ctx.beginPath(); ctx.arc(pegX(r, i), TOP + r * ROWGAP, 5, 0, 7); ctx.fill(); }
        const by = TOP + ROWS * ROWGAP;
        table.forEach((m, k) => {
          const x = CX + (k - 4) * GAP;
          const hot = flash[k] && performance.now() - flash[k] < 400;
          ctx.fillStyle = hot ? "#8b5cf6" : `rgba(124,58,237,${0.12 + Math.min(1, m / 15) * 0.55})`;
          ctx.beginPath(); ctx.roundRect(x - GAP / 2 + 3, by, GAP - 6, 32, 7); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.font = "700 12px Inter"; ctx.textAlign = "center";
          ctx.fillText(m + "x", x, by + 21);
        });
        for (const b of balls) {
          const seg = Math.min(b.points.length - 2, Math.floor(b.t));
          const f = b.t - seg, p0 = b.points[seg], p1 = b.points[seg + 1];
          const x = p0[0] + (p1[0] - p0[0]) * f, y = p0[1] + (p1[1] - p0[1]) * f - Math.sin(Math.PI * f) * 14;
          ctx.fillStyle = "#a78bfa"; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill();
        }
      }
      function tick() {
        if (!alive) return;
        const now = performance.now();
        for (const b of balls) b.t = (now - b.start) / 120;
        for (const b of balls.filter((b) => b.t >= b.points.length - 1)) {
          flash[b.slot] = now; showResult(result, b.data, `${b.data.mult}x`); setBalance(b.data.balance);
        }
        balls = balls.filter((b) => b.t < b.points.length - 1);
        drawBoard();
        raf = requestAnimationFrame(tick);
      }
      btn.onclick = async () => {
        const b = bet.get(); if (!b) return;
        try {
          const before = S.me.wallet;
          const d = await api("/api/play/plinko", { bet: b, risk: risk.get() });
          setBalance(before - b);           // show the bet leaving; winnings land with the ball
          table = d.table;
          const pts = [[CX, TOP - 30]]; let rights = 0;
          for (let r = 0; r < ROWS; r++) { pts.push([CX + (rights - r / 2) * GAP, TOP + r * ROWGAP - 12]); rights += d.path[r]; }
          pts.push([CX + (d.slot - 4) * GAP, TOP + ROWS * ROWGAP + 8]);
          balls.push({ points: pts, start: performance.now(), t: 0, slot: d.slot, data: d });
        } catch (e) { toast(e.message); }
      };
      tick();
      return () => { alive = false; cancelAnimationFrame(raf); };
    },
  },

  // ================================================================ dice
  {
    id: "dice", name: "Dice", icon: "dice", group: "Originals", desc: "Roll over or under your number.",
    render(ctrl, stage) {
      const bet = betField();
      const dir = segmented([["over", "Roll over"], ["under", "Roll under"]], "over", () => sync());
      const slider = h("input", { type: "range", min: "2", max: "98", step: "1", value: "50" });
      const target = h("b", {}, "50");
      const chanceS = stat("Win chance", "50%"), multS = stat("Payout", "2.00x");
      const btn = h("button", { class: "btn primary big" }, "Roll");
      ctrl.append(bet.el, field("Direction", dir.el), field("Target", h("div", { style: "display:flex;gap:12px;align-items:center" }, slider, target)),
        h("div", { class: "stats" }, chanceS.el, multS.el), btn);
      const big = h("div", { class: "huge" }, "0.00");
      const zone = h("div", { class: "zone" }), marker = h("div", { class: "marker", style: "left:0%" }, "0.00");
      const result = h("div", { class: "result" });
      stage.append(big, h("div", { style: "height:30px" }), h("div", { class: "dice-bar" }, zone, marker),
        h("div", { class: "dice-scale" }, h("span", {}, "0"), h("span", {}, "25"), h("span", {}, "50"), h("span", {}, "75"), h("span", {}, "100")), result);
      function sync() {
        const t = Number(slider.value); target.textContent = t;
        const chance = dir.get() === "over" ? 100 - t : t;
        chanceS.set(chance + "%"); multS.set((100 / chance).toFixed(2) + "x");
        zone.style.left = dir.get() === "over" ? t + "%" : "0%";
        zone.style.width = chance + "%";
      }
      slider.oninput = sync; sync();
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/dice", { bet: b, direction: dir.get(), target: Number(slider.value) });
        marker.style.left = d.roll + "%"; marker.textContent = d.roll.toFixed(2);
        big.textContent = d.roll.toFixed(2); big.className = "huge " + (d.payout ? "win" : "lose");
        showResult(result, d);
      });
    },
  },

  // ================================================================ limbo
  {
    id: "limbo", name: "Limbo", icon: "up", group: "Originals", desc: "Win your target if the result reaches it.",
    render(ctrl, stage) {
      const bet = betField();
      const target = h("input", { class: "input", type: "number", min: "1.01", step: "0.01", value: "2" });
      const chanceS = stat("Win chance", "50%"), payS = stat("Payout", "-");
      const btn = h("button", { class: "btn primary big" }, "Play");
      ctrl.append(bet.el, field("Target multiplier", target), h("div", { class: "stats" }, chanceS.el, payS.el), btn);
      const big = h("div", { class: "huge" }, "1.00x");
      const result = h("div", { class: "result" });
      stage.append(big, result);
      const sync = () => { const t = Math.max(1.01, Number(target.value) || 1.01); chanceS.set((100 / t).toFixed(2) + "%"); payS.set(t.toFixed(2) + "x"); };
      target.oninput = sync; sync();
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/limbo", { bet: b, target: Number(target.value) });
        big.className = "huge";
        const start = performance.now(), dur = 650, end = d.result;
        await new Promise((res) => {
          const step = (now) => {
            const f = Math.min(1, (now - start) / dur);
            big.textContent = Math.exp(Math.log(end) * (1 - Math.pow(1 - f, 3))).toFixed(2) + "x";
            f < 1 ? requestAnimationFrame(step) : res();
          };
          requestAnimationFrame(step);
        });
        big.className = "huge " + (d.payout ? "win" : "lose");
        showResult(result, d, `Target ${d.target.toFixed(2)}x`);
      });
    },
  },

  // ================================================================ wheel
  {
    id: "wheel", name: "Wheel", icon: "wheel", group: "Originals", desc: "Spin for a multiplier.",
    render(ctrl, stage) {
      const bet = betField();
      const risk = segmented([["low", "Low"], ["medium", "Medium"], ["high", "High"]], "medium");
      const btn = h("button", { class: "btn primary big" }, "Spin");
      ctrl.append(bet.el, field("Risk", risk.el), btn);
      const strip = h("div", { class: "strip" });
      const reel = h("div", { class: "reel" }, strip, h("div", { class: "pointer" }));
      const big = h("div", { class: "huge" }, "-");
      const result = h("div", { class: "result" });
      stage.append(big, reel, result);
      const CELL = 92, REPEAT = 8;
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/wheel", { bet: b, risk: risk.get() });
        const segs = d.segments;
        strip.replaceChildren(...Array.from({ length: segs.length * REPEAT }, (_, i) => {
          const m = segs[i % segs.length];
          return h("div", { class: "cell" + (m ? "" : " zero") }, m + "x");
        }));
        const W = reel.clientWidth;
        const startIdx = (d.index + 3) % segs.length;
        strip.style.transition = "none";
        strip.style.transform = `translateX(${W / 2 - (startIdx + 0.5) * CELL}px)`;
        void strip.offsetWidth;
        const finalIdx = segs.length * (REPEAT - 2) + d.index;
        strip.style.transition = "transform 2.6s cubic-bezier(.12,.75,.15,1)";
        strip.style.transform = `translateX(${W / 2 - (finalIdx + 0.5) * CELL}px)`;
        big.className = "huge"; big.textContent = "..."; result.textContent = "";
        await sleep(2700);
        big.textContent = d.mult + "x"; big.className = "huge " + (d.payout > d.bet ? "win" : "lose");
        showResult(result, d);
      });
    },
  },

  // ================================================================ keno
  {
    id: "keno", name: "Keno", icon: "grid", group: "Originals", desc: "Pick up to 10 numbers. 10 are drawn.",
    render(ctrl, stage) {
      const bet = betField();
      const picks = new Set();
      const countS = stat("Picked", "0 / 10");
      const btn = h("button", { class: "btn primary big" }, "Play");
      const quick = h("button", { class: "btn" }, "Quick pick"), clear = h("button", { class: "btn" }, "Clear");
      const pays = h("div", { class: "hint" }, "Pick numbers to play.");
      ctrl.append(bet.el, h("div", { class: "seg" }, quick, clear), h("div", { class: "stats" }, countS.el), field("Payouts", pays), btn);
      const grid = h("div", { class: "grid keno" });
      const result = h("div", { class: "result" });
      stage.append(grid, result);
      let busy = false;
      const tiles = Array.from({ length: 40 }, (_, i) => h("div", { class: "tile", onclick: () => toggle(i + 1) }, i + 1));
      grid.append(...tiles);
      function paint(drawn = new Set()) {
        tiles.forEach((t, i) => {
          const n = i + 1, p = picks.has(n), d = drawn.has(n);
          t.className = "tile" + (d && p ? " hit" : p ? " picked" : d ? " drawn" : "");
        });
        countS.set(picks.size + " / 10");
      }
      function toggle(n) {
        if (busy) return;
        if (picks.has(n)) picks.delete(n); else if (picks.size < 10) picks.add(n); else toast("Max 10 numbers");
        paint();
      }
      quick.onclick = () => { if (busy) return; const n = picks.size || 5; picks.clear(); while (picks.size < n) picks.add(1 + Math.floor(Math.random() * 40)); paint(); };
      clear.onclick = () => { if (!busy) { picks.clear(); paint(); } };
      btn.onclick = () => guarded(btn, async () => {
        if (!picks.size) return toast("Pick some numbers first");
        const b = bet.get(); if (!b) return;
        busy = true;
        try {
          const d = await api("/api/play/keno", { bet: b, picks: [...picks] });
          paint(); result.textContent = "";
          const shown = new Set();
          for (const n of d.drawn) { shown.add(n); paint(shown); await sleep(110); }
          pays.textContent = d.table.map((m, hits) => (m ? `${hits} hits ${m}x` : null)).filter(Boolean).join("  ·  ");
          showResult(result, d, `${d.hits.length} of ${picks.size} hit, ${d.mult}x`);
        } finally { busy = false; }
      });
      paint();
    },
  },

  // ================================================================ blackjack
  {
    id: "blackjack", name: "Blackjack", icon: "cards", group: "Table", desc: "Wins pay 1.75x. A natural blackjack pays 2.5x.",
    render(ctrl, stage) {
      const bet = betField();
      const deal = h("button", { class: "btn primary big" }, "Deal");
      const hit = h("button", { class: "btn" }, "Hit"), stand = h("button", { class: "btn" }, "Stand"), dbl = h("button", { class: "btn" }, "Double");
      const actions = h("div", { class: "seg" }, hit, stand, dbl);
      ctrl.append(bet.el, deal, actions, h("div", { class: "hint" }, "Wins pay 1.75x, blackjack 2.5x. Dealer stands on 17."));
      const dLabel = h("div", { class: "hand-label" }, "Dealer"), dHand = h("div", { class: "hand" });
      const pLabel = h("div", { class: "hand-label" }, "You"), pHand = h("div", { class: "hand" });
      const result = h("div", { class: "result" });
      stage.append(dLabel, dHand, h("div", { style: "height:8px" }), pLabel, pHand, result);
      let active = false;
      function draw(g, over) {
        dHand.replaceChildren(...g.dealer.map((c) => cardEl(c)), ...(over ? [] : [hiddenCard()]));
        pHand.replaceChildren(...g.player.map((c) => cardEl(c)));
        dLabel.replaceChildren("Dealer", h("b", {}, over ? g.dealer_total : "?"));
        pLabel.replaceChildren("You", h("b", {}, g.player_total));
      }
      function sync() {
        deal.disabled = active; bet.lock(active);
        hit.disabled = stand.disabled = !active; dbl.disabled = !active;
      }
      function handle(d) {
        draw(d.game, d.over);
        active = !d.over;
        if (d.over) showResult(result, d, d.note); else { result.textContent = ""; dbl.disabled = !d.game.can_double; }
        sync(); if (active) dbl.disabled = !d.game.can_double;
      }
      deal.onclick = () => guarded(deal, async () => { const b = bet.get(); if (!b) return; handle(await api("/api/blackjack/start", { bet: b })); });
      hit.onclick = () => guarded(hit, async () => handle(await api("/api/blackjack/hit")));
      stand.onclick = () => guarded(stand, async () => handle(await api("/api/blackjack/stand")));
      dbl.onclick = () => guarded(dbl, async () => handle(await api("/api/blackjack/double")));
      sync();
      api("/api/blackjack/state").then((d) => { if (d.game) handle({ over: false, game: d.game }); }).catch(() => { });
    },
  },

  // ================================================================ baccarat
  {
    id: "baccarat", name: "Baccarat", icon: "cards", group: "Table", desc: "Player 1:1, banker 0.95:1, tie 8:1.",
    render(ctrl, stage) {
      const bet = betField();
      const side = segmented([["player", "Player"], ["banker", "Banker"], ["tie", "Tie"]], "player");
      const btn = h("button", { class: "btn primary big" }, "Deal");
      ctrl.append(bet.el, field("Bet on", side.el), btn);
      const pLabel = h("div", { class: "hand-label" }, "Player"), pHand = h("div", { class: "hand" });
      const bLabel = h("div", { class: "hand-label" }, "Banker"), bHand = h("div", { class: "hand" });
      const result = h("div", { class: "result" });
      stage.append(pLabel, pHand, h("div", { style: "height:8px" }), bLabel, bHand, result);
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/baccarat", { bet: b, side: side.get() });
        pHand.replaceChildren(); bHand.replaceChildren(); result.textContent = "";
        pLabel.replaceChildren("Player"); bLabel.replaceChildren("Banker");
        const order = [[pHand, d.player[0]], [bHand, d.banker[0]], [pHand, d.player[1]], [bHand, d.banker[1]]];
        if (d.player[2]) order.push([pHand, d.player[2]]);
        if (d.banker[2]) order.push([bHand, d.banker[2]]);
        for (const [hand, c] of order) { hand.append(cardEl(c)); await sleep(380); }
        pLabel.replaceChildren("Player", h("b", {}, d.player_total));
        bLabel.replaceChildren("Banker", h("b", {}, d.banker_total));
        showResult(result, d, d.winner === "tie" ? "Tie" : `${d.winner[0].toUpperCase() + d.winner.slice(1)} wins`);
      });
    },
  },

  // ================================================================ roulette
  {
    id: "roulette", name: "Roulette", icon: "wheel", group: "Table", desc: "European wheel, 0 to 36.",
    render(ctrl, stage) {
      const bet = betField();
      const choice = segmented([["red", "Red"], ["black", "Black"], ["green", "Green"], ["odd", "Odd"], ["even", "Even"], ["low", "1-18"], ["high", "19-36"]], "red", () => (num.value = ""), true);
      const num = h("input", { class: "input", type: "number", min: "0", max: "36", placeholder: "or a number, 0-36 (pays 35:1)" });
      num.oninput = () => choice.set(null);
      const btn = h("button", { class: "btn primary big" }, "Spin");
      ctrl.append(bet.el, field("Bet on", choice.el), num, btn);
      const ball = h("div", { class: "ball idle" }, "?");
      const result = h("div", { class: "result" });
      stage.append(ball, result);
      const color = (n) => (n === 0 ? "green" : RED.has(n) ? "red" : "black");
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const pick = num.value !== "" ? String(Math.floor(Number(num.value))) : choice.get();
        if (!pick) return toast("Pick something to bet on");
        const d = await api("/api/play/roulette", { bet: b, choice: pick });
        result.textContent = "";
        for (let i = 0; i < 18; i++) {
          const n = Math.floor(Math.random() * 37);
          ball.className = "ball " + color(n); ball.textContent = n; await sleep(60 + i * 6);
        }
        ball.className = "ball " + d.color; ball.textContent = d.number;
        showResult(result, d, `${d.number} ${d.color}`);
      });
    },
  },

  // ================================================================ higher or lower
  {
    id: "highlow", name: "Higher or Lower", icon: "up", group: "Table", desc: "Guess the next card. Ties lose.",
    render(ctrl, stage) {
      const bet = betField();
      const start = h("button", { class: "btn primary big" }, "Start");
      const higher = h("button", { class: "btn" }, "Higher"), lower = h("button", { class: "btn" }, "Lower");
      const cash = h("button", { class: "btn" }, "Cash out");
      const multS = stat("Multiplier", "1.00x"), streakS = stat("Streak", "0");
      ctrl.append(bet.el, start, h("div", { class: "seg" }, higher, lower), cash, h("div", { class: "stats" }, multS.el, streakS.el));
      const holder = h("div", { class: "hand" }, hiddenCard());
      const result = h("div", { class: "result" });
      stage.append(holder, result);
      let game = null;
      const NAMES = { 1: "A", 11: "J", 12: "Q", 13: "K" };
      function draw() {
        if (game) holder.replaceChildren(cardEl([NAMES[game.rank] || String(game.rank), game.suit], { big: true }));
        start.disabled = !!game; bet.lock(!!game);
        higher.disabled = !game || !game.higher; lower.disabled = !game || !game.lower;
        higher.textContent = game && game.higher ? `Higher  ${game.higher.toFixed(2)}x` : "Higher";
        lower.textContent = game && game.lower ? `Lower  ${game.lower.toFixed(2)}x` : "Lower";
        cash.disabled = !game || game.streak === 0;
        cash.textContent = game ? `Cash out ${money(game.bet * game.mult)}` : "Cash out";
        multS.set(game ? game.mult.toFixed(2) + "x" : "1.00x"); streakS.set(game ? game.streak : 0);
      }
      async function guess(up) {
        try {
          const d = await api("/api/highlow/guess", { higher: up });
          const g = d.game;
          holder.replaceChildren(cardEl([NAMES[g.rank] || String(g.rank), g.suit], { big: true }));
          if (d.over) { game = null; showResult(result, d, "Wrong guess"); draw(); holder.replaceChildren(cardEl([NAMES[g.rank] || String(g.rank), g.suit], { big: true })); }
          else { game = g; result.className = "result"; result.textContent = "Correct"; draw(); }
        } catch (e) { toast(e.message); }
      }
      higher.onclick = () => guess(true); lower.onclick = () => guess(false);
      start.onclick = () => guarded(start, async () => { const b = bet.get(); if (!b) return; const d = await api("/api/highlow/start", { bet: b }); game = d.game; result.textContent = ""; draw(); });
      cash.onclick = () => guarded(cash, async () => { const d = await api("/api/highlow/cashout"); showResult(result, d, `${d.game.streak} correct`); game = null; draw(); });
      draw();
      api("/api/highlow/state").then((d) => { if (d.game) { game = d.game; draw(); } }).catch(() => { });
    },
  },

  // ================================================================ coinflip
  {
    id: "coinflip", name: "Coinflip", icon: "heads", group: "Classic", desc: "A true 50/50. Pays 1 to 1.",
    render(ctrl, stage) {
      const bet = betField();
      const side = segmented([["heads", "Heads"], ["tails", "Tails"]], "heads");
      const btn = h("button", { class: "btn primary big" }, "Flip");
      ctrl.append(bet.el, field("Side", side.el), btn);
      const coin = h("div", { class: "coin" }, h("img", { src: icon("heads"), class: "front" }), h("img", { src: icon("tails"), class: "back" }));
      const result = h("div", { class: "result" });
      stage.append(h("div", { class: "coin-wrap" }, coin), result);
      let rot = 0;
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/coinflip", { bet: b, side: side.get() });
        result.textContent = "";
        rot = Math.ceil(rot / 360) * 360 + 1800 + (d.result === "tails" ? 180 : 0);
        coin.style.transform = `rotateY(${rot}deg)`;
        await sleep(2250);
        showResult(result, d, `Landed on ${d.result}`);
      });
    },
  },

  // ================================================================ slots
  {
    id: "slots", name: "Slots", icon: "star", group: "Classic", desc: "Three 7s pay 10x, three of a kind 5x, a pair 1.5x.",
    render(ctrl, stage) {
      const bet = betField();
      const btn = h("button", { class: "btn primary big" }, "Spin");
      ctrl.append(bet.el, btn);
      const reels = [0, 1, 2].map(() => h("div", { class: "slot" }, "7"));
      const result = h("div", { class: "result" });
      stage.append(h("div", { class: "slots" }, reels), result);
      const SYM = ["A", "K", "Q", "J", "7"];
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/slots", { bet: b });
        result.textContent = "";
        const timers = reels.map((r) => { r.className = "slot spinning"; return setInterval(() => (r.textContent = SYM[Math.floor(Math.random() * 5)]), 70); });
        for (let i = 0; i < 3; i++) {
          await sleep(650 + i * 300);
          clearInterval(timers[i]); reels[i].textContent = d.reels[i]; reels[i].className = "slot";
        }
        if (d.payout) reels.forEach((r, i) => { if (d.reels.filter((x) => x === d.reels[i]).length > 1) r.className = "slot win"; });
        showResult(result, d, d.mult ? `${d.mult}x` : "No match");
      });
    },
  },

  // ================================================================ race
  {
    id: "race", name: "Horse Race", icon: "flag", group: "Classic", desc: "Pick a horse. Pays 5x.",
    render(ctrl, stage) {
      const bet = betField();
      const horse = segmented([[1, "1"], [2, "2"], [3, "3"], [4, "4"], [5, "5"]], 1, () => paint());
      const btn = h("button", { class: "btn primary big" }, "Race");
      ctrl.append(bet.el, field("Horse", horse.el), btn);
      const lanes = h("div", { class: "lanes" });
      const result = h("div", { class: "result" });
      stage.append(lanes, result);
      let markers = [];
      function paint(pos = [0, 0, 0, 0, 0], len = 24, winner = null) {
        lanes.replaceChildren(...pos.map((p, i) => {
          const m = h("div", { class: "horse", style: `left:${Math.max(3, Math.min(97, (p / len) * 97))}%;background:var(--accent);border-radius:50%;display:grid;place-content:center;color:#fff;font-weight:800;font-size:13px` }, i + 1);
          markers[i] = m;
          return h("div", { class: "lane" + (horse.get() === i + 1 ? " mine" : "") + (winner === i + 1 ? " won" : "") }, h("span", { class: "n" }, i + 1), h("div", { class: "track" }, m));
        }));
      }
      paint();
      btn.onclick = () => guarded(btn, async () => {
        const b = bet.get(); if (!b) return;
        const d = await api("/api/play/race", { bet: b, horse: horse.get() });
        paint(); result.textContent = ""; await sleep(150);
        for (const f of d.frames) {
          f.forEach((p, i) => (markers[i].style.left = Math.max(3, Math.min(97, (p / d.length) * 97)) + "%"));
          await sleep(380);
        }
        paint(d.frames[d.frames.length - 1], d.length, d.winner);
        showResult(result, d, `Horse ${d.winner} wins`);
      });
    },
  },
];

// ------------------------------------------------------------------ boot
async function boot() {
  try {
    const info = await discover();
    S.api = info.api; S.clientId = info.client_id; S.server = info.server;
    let up = await fetch(S.api + "/").then((r) => r.ok).catch(() => false);
    if (!up) {
      const fresh = await discover(true);                   // the bot may have restarted with a new address
      S.api = fresh.api; S.clientId = fresh.client_id; S.server = fresh.server;
      up = await fetch(S.api + "/").then((r) => r.ok).catch(() => false);
    }
    if (!up) return splash("Offline", "The casino is closed right now. It's open whenever the bot is running.",
      h("button", { class: "btn", onclick: () => location.reload() }, "Try again"));
  } catch {
    return splash("Offline", "The casino hasn't been switched on yet.", h("button", { class: "btn", onclick: () => location.reload() }, "Try again"));
  }
  try { await handleCallback(); } catch (e) { toast(e.message); }
  if (!S.token) return renderLogin();
  try {
    S.me = await api("/api/me", null, "GET");
  } catch (e) {
    if (!S.token) return;
    return splash("Can't play", e.message, h("button", { class: "btn", onclick: () => logout() }, "Use another account"));
  }
  renderShell();
}
boot();
