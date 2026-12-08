# Admin panel setup (manual steps)

The admin panel runs as a local service on port `3132` and is exposed publicly through a reverse proxy (Caddy in this example). Two setup steps are done outside the repository:

## 1. Discord redirect URI

Go to <https://discord.com/developers/applications/YOUR_CLIENT_ID/oauth2> → **Redirects** and add:

```
https://your-domain.example/auth/callback
```

Save the changes. Then open <https://your-domain.example> and sign in with Discord. Only the application owner (your_name) can sign in; additional user IDs can be allowed with `ADMIN_USER_IDS` in `.env`.

## 2. Persist the Caddy route

Append this to `/etc/caddy/Caddyfile` on the server:

```bash
sudo tee -a /etc/caddy/Caddyfile >/dev/null <<'EOF'

your-domain.example {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3132
}
EOF
```

Validate and reload:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

If `your-domain.example` already appears in the Caddyfile, skip the append step. If you manage Caddy through its admin API instead, add an equivalent route for the host.

## Verify

```bash
curl -I https://your-domain.example/
curl -s https://your-domain.example/api/session
```

The first should return `HTTP/2 200`; the second should return `{"error":"Not signed in"}` when you are not logged in.

## Useful service commands

```bash
systemctl --user status bob-father-bot.service
systemctl --user status bob-father-admin.service
systemctl --user status lavalink.service
systemctl --user restart bob-father-admin.service
```

The admin panel itself can restart the bot and Lavalink from its **Services** section.
