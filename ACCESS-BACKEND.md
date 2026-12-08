# CellScope Access Backend Location

The `https://access.cellscope.live` backend runs locally on port `8160` behind the Cloudflare tunnel (`~/.cloudflared/config.yml`).

- **Backend directory:** `C:\Users\phoen\Documents\nadocast-lite\access-server\`
- **Start script:** `C:\Users\phoen\Documents\nadocast-lite\access-server\start-access.ps1`
- **Server entry point:** `C:\Users\phoen\Documents\nadocast-lite\access-server\server.py`
- **Auth, admin & ban routes:** `C:\Users\phoen\Documents\nadocast-lite\viewer\access\routes.py`
- **SQLite database:** `C:\Users\phoen\Documents\nadocast-lite\data\access\access.db`
- **Cloudflare tunnel config:** `C:\Users\phoen\.cloudflared\config.yml` (`access.cellscope.live` -> `http://127.0.0.1:8160`)
- **Admin portal URL:** `https://cellscope.live/admin-access`
