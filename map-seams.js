/* Removes the faint grid lines that show between map tiles. Load after leaflet.min.js.

   Leaflet 1.9 draws every tile with mix-blend-mode: plus-lighter, which ADDS the colours of any two tiles that
   overlap by a fraction of a pixel. On a fractional zoom or a scaled display that leaves a bright hairline along
   every tile edge. Normal blending removes the brightening. Because the tiles are opaque, the gap that plus-lighter
   was hiding is closed instead by making each tile 1px larger, so it tucks under its right and bottom neighbour. */
(function () {
  if (!window.L || !L.GridLayer) return;

  var st = document.createElement('style');
  st.textContent = '.leaflet-container img.leaflet-tile { mix-blend-mode: normal !important; }';
  document.head.appendChild(st);

  var init = L.GridLayer.prototype._initTile;
  L.GridLayer.include({
    _initTile: function (tile) {
      init.call(this, tile);
      var s = this.getTileSize();
      tile.style.width = (s.x + 1) + 'px';
      tile.style.height = (s.y + 1) + 'px';
    },
  });
})();
