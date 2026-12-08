import "dotenv/config";
import http from "node:http";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { open, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");

const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const BOT_TOKEN = process.env.DISCORD_TOKEN;
const REDIRECT_URI = process.env.ADMIN_REDIRECT_URI || "https://your-domain.example/auth/callback";
const SESSION_SECRET = process.env.SESSION_SECRET;
const API_TOKEN = process.env.ADMIN_API_TOKEN;
const BOT_API = process.env.BOT_ADMIN_API || "http://127.0.0.1:3131";
const PORT = Number(process.env.ADMIN_PORT || 3132);
const LOG_BOT = process.env.BOT_LOG_FILE || path.join(ROOT, "logs/bot.log");
const LOG_LAVALINK = process.env.LAVALINK_LOG_FILE || path.join(ROOT, "lavalink/logs/lavalink.log");

if (!CLIENT_ID || !CLIENT_SECRET || !SESSION_SECRET || !API_TOKEN || !BOT_TOKEN) {
  throw new Error("Admin app needs CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_TOKEN, SESSION_SECRET and ADMIN_API_TOKEN in .env");
}

const ownerIds = new Set(
  (process.env.ADMIN_USER_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

try {
  const response = await fetch("https://discord.com/api/v10/applications/@me", {
    headers: { Authorization: `Bot ${BOT_TOKEN}` },
  });
  if (response.ok) {
    const app = await response.json();
    if (app.owner?.id) ownerIds.add(app.owner.id);
    console.log(`[admin] Allowed user IDs: ${[...ownerIds].join(", ") || "(none)"}`);
  }
} catch (error) {
  console.error("[admin] Could not resolve application owner:", error.message);
}

const COOKIE = "bob_admin";
const states = new Map();

function json(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...extraHeaders });
  res.end(body);
}

function redirect(res, location, headers = {}) {
  res.writeHead(302, { Location: location, ...headers });
  res.end();
}

function sign(payload) {
  return createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");
}

function createSession(user) {
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.id,
      username: user.username,
      avatar: user.avatar,
      exp: Date.now() + 86_400_000,
    }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function readSession(req) {
  const cookie = (req.headers.cookie || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE}=`));
  if (!cookie) return null;
  const value = cookie.slice(COOKIE.length + 1);
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;

  const expected = sign(payload);
  if (signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (data.exp < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

function cookieHeader(value, maxAge) {
  return `${COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

async function tailFile(file, lines = 100) {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    const size = Math.min(stat.size, 500_000);
    const buffer = Buffer.alloc(size);
    await handle.read(buffer, 0, size, stat.size - size);
    return buffer.toString("utf8").split("\n").slice(-lines).join("\n");
  } finally {
    await handle.close();
  }
}

async function botRequest(pathname, options = {}) {
  const response = await fetch(`${BOT_API}${pathname}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = { error: body };
  }
  if (!response.ok) throw new Error(parsed.error || `Bot API returned ${response.status}`);
  return parsed;
}

async function serveStatic(res, filename, contentType, headOnly = false) {
  try {
    const content = await readFile(path.join(PUBLIC_DIR, filename));
    res.writeHead(200, { "Content-Type": contentType, "Content-Length": Buffer.byteLength(content) });
    res.end(headOnly ? undefined : content);
  } catch {
    json(res, 404, { error: "Not found" });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const session = readSession(req);

  try {
    // --- Discord OAuth -------------------------------------------------
    if (url.pathname === "/auth/login") {
      for (const [state, expires] of states) if (expires < Date.now()) states.delete(state);
      const state = randomBytes(24).toString("base64url");
      states.set(state, Date.now() + 600_000);
      const params = new URLSearchParams({
        client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI,
        response_type: "code",
        scope: "identify",
        state,
        prompt: "consent",
      });
      return redirect(res, `https://discord.com/oauth2/authorize?${params}`);
    }

    if (url.pathname === "/auth/callback") {
      const state = url.searchParams.get("state");
      const code = url.searchParams.get("code");
      if (!state || !code || !states.has(state) || states.get(state) < Date.now()) {
        return json(res, 400, { error: "Invalid or expired sign-in state" });
      }
      states.delete(state);

      const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
        }),
      });
      if (!tokenResponse.ok) return json(res, 502, { error: "Discord token exchange failed" });
      const { access_token } = await tokenResponse.json();

      const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (!userResponse.ok) return json(res, 502, { error: "Could not fetch your Discord account" });
      const user = await userResponse.json();

      if (!ownerIds.has(user.id)) {
        res.writeHead(403, { "Content-Type": "text/plain" });
        return res.end("You are not authorized to use this admin panel.");
      }

      return redirect(res, "/", { "Set-Cookie": cookieHeader(createSession(user), 86_400) });
    }

    if (url.pathname === "/auth/logout") {
      return redirect(res, "/", { "Set-Cookie": cookieHeader("", 0) });
    }

    // --- Static UI -----------------------------------------------------
    const staticFile = req.method === "GET" || req.method === "HEAD";
    if (staticFile && url.pathname === "/") {
      return serveStatic(res, "index.html", "text/html; charset=utf-8", req.method === "HEAD");
    }
    if (staticFile && url.pathname === "/style.css") {
      return serveStatic(res, "style.css", "text/css; charset=utf-8", req.method === "HEAD");
    }
    if (staticFile && url.pathname === "/app.js") {
      return serveStatic(res, "app.js", "text/javascript; charset=utf-8", req.method === "HEAD");
    }

    // --- Authenticated API --------------------------------------------
    if (url.pathname.startsWith("/api/")) {
      if (!session) return json(res, 401, { error: "Not signed in" });

      if (url.pathname === "/api/session") {
        return json(res, 200, {
          authenticated: true,
          user: { id: session.uid, username: session.username, avatar: session.avatar },
        });
      }

      if (url.pathname === "/api/status") {
        return json(res, 200, await botRequest("/status"));
      }

      if (url.pathname === "/api/control" && req.method === "POST") {
        const body = await readBody(req);
        return json(res, 200, await botRequest("/control", { method: "POST", body: JSON.stringify({ ...body, userId: session.uid }) }));
      }

      if (url.pathname === "/api/logs") {
        const service = url.searchParams.get("service") === "lavalink" ? "lavalink" : "bot";
        try {
          return json(res, 200, { lines: await tailFile(service === "bot" ? LOG_BOT : LOG_LAVALINK, 150) });
        } catch {
          return json(res, 200, { lines: "No log output yet." });
        }
      }

      if (url.pathname === "/api/restart" && req.method === "POST") {
        const { service } = await readBody(req);
        const units = { bot: "bob-father-bot.service", lavalink: "lavalink.service" };
        if (!units[service]) return json(res, 400, { error: "Unknown service" });
        await execFileAsync("systemctl", ["--user", "restart", units[service]]);
        return json(res, 200, { ok: true, service });
      }

      return json(res, 404, { error: "Not found" });
    }

    return json(res, 404, { error: "Not found" });
  } catch (error) {
    console.error("[admin]", error);
    return json(res, 500, { error: error.message || "Internal error" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[admin] Admin panel listening on 127.0.0.1:${PORT}`);
});
