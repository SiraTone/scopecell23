# cellscope-data worker

Cloudflare Worker `cellscope-data`, route `cellscope.live/data/*`.

`/data/<branch>/<path>` returns `<path>` from an allow-listed data branch of this repo
(`cstor-data`, `cstor-archive`, `svr-data`, `svr-archive`, `kynet-data`, `kynow-data`).
Pages must load model output through this path, never from raw.githubusercontent.com
or jsDelivr, so dragging, copying or opening an image only shows a cellscope.live URL.
The `no-storage-urls` workflow fails any change that adds such a URL to site files.

To add a new data branch: add it to `BRANCHES` in `data-proxy.js` and redeploy the worker.
