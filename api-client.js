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
    }
  };
})();
