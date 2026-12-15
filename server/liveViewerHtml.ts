export function renderLiveViewerHtml(ticket: string): string {
  const safeTicket = JSON.stringify(ticket);
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Live Browser Facebook</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #0f172a;
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    .toolbar {
      height: 40px;
      background: #1e293b;
      border-bottom: 1px solid #334155;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 12px;
      flex-shrink: 0;
    }
    .btn {
      background: #334155;
      color: #f8fafc;
      border: 1px solid #475569;
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover { background: #475569; }
    .url-box {
      flex: 1;
      background: #0f172a;
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 4px 10px;
      font-size: 12px;
      font-family: ui-monospace, monospace;
      color: #cbd5e1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .status {
      font-size: 11px;
      color: #34d399;
      white-space: nowrap;
    }
    .stage {
      flex: 1;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #020617;
      overflow: hidden;
      padding: 4px;
    }
    canvas {
      max-width: 100%;
      max-height: 100%;
      aspect-ratio: 1024 / 680;
      width: auto;
      height: auto;
      display: block;
      cursor: pointer;
      outline: none;
      background: #0f172a;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
      user-select: none;
      -webkit-user-select: none;
    }
    #ime-proxy {
      position: fixed;
      top: -1000px;
      left: -1000px;
      width: 1px;
      height: 1px;
      opacity: 0;
      pointer-events: none;
    }
    .overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(15, 23, 42, 0.85);
      font-size: 13px;
      color: #e2e8f0;
      pointer-events: none;
    }
    .overlay.hidden { display: none; }
    .hint-bar {
      min-height: 34px;
      background: #1e293b;
      border-top: 1px solid #334155;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 4px 12px;
      font-size: 11px;
      color: #94a3b8;
      flex-shrink: 0;
    }
    .quick-input {
      background: #0f172a;
      border: 1px solid #475569;
      border-radius: 4px;
      color: #fff;
      font-size: 11px;
      padding: 3px 8px;
      width: 220px;
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button type="button" class="btn" id="btn-back">Mundur</button>
    <button type="button" class="btn" id="btn-reload">Muat Ulang</button>
    <div class="url-box" id="url-display">Menghubungkan ke browser Facebook...</div>
    <span class="status" id="conn-status">Menyambung...</span>
  </div>

  <div class="stage">
    <canvas id="screen" width="1024" height="680" tabindex="0"></canvas>
    <input
      id="ime-proxy"
      type="text"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      aria-label="Ketik ke browser Facebook"
    />
    <div class="overlay" id="loading-overlay">Menyiapkan layar browser Facebook...</div>
  </div>

  <div class="hint-bar">
    <span>Klik kolom Email / Kata Sandi di layar atas lalu langsung ketik.</span>
    <form id="paste-form" style="display:flex;gap:6px;align-items:center;">
      <input id="paste-input" class="quick-input" type="text" placeholder="Atau ketik / tempel teks di sini..." />
      <button type="submit" class="btn">Kirim Teks</button>
      <button type="button" class="btn" id="btn-tab">Tab</button>
      <button type="button" class="btn" id="btn-enter">Enter</button>
    </form>
  </div>

  <script>
    (function () {
      const ticket = ${safeTicket};
      const canvas = document.getElementById('screen');
      const ctx = canvas.getContext('2d', { alpha: false });
      const imeProxy = document.getElementById('ime-proxy');
      const overlay = document.getElementById('loading-overlay');
      const urlDisplay = document.getElementById('url-display');
      const statusEl = document.getElementById('conn-status');
      const btnBack = document.getElementById('btn-back');
      const btnReload = document.getElementById('btn-reload');
      const btnTab = document.getElementById('btn-tab');
      const btnEnter = document.getElementById('btn-enter');
      const pasteForm = document.getElementById('paste-form');
      const pasteInput = document.getElementById('paste-input');

      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = proto + '//' + location.host + '/api/worker/ws?ticket=' + encodeURIComponent(ticket);
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'blob';

      let viewW = 1024;
      let viewH = 680;
      let decoding = false;
      let queuedBlob = null;
      let hasDrawnFrame = false;

      function send(msg) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(msg));
        }
      }

      function paintBitmap(bmp) {
        requestAnimationFrame(function () {
          if (ctx) {
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
          }
          if (typeof bmp.close === 'function') bmp.close();
          if (!hasDrawnFrame) {
            hasDrawnFrame = true;
            overlay.classList.add('hidden');
          }
        });
      }

      function processNextFrame() {
        if (decoding || !queuedBlob) return;
        const blob = queuedBlob;
        queuedBlob = null;
        decoding = true;

        if (typeof createImageBitmap === 'function') {
          createImageBitmap(blob)
            .then(function (bmp) {
              paintBitmap(bmp);
            })
            .catch(function () {})
            .finally(function () {
              decoding = false;
              if (queuedBlob) processNextFrame();
            });
        } else {
          const objUrl = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = function () {
            requestAnimationFrame(function () {
              if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              URL.revokeObjectURL(objUrl);
              if (!hasDrawnFrame) {
                hasDrawnFrame = true;
                overlay.classList.add('hidden');
              }
            });
            decoding = false;
            if (queuedBlob) processNextFrame();
          };
          img.onerror = function () {
            URL.revokeObjectURL(objUrl);
            decoding = false;
            if (queuedBlob) processNextFrame();
          };
          img.src = objUrl;
        }
      }

      ws.onopen = function () {
        statusEl.textContent = 'Live';
        statusEl.style.color = '#34d399';
      };

      ws.onclose = function () {
        statusEl.textContent = 'Terputus';
        statusEl.style.color = '#f87171';
        overlay.textContent = 'Koneksi layar browser terputus. Tutup lalu buka ulang.';
        overlay.classList.remove('hidden');
      };

      ws.onmessage = function (ev) {
        if (ev.data instanceof Blob) {
          queuedBlob = ev.data;
          processNextFrame();
          return;
        }
        if (ev.data instanceof ArrayBuffer) {
          queuedBlob = new Blob([ev.data], { type: 'image/jpeg' });
          processNextFrame();
          return;
        }
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'meta') {
            if (msg.url) urlDisplay.textContent = msg.url;
            if (msg.width && msg.height) {
              viewW = msg.width;
              viewH = msg.height;
              if (canvas.width !== viewW || canvas.height !== viewH) {
                canvas.width = viewW;
                canvas.height = viewH;
                canvas.style.aspectRatio = viewW + ' / ' + viewH;
              }
            }
          }
        } catch {}
      };

      function mapCoords(e) {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return { x: 0, y: 0 };
        const x = Math.max(0, Math.min(viewW, Math.round(((e.clientX - rect.left) / rect.width) * viewW)));
        const y = Math.max(0, Math.min(viewH, Math.round(((e.clientY - rect.top) / rect.height) * viewH)));
        return { x, y };
      }

      let downPos = null;
      let isDragging = false;
      let lastDragSent = 0;

      canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

      canvas.addEventListener('pointerdown', function (e) {
        if (e.isPrimary === false) return;
        e.preventDefault();
        imeProxy.focus({ preventScroll: true });
        downPos = {
          x: e.clientX,
          y: e.clientY,
          mapped: mapCoords(e),
          button: e.button === 2 ? 'right' : 'left',
        };
        isDragging = false;
      });

      window.addEventListener('pointermove', function (e) {
        if (!downPos || e.isPrimary === false) return;
        const dist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
        if (!isDragging && dist >= 6) {
          isDragging = true;
          send({
            type: 'mouse',
            action: 'down',
            x: downPos.mapped.x,
            y: downPos.mapped.y,
            button: downPos.button,
          });
        }
        if (isDragging) {
          const now = Date.now();
          if (now - lastDragSent < 120) return;
          lastDragSent = now;
          const pos = mapCoords(e);
          send({ type: 'mouse', action: 'move', x: pos.x, y: pos.y });
        }
      });

      window.addEventListener('pointerup', function (e) {
        if (!downPos || e.isPrimary === false) return;
        const pos = mapCoords(e);
        if (isDragging) {
          send({ type: 'mouse', action: 'up', x: pos.x, y: pos.y, button: downPos.button });
        } else {
          send({ type: 'mouse', action: 'click', x: pos.x, y: pos.y, button: downPos.button });
        }
        downPos = null;
        isDragging = false;
      });

      let wheelDeltaX = 0;
      let wheelDeltaY = 0;
      let wheelScheduled = false;
      canvas.addEventListener('wheel', function (e) {
        e.preventDefault();
        wheelDeltaX += e.deltaX;
        wheelDeltaY += e.deltaY;
        if (!wheelScheduled) {
          wheelScheduled = true;
          setTimeout(function () {
            send({ type: 'wheel', deltaX: wheelDeltaX, deltaY: wheelDeltaY });
            wheelDeltaX = 0;
            wheelDeltaY = 0;
            wheelScheduled = false;
          }, 50);
        }
      }, { passive: false });

      const SPECIAL_KEYS = new Set([
        'Enter', 'Backspace', 'Tab', 'Escape', 'Delete',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Home', 'End', 'PageUp', 'PageDown'
      ]);

      let composing = false;
      imeProxy.addEventListener('compositionstart', function () { composing = true; });
      imeProxy.addEventListener('compositionend', function () {
        composing = false;
        if (imeProxy.value) {
          send({ type: 'key', action: 'text', text: imeProxy.value });
          imeProxy.value = '';
        }
      });

      imeProxy.addEventListener('input', function () {
        if (composing) return;
        if (imeProxy.value) {
          send({ type: 'key', action: 'text', text: imeProxy.value });
          imeProxy.value = '';
        }
      });

      imeProxy.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
          e.preventDefault();
          send({ type: 'key', action: 'press', key: 'Control+a' });
          return;
        }
        if (SPECIAL_KEYS.has(e.key)) {
          e.preventDefault();
          send({ type: 'key', action: 'press', key: e.key });
        }
      });

      imeProxy.addEventListener('paste', function (e) {
        const txt = e.clipboardData && e.clipboardData.getData('text');
        if (txt) {
          e.preventDefault();
          send({ type: 'key', action: 'text', text: txt });
          imeProxy.value = '';
        }
      });

      canvas.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return;
        if (SPECIAL_KEYS.has(e.key)) {
          e.preventDefault();
          send({ type: 'key', action: 'press', key: e.key });
          return;
        }
        if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          send({ type: 'key', action: 'text', text: e.key });
        }
      });

      canvas.addEventListener('paste', function (e) {
        const txt = e.clipboardData && e.clipboardData.getData('text');
        if (txt) {
          e.preventDefault();
          send({ type: 'key', action: 'text', text: txt });
        }
      });

      pasteForm.addEventListener('submit', function (e) {
        e.preventDefault();
        const val = pasteInput.value;
        if (val) {
          send({ type: 'key', action: 'text', text: val });
          pasteInput.value = '';
          imeProxy.focus({ preventScroll: true });
        }
      });

      btnTab.addEventListener('click', function () {
        send({ type: 'key', action: 'press', key: 'Tab' });
        imeProxy.focus({ preventScroll: true });
      });

      btnEnter.addEventListener('click', function () {
        send({ type: 'key', action: 'press', key: 'Enter' });
        imeProxy.focus({ preventScroll: true });
      });

      btnBack.addEventListener('click', function () { send({ type: 'nav', action: 'back' }); });
      btnReload.addEventListener('click', function () { send({ type: 'nav', action: 'reload' }); });
    })();
  </script>
</body>
</html>`;
}
