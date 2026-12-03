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

  var nativeRaf = window.requestAnimationFrame.bind(window);
  var minFrameMs = 0;
  var lastFrame = 0;
  var paused = false;
  var held = [];
  window.requestAnimationFrame = function (callback) {
    return nativeRaf(function tick(now) {
      if (paused) {
        held.push(callback);
        return;
      }
      // 2 ms slack keeps a 30 fps cap from slipping to 20 fps on a 60 Hz vsync.
      if (minFrameMs > 0 && lastFrame && now - lastFrame < minFrameMs - 2) {
        nativeRaf(tick);
        return;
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

  window.__asciiAnimalsApply = function (next) {
    if (next.host) applyHost(next.host);
    if (!next.settings) return;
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
