// Runs before the unmodified ASCII Animals newtab.js inside the background WebView.
// It stands in for chrome.storage (settings come from the app and arrive through the
// page's own chrome.storage.onChanged handler) and adds host-only frame pacing.
(function asciiAnimalsHost() {
  var STORAGE_KEY = "asciiNewtab.v1";
  var init = window.__ASCII_ANIMALS_INIT__ || {};
  var settings = init.settings || null;
  var listeners = [];

  window.chrome = {
    storage: {
      sync: {
        get: function () {
          var out = {};
          out[STORAGE_KEY] = settings;
          return Promise.resolve(out);
        },
        set: function () {
          return Promise.resolve();
        },
      },
      onChanged: {
        addListener: function (listener) {
          listeners.push(listener);
        },
      },
    },
  };

  var nativeDpr = window.devicePixelRatio || 1;
  var renderScale = 1;
  Object.defineProperty(window, "devicePixelRatio", {
    configurable: true,
    get: function () {
      return Math.max(1, nativeDpr * renderScale);
    },
  });

  var BOKEH_SCALE = 0.35;
  var bokehCanvas = null;
  var bokehEnabled = !settings || settings.bokeh !== false;
  var bokehHasPixels = false;
  var bokehLogicalW = 0;
  var bokehLogicalH = 0;
  var bokehBackingW = 0;
  var bokehBackingH = 0;

  function syncBokehDisplay() {
    if (!bokehCanvas && typeof document !== "undefined") {
      bokehCanvas = document.getElementById("bokeh");
    }
    if (!bokehCanvas || !bokehCanvas.style) return;
    bokehCanvas.style.display = bokehEnabled ? "" : "none";
  }

  function installBokehScaling(canvas) {
    if (!canvas || canvas.__t3BokehScaled) return;
    canvas.__t3BokehScaled = true;
    bokehCanvas = canvas;
    var proto = Object.getPrototypeOf(canvas);
    var widthDesc = proto ? Object.getOwnPropertyDescriptor(proto, "width") : null;
    var heightDesc = proto ? Object.getOwnPropertyDescriptor(proto, "height") : null;
    if (
      widthDesc &&
      widthDesc.get &&
      widthDesc.set &&
      heightDesc &&
      heightDesc.get &&
      heightDesc.set
    ) {
      Object.defineProperty(canvas, "width", {
        configurable: true,
        get: function () {
          return bokehLogicalW || widthDesc.get.call(this);
        },
        set: function (val) {
          bokehLogicalW = Math.max(0, Number(val) || 0);
          var scaled = bokehLogicalW > 0 ? Math.max(1, Math.round(bokehLogicalW * BOKEH_SCALE)) : 0;
          bokehBackingW = scaled;
          widthDesc.set.call(this, scaled);
          bokehHasPixels = false;
        },
      });
      Object.defineProperty(canvas, "height", {
        configurable: true,
        get: function () {
          return bokehLogicalH || heightDesc.get.call(this);
        },
        set: function (val) {
          bokehLogicalH = Math.max(0, Number(val) || 0);
          var scaled = bokehLogicalH > 0 ? Math.max(1, Math.round(bokehLogicalH * BOKEH_SCALE)) : 0;
          bokehBackingH = scaled;
          heightDesc.set.call(this, scaled);
          bokehHasPixels = false;
        },
      });
    }
    syncBokehDisplay();
  }

  var canvasProto = typeof HTMLCanvasElement !== "undefined" ? HTMLCanvasElement.prototype : null;
  var nativeGetContext = canvasProto && canvasProto.getContext;
  if (nativeGetContext) {
    canvasProto.getContext = function (type, attrs) {
      if (this && this.id === "world" && type === "2d") {
        var worldAttrs = Object.assign({}, attrs, { alpha: false, desynchronized: true });
        return (
          nativeGetContext.call(this, type, worldAttrs) || nativeGetContext.call(this, type, attrs)
        );
      }
      if (this && this.id === "bokeh" && type === "2d") {
        installBokehScaling(this);
        var ctx = nativeGetContext.call(this, type, attrs);
        if (ctx && !ctx.__t3BokehWrapped) {
          ctx.__t3BokehWrapped = true;
          var nativeClearRect = ctx.clearRect.bind(ctx);
          var nativeDrawImage = ctx.drawImage.bind(ctx);
          var targetCanvas = this;
          ctx.clearRect = function () {
            if (!bokehHasPixels) return;
            bokehHasPixels = false;
            var cw = bokehBackingW || targetCanvas.width;
            var ch = bokehBackingH || targetCanvas.height;
            nativeClearRect(0, 0, cw, ch);
          };
          ctx.drawImage = function (img, dx, dy, dw, dh) {
            if (!bokehEnabled) return;
            syncBokehDisplay();
            var sx =
              bokehLogicalW > 0 && bokehBackingW > 0 ? bokehBackingW / bokehLogicalW : BOKEH_SCALE;
            var sy =
              bokehLogicalH > 0 && bokehBackingH > 0 ? bokehBackingH / bokehLogicalH : BOKEH_SCALE;
            bokehHasPixels = true;
            if (arguments.length === 5) {
              nativeDrawImage(img, dx * sx, dy * sy, dw * sx, dh * sy);
            } else {
              nativeDrawImage.apply(ctx, arguments);
            }
          };
        }
        return ctx;
      }
      return nativeGetContext.apply(this, arguments);
    };
  }

  var nativeSetInterval =
    typeof window.setInterval === "function" ? window.setInterval.bind(window) : null;
  if (nativeSetInterval) {
    window.setInterval = function (fn, delay) {
      if (typeof fn === "function" && fn.name === "updateClock" && delay === 1000) {
        return 0;
      }
      return nativeSetInterval.apply(window, arguments);
    };
  }

  var nativeRaf = window.requestAnimationFrame.bind(window);
  var nativeSetTimeout =
    typeof window.setTimeout === "function"
      ? window.setTimeout.bind(window)
      : typeof setTimeout === "function"
        ? setTimeout
        : null;
  var nativeClearTimeout =
    typeof window.clearTimeout === "function"
      ? window.clearTimeout.bind(window)
      : typeof clearTimeout === "function"
        ? clearTimeout
        : null;
  var minFrameMs = 0;
  var lastFrame = 0;
  var paused = false;
  var held = [];
  var pendingSleeps = [];
  window.requestAnimationFrame = function (callback) {
    return nativeRaf(function tick(now) {
      if (paused) {
        held.push(callback);
        return;
      }
      // 2 ms slack keeps a 30 fps cap from slipping to 20 fps on a 60 Hz vsync.
      if (minFrameMs > 0 && lastFrame) {
        var remaining = minFrameMs - (now - lastFrame);
        if (remaining > 2) {
          if (remaining > 4 && nativeSetTimeout) {
            var entry = { id: 0, callback: callback };
            entry.id = nativeSetTimeout(function () {
              var idx = pendingSleeps.indexOf(entry);
              if (idx !== -1) pendingSleeps.splice(idx, 1);
              if (paused) {
                held.push(callback);
                return;
              }
              nativeRaf(tick);
            }, remaining - 4);
            pendingSleeps.push(entry);
          } else {
            nativeRaf(tick);
          }
          return;
        }
      }
      lastFrame = now;
      callback(now);
    });
  };

  function applyHost(host) {
    if (!host) return;
    var nextScale = typeof host.renderScale === "number" ? host.renderScale : 1;
    minFrameMs = host.maxFps > 0 ? 1000 / host.maxFps : 0;
    var nextPaused = Boolean(host.paused);
    if (!paused && nextPaused && pendingSleeps.length > 0) {
      var sleeping = pendingSleeps;
      pendingSleeps = [];
      for (var s = 0; s < sleeping.length; s++) {
        if (nativeClearTimeout) nativeClearTimeout(sleeping[s].id);
        held.push(sleeping[s].callback);
      }
    }
    if (paused && !nextPaused) {
      var queued = held;
      held = [];
      lastFrame = 0;
      for (var i = 0; i < queued.length; i++) window.requestAnimationFrame(queued[i]);
    }
    paused = nextPaused;
    if (nextScale !== renderScale) {
      renderScale = nextScale;
      window.dispatchEvent(new Event("resize"));
    }
  }

  applyHost(init.host);
  syncBokehDisplay();

  window.__asciiAnimalsApply = function (next) {
    if (next.host) applyHost(next.host);
    if (!next.settings) return;
    if (typeof next.settings.bokeh === "boolean") {
      bokehEnabled = next.settings.bokeh;
      syncBokehDisplay();
    }
    var previous = settings;
    settings = next.settings;
    var changes = {};
    changes[STORAGE_KEY] = { oldValue: previous, newValue: settings };
    for (var i = 0; i < listeners.length; i++) listeners[i](changes, "sync");
  };

  window.__asciiAnimalsTap = function (x, y) {
    document.body.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        button: 0,
        isPrimary: true,
        clientX: x,
        clientY: y,
      }),
    );
  };
})();
