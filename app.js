(() => {
  "use strict";

  const { fields, shuffle, winningLine } = window.BingoGame;
  const { supabaseUrl, publishableKey } = window.BINGO_CONFIG;
  const shared = Boolean(supabaseUrl && publishableKey);
  const incompleteConfig = Boolean(supabaseUrl || publishableKey) && !shared;
  const stateKey = "kowalski-bingo:demo:v1";
  const identityKey = `kowalski-bingo:player:v1:${shared ? supabaseUrl : "demo"}`;
  const identityStorage = shared ? localStorage : sessionStorage;
  const $ = id => document.getElementById(id);
  const themeButton = $("theme-toggle");
  const systemTheme = matchMedia("(prefers-color-scheme: light)");
  let themePreference;
  try { themePreference = localStorage.getItem("kowalski-bingo:theme"); } catch {}
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const label = theme === "dark" ? "Helles Design aktivieren" : "Dunkles Design aktivieren";
    themeButton.setAttribute("aria-label", label);
    themeButton.title = label;
    document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#0c0d13" : "#f5f5fa";
  }
  applyTheme(document.documentElement.dataset.theme);
  themeButton.addEventListener("click", () => {
    themePreference = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(themePreference);
    try { localStorage.setItem("kowalski-bingo:theme", themePreference); } catch {}
  });
  systemTheme.addEventListener("change", event => {
    if (themePreference !== "light" && themePreference !== "dark") applyTheme(event.matches ? "light" : "dark");
  });
  const join = $("join");
  const board = $("board");
  const reroll = $("reroll");
  const tiles = [];
  let token = identityStorage.getItem(identityKey);
  let view = null;
  let requests = Promise.resolve();
  let pending = 0;
  let writesPending = 0;
  let toastTimer;

  function anonymousId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
  }

  function demo(action, args) {
    const state = JSON.parse(localStorage.getItem(stateKey) ?? '{"players":[]}');
    let player = state.players.find(entry => entry.token === token);
    if (action === "join" && !player) {
      const name = args.p_name.trim().replace(/\s+/g, " ");
      if ([...name].length < 2 || [...name].length > 24) throw new Error("invalid_name");
      if (state.players.some(entry => entry.name.toLowerCase() === name.toLowerCase())) {
        throw new Error("name_taken");
      }
      player = { id: anonymousId(), token, name, card: shuffle(), marks: [], line: [], started: false, rerolled: false, rank: null };
      state.players.push(player);
    }
    if ((action === "reroll" || action === "mark") && !player) throw new Error("join_required");
    if (action === "reroll" && !player.started && !player.rerolled) {
      player.card = shuffle(player.card);
      player.rerolled = true;
    }
    if (action === "mark" && !player.rank) {
      if (args.p_checked) {
        player.started = true;
        if (!player.marks.includes(args.p_position)) player.marks.push(args.p_position);
      } else {
        player.marks = player.marks.filter(position => position !== args.p_position);
      }
      player.line = winningLine(player.marks);
      if (player.line.length) player.rank = 1 + state.players.filter(entry => entry.rank).length;
    }
    if (action !== "get") localStorage.setItem(stateKey, JSON.stringify(state));
    return {
      round: "demo",
      self: player ? { ...player, token: undefined } : null,
      players: state.players.map(({ id, name, rank }) => ({ id, name, rank })),
    };
  }

  async function api(action, args) {
    if (incompleteConfig) throw new Error("configuration");
    if (!shared) {
      const update = () => demo(action, args);
      return navigator.locks ? navigator.locks.request(stateKey, update) : update();
    }
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/kowalski_bingo`, {
      method: "POST",
      headers: { apikey: publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ p_action: action, p_token: token, ...args }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.message ?? "connection");
    }
    return response.json();
  }

  function setConnection(text, status) {
    const element = $("connection");
    if (element.textContent !== text) element.textContent = text;
    element.dataset.state = status;
  }

  function showError(error) {
    const messages = {
      invalid_name: "Bitte gib einen Spielernamen mit 2 bis 24 Zeichen ein.",
      name_taken: "Dieser Spielername ist schon vergeben.",
      round_full: "Die Runde ist voll.",
      join_required: "Bitte tritt der Runde erneut bei.",
      configuration: "Die Einstellungen für das gemeinsame Spiel sind unvollständig.",
    };
    $("error").textContent = messages[error.message] ?? "Verbindung fehlgeschlagen. Bitte versuche es erneut.";
    $("error").hidden = false;
  }

  function announce(winners) {
    if (!winners.length) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = winners.length === 1
      ? `Conti! ${winners[0].name} hat vier in einer Linie.`
      : `Conti! ${winners.map(winner => winner.name).join(", ")} haben vier in einer Linie.`;
    $("announcements").replaceChildren(toast);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("announcements").replaceChildren(), 7000);
  }

  function render(next) {
    const previous = view;
    view = next;
    const me = next.self;
    join.hidden = Boolean(me);
    board.hidden = !me;
    $("board-placeholder").hidden = Boolean(me);
    reroll.hidden = !me || me.started || me.rerolled;
    const cardPanel = board.closest(".card-panel");
    cardPanel.classList.toggle("has-conti", Boolean(me?.rank));
    $("card-meter").setAttribute("aria-valuenow", String(me?.marks.length ?? 0));
    $("card-meter").firstElementChild.style.width = `${(me?.marks.length ?? 0) / 16 * 100}%`;
    $("board-hint").textContent = me?.rank ? "Conti! Gut aufgepasst." : me ? "Passiert? Einfach anklicken." : "Deine Karte wartet auf dich";
    if (previous?.self && !previous.self.rank && me?.rank) {
      cardPanel.classList.add("conti-celebrate");
      setTimeout(() => cardPanel.classList.remove("conti-celebrate"), 1700);
    }
    if (me) {
      $("progress").textContent = me.rank ? "Conti! Du hast vier in einer Linie." : `${me.marks.length} von 16 Feldern markiert`;
      tiles.forEach((tile, position) => {
        if (previous?.self && !previous.self.marks.includes(position) && me.marks.includes(position)) {
          tile.classList.remove("mark-pop");
          // A single frame separates a repeated selection from its previous animation.
          requestAnimationFrame(() => tile.classList.add("mark-pop"));
        }
        tile.textContent = fields[me.card[position]];
        tile.setAttribute("aria-pressed", String(me.marks.includes(position)));
        tile.setAttribute("aria-disabled", String(Boolean(me.rank)));
        tile.classList.toggle("winning", me.line.includes(position));
      });
    } else {
      $("progress").textContent = "Spielernamen eingeben, um deine Karte zu erhalten.";
    }

    const ordered = [...next.players].sort((a, b) =>
      (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.name.localeCompare(b.name, "de"));
    const listChanged = previous?.self?.id !== me?.id
      || JSON.stringify(previous?.players) !== JSON.stringify(next.players);
    if (listChanged) {
      $("player-count").textContent = ordered.length;
      $("empty-list").hidden = ordered.length > 0;
      $("player-list").replaceChildren(...ordered.map(player => {
        const item = document.createElement("li");
        item.classList.toggle("winner", Boolean(player.rank));
        const avatar = document.createElement("span");
        avatar.className = "player-avatar";
        avatar.setAttribute("aria-hidden", "true");
        avatar.textContent = player.rank ? "✓" : [...player.name][0].toLocaleUpperCase("de");
        const name = document.createElement("span");
        name.className = "player-name";
        name.textContent = player.name;
        if (player.id === me?.id) {
          const self = document.createElement("span");
          self.className = "player-self";
          self.textContent = "Das bist du";
          name.append(self);
        }
        const badge = document.createElement("span");
        badge.className = "player-tag";
        if (player.rank) badge.textContent = "Conti!";
        item.append(avatar, name, badge);
        return item;
      }));
      const winners = ordered.filter(player => player.rank);
      $("activity").hidden = !winners.length;
      $("activity-list").replaceChildren(...[...winners].reverse().slice(0, 5).map(player => {
        const item = document.createElement("li");
        item.textContent = `${player.name} hat ein Conti.`;
        return item;
      }));
      if (previous?.round === next.round) {
        const seen = new Set(previous.players.filter(player => player.rank).map(player => player.id));
        announce(winners.filter(player => !seen.has(player.id)));
      }
    }
  }

  function update(action = "get", args = {}) {
    const write = action !== "get";
    if (write && action !== "mark" && writesPending) return;
    if (!write && pending) return;
    if (write) writesPending++;
    pending++;
    requests = requests.then(async () => {
      if (write) $("error").hidden = true;
      try {
        if (action === "mark") {
          const me = view?.self;
          if (!me || me.rank) return;
          args.p_checked = !me.marks.includes(args.p_position);
        }
        const next = await api(action, args);
        if (!view || $("connection").dataset.state === "offline") $("error").hidden = true;
        render(next);
        setConnection(shared ? "Gemeinsame Runde" : "Lokale Vorschau", shared ? "live" : "local");
      } catch (error) {
        if (write || !view) showError(error);
        if (!write || error.name !== "Error" || error.message === "connection") {
          setConnection("Verbindung unterbrochen", "offline");
        }
      } finally {
        pending--;
        if (write) writesPending--;
        join.querySelector("button").disabled = writesPending > 0;
        reroll.disabled = writesPending > 0;
      }
    });
    if (write) {
      join.querySelector("button").disabled = true;
      reroll.disabled = true;
    }
  }

  for (let position = 0; position < fields.length; position++) {
    const tile = document.createElement("button");
    tile.className = "tile";
    tile.type = "button";
    tile.dataset.number = String(position + 1).padStart(2, "0");
    tile.addEventListener("animationend", () => tile.classList.remove("mark-pop"));
    tile.addEventListener("click", () => {
      const me = view?.self;
      if (me && !me.rank) update("mark", { p_position: position });
    });
    tiles.push(tile);
    board.append(tile);
    const placeholder = document.createElement("div");
    placeholder.className = "empty-tile";
    placeholder.style.setProperty("--i", position);
    $("board-placeholder").append(placeholder);
  }

  join.addEventListener("submit", event => {
    event.preventDefault();
    if (!token) {
      token = anonymousId();
      identityStorage.setItem(identityKey, token);
    }
    update("join", { p_name: $("name").value });
  });
  reroll.addEventListener("click", () => update("reroll"));
  window.addEventListener("storage", event => {
    if (event.key === stateKey && !shared) update();
    if (event.key === "kowalski-bingo:theme") {
      themePreference = event.newValue;
      applyTheme(themePreference === "light" || themePreference === "dark"
        ? themePreference : systemTheme.matches ? "light" : "dark");
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) update();
  });
  update();
  setInterval(() => {
    if (!document.hidden) update();
  }, 2000);
})();
