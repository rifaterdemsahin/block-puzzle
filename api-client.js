(function () {
  'use strict';

  var API_BASE = String(window.BLOCK_PUZZLE_API_BASE || '').replace(/\/+$/, '');
  var REQUEST_TIMEOUT_MS = 6000;
  var TOP_N = 10;

  var isGitHubPagesHost = /\.github\.io$/i.test(window.location.hostname || '');
  var isOfflineDeployment = isGitHubPagesHost && !API_BASE;

  function normalizeScores(payload) {
    if (!Array.isArray(payload)) return null;

    return payload
      .filter(function (entry) {
        return entry && typeof entry === 'object';
      })
      .map(function (entry) {
        return {
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Player',
          score: Number(entry.score),
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null
        };
      })
      .filter(function (entry) {
        return Number.isFinite(entry.score) && entry.score >= 0;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .slice(0, TOP_N);
  }

  function request(path, options) {
    if (isOfflineDeployment) {
      return Promise.resolve({
        ok: false,
        status: 0,
        offline: true,
        error: 'Global leaderboard is unavailable in this static deployment.',
        data: null
      });
    }

    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller
      ? setTimeout(function () {
          controller.abort();
        }, REQUEST_TIMEOUT_MS)
      : null;

    var init = Object.assign({}, options || {}, {
      headers: Object.assign({ Accept: 'application/json' }, (options && options.headers) || {}),
      cache: 'no-store'
    });
    if (controller) init.signal = controller.signal;

    return fetch(API_BASE + path, init)
      .then(function (response) {
        return response.text().then(function (text) {
          var data = null;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch (parseError) {
              data = null;
            }
          }

          if (!response.ok) {
            return {
              ok: false,
              status: response.status,
              offline: false,
              error: (data && data.error) || 'Request failed with status ' + response.status,
              data: data
            };
          }

          if (data === null) {
            return {
              ok: false,
              status: response.status,
              offline: false,
              error: 'Unexpected response from the leaderboard service.',
              data: null
            };
          }

          return { ok: true, status: response.status, offline: false, error: null, data: data };
        });
      })
      .catch(function (error) {
        var timedOut = error && error.name === 'AbortError';
        return {
          ok: false,
          status: 0,
          offline: true,
          error: timedOut ? 'The leaderboard request timed out.' : 'Network unavailable.',
          data: null
        };
      })
      .finally(function () {
        if (timer) clearTimeout(timer);
      });
  }

  window.ApiClient = {
    isOfflineDeployment: isOfflineDeployment,

    fetchHighscores: function () {
      return request('/api/highscores', { method: 'GET' }).then(function (result) {
        if (!result.ok) return result;
        var scores = normalizeScores(result.data);
        if (!scores) {
          return {
            ok: false,
            status: result.status,
            offline: false,
            error: 'Unexpected response from the leaderboard service.',
            data: null
          };
        }
        return { ok: true, status: result.status, offline: false, error: null, data: scores };
      });
    },

    submitHighscore: function (name, score) {
      return request('/api/highscores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name, score: score })
      }).then(function (result) {
        if (!result.ok) return result;
        var scores = normalizeScores(result.data);
        if (!scores) {
          return {
            ok: false,
            status: result.status,
            offline: false,
            error: 'Unexpected response from the leaderboard service.',
            data: null
          };
        }
        return { ok: true, status: result.status, offline: false, error: null, data: scores };
      });
    },

    // Best-effort client error reporting to the backend error log
    // (POST /api/client-errors). Skipped on static deployments without an API.
    reportError: function (payload) {
      if (isOfflineDeployment) return;
      try {
        var info = payload || {};
        var body = JSON.stringify({
          message: String(info.message || 'Unknown client error').slice(0, 500),
          source: String(info.source || 'client').slice(0, 300),
          line: Number(info.line) || 0,
          column: Number(info.column) || 0,
          stack: String(info.stack || '').slice(0, 4000),
          context: String(info.context || '').slice(0, 300),
          url: String(info.url || window.location.href).slice(0, 500),
          userAgent: String(window.navigator.userAgent || '').slice(0, 400)
        });

        if (typeof navigator.sendBeacon === 'function' && !API_BASE) {
          var blob = new Blob([body], { type: 'application/json' });
          if (navigator.sendBeacon('/api/client-errors', blob)) return;
        }

        fetch(API_BASE + '/api/client-errors', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: body,
          keepalive: true,
          cache: 'no-store'
        }).catch(function () {});
      } catch (error) {
        /* never let diagnostics break gameplay */
      }
    }
  };
})();
