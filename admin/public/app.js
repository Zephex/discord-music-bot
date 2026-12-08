const $ = (selector) => document.querySelector(selector);

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "LIVE";
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function showAlert(message, ok = false) {
  const el = $("#alert");
  el.textContent = message;
  el.classList.toggle("ok", ok);
  el.classList.remove("hidden");
  clearTimeout(showAlert.timeout);
  showAlert.timeout = setTimeout(() => el.classList.add("hidden"), 6000);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

let statusTimer = null;

async function refreshStatus() {
  try {
    const status = await api("/api/status");
    const uptime = Math.floor(status.uptime);
    const cards = [
      { label: "Bot uptime", value: `${Math.floor(uptime / 60)}m ${uptime % 60}s` },
      { label: "WebSocket ping", value: `${status.ping} ms` },
      { label: "Lavalink", value: `<span class="dot ${status.lavalinkReady ? "on" : "off"}"></span>${status.lavalinkReady ? "Connected" : "Offline"}`, html: true },
      { label: "Active players", value: status.players.length },
    ];
    $("#status-cards").innerHTML = cards
      .map((card) => `<div class="card"><div class="label">${card.label}</div><div class="value">${card.html ? card.value : escapeHtml(card.value)}</div></div>`)
      .join("");

    const guilds = $("#guilds");
    if (!status.players.length) {
      guilds.innerHTML = '<div class="guild muted">No active players. Use <code>/play</code> in Discord.</div>';
      return;
    }

    guilds.innerHTML = status.players
      .map((player) => {
        const track = player.track;
        const channels = player.voiceChannels
          .map((channel) => `<option value="${escapeHtml(channel.id)}" ${channel.id === player.voiceChannelId ? "selected" : ""}>${escapeHtml(channel.name)}</option>`)
          .join("");
        const queue = player.queue
          .map((item) => `<li>${escapeHtml(item.title)} — ${escapeHtml(item.author || "")}</li>`)
          .join("");

        return `
          <div class="guild" data-guild="${escapeHtml(player.guildId)}">
            <div class="guild-head">
              <h3>${escapeHtml(player.guildName)}</h3>
              <span class="muted">${player.connected ? "Connected" : "Disconnected"} · vol ${player.volume}% · repeat: ${escapeHtml(player.repeatMode)}</span>
            </div>

            <div class="track">
              ${track
                ? `<div class="title">${player.paused ? "⏸ " : "🎵 "}${escapeHtml(track.title)}</div>
                   <div class="author">${escapeHtml(track.author || "")} · ${formatDuration(track.length)} · ${Math.floor(player.position / 1000)}s</div>`
                : '<div class="muted">Nothing playing</div>'}
            </div>

            ${queue ? `<ul class="queue">${queue}</ul>` : ""}

            <div class="toolbar">
              <button data-action="${player.paused ? "resume" : "pause"}">${player.paused ? "Resume" : "Pause"}</button>
              <button data-action="previous">Previous</button>
              <button data-action="skip">Skip</button>
              <button data-action="shuffle">Shuffle</button>
              <button data-action="stop">Stop</button>
              <button data-action="leave">Leave</button>
              <select data-role="loop">
                ${["off", "track", "queue"].map((mode) => `<option value="${mode}" ${mode === player.repeatMode ? "selected" : ""}>Loop: ${mode}</option>`).join("")}
              </select>
              <button data-action="loop">Set</button>
            </div>

            <div class="toolbar">
              <input data-role="volume" type="number" min="0" max="100" value="${player.volume}" style="width:80px" />
              <button data-action="volume">Set volume</button>
              <input data-role="seek" type="number" min="0" placeholder="seconds" style="width:110px" />
              <button data-action="seek">Seek</button>
            </div>

            <div class="toolbar">
              <select data-role="voice">${channels}</select>
              <input data-role="query" placeholder="Song or YouTube/Spotify/SoundCloud link" style="flex:1; min-width:220px" />
              <button data-action="play">Play</button>
            </div>
          </div>`;
      })
      .join("");
  } catch (error) {
    showAlert(`Could not load status: ${error.message}`);
  }
}

async function control(guildId, action, value, voiceChannelId) {
  try {
    await api("/api/control", {
      method: "POST",
      body: JSON.stringify({ guildId, action, value, voiceChannelId }),
    });
    showAlert(`${action} sent`, true);
    setTimeout(refreshStatus, 400);
  } catch (error) {
    showAlert(error.message);
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;

  if (button.dataset.restart) {
    if (!confirm(`Restart ${button.dataset.restart}?`)) return;
    try {
      await api("/api/restart", { method: "POST", body: JSON.stringify({ service: button.dataset.restart }) });
      showAlert(`${button.dataset.restart} restarted`, true);
      setTimeout(refreshStatus, 2500);
    } catch (error) {
      showAlert(error.message);
    }
    return;
  }

  const action = button.dataset.action;
  if (!action) return;
  const guild = button.closest(".guild");
  if (!guild) return;

  const guildId = guild.dataset.guild;
  const value = action === "play"
    ? guild.querySelector('[data-role="query"]').value
    : action === "loop"
      ? guild.querySelector('[data-role="loop"]').value
      : guild.querySelector(`[data-role="${action}"]`)?.value;

  const voiceChannelId = guild.querySelector('[data-role="voice"]')?.value;
  await control(guildId, action, value, voiceChannelId);
});

$("#refresh-logs").addEventListener("click", refreshLogs);
$("#log-service").addEventListener("change", refreshLogs);

async function refreshLogs() {
  try {
    const service = $("#log-service").value;
    const data = await api(`/api/logs?service=${encodeURIComponent(service)}`);
    $("#logs").textContent = data.lines || "(no output)";
    $("#logs").scrollTop = $("#logs").scrollHeight;
  } catch (error) {
    showAlert(`Could not load logs: ${error.message}`);
  }
}

async function init() {
  let session;
  try {
    session = await api("/api/session");
  } catch {
    session = { authenticated: false };
  }

  if (!session.authenticated) {
    $("#login").classList.remove("hidden");
    return;
  }

  $("#app").classList.remove("hidden");
  const user = session.user || {};
  const avatar = user.avatar
    ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=32`
    : "https://cdn.discordapp.com/embed/avatars/0.png";
  $("#user-name").innerHTML = `<img src="${avatar}" alt="" style="width:28px;height:28px;border-radius:50%;vertical-align:middle;margin-right:8px" />${escapeHtml(user.username || user.id)}`;

  await refreshStatus();
  await refreshLogs();
  statusTimer = setInterval(refreshStatus, 15000);
}

init();
