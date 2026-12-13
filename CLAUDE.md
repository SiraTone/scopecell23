# CellScope site: project rules

- **Show every completed component on an HTML page.** When a component, tool or UI change is finished, render it for the user on an HTML page (html_preview / html_render, or the real page screenshotted with live data). Do this every time, not only when asked.
- **No taglines or marketing filler.** Do not write slogan-style copy ("every station, one map", "your weather, simplified"). Labels, headings and help text say only what the thing is or does.
- **Flat, restrained UI.** No glow, drop shadows, heavy gradients or decorative detail. Text must never clip or overlap: wrap it instead of truncating key content, and check at real widths.
- **Thin dark scrollbars** on every scrollable area (see the end of observations.css).
- **Never call upstream weather APIs from the browser.** Go through the caching proxy (worker/wx-proxy.js, cellscope.live/api/wx/*) so IEM and api.weather.gov are hit about once per cache window regardless of visitors.
- Report only what was actually run or seen; say "not tested" otherwise.
