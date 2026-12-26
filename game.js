(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Constants & helpers
   * ------------------------------------------------------------------ */

  var BOARD_SIZE = 10;
  var TOP_N = 10;
  var LINE_BASE_POINTS = 10;
  var CLEAR_ANIMATION_MS = 300;
  var TOAST_MS = 1300;

  var STORAGE_KEYS = {
    best: 'blockpuzzle.best',
    theme: 'blockpuzzle.theme',
    muted: 'blockpuzzle.muted',
    playerName: 'blockpuzzle.playerName',
    leaderboardCache: 'blockpuzzle.leaderboardCache',
    pendingScores: 'blockpuzzle.pendingScores'
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function formatNumber(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return '0';
    try {
      return n.toLocaleString('en-US');
    } catch (error) {
      return String(n);
    }
  }

  function formatScoreDate(value) {
    if (!value) return '';
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (error) {
      return date.toISOString().slice(0, 10);
    }
  }

  function sanitizeName(raw) {
    return String(raw == null ? '' : raw)
      .replace(/[\t\n\r\f\v]/g, ' ')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 20)
      .trim();
  }

  // Sends unexpected runtime errors (including drag & drop failures) to the backend
  // error log when the API is available. Never throws and never blocks gameplay.
  function reportClientError(error, context) {
    try {
      if (!window.ApiClient || typeof window.ApiClient.reportError !== 'function') return;
      var message = error && error.message ? error.message : String(error || 'Unknown error');
      window.ApiClient.reportError({
        message: message,
        source: 'game.js',
        stack: error && error.stack ? error.stack : '',
        context: context || ''
      });
    } catch (ignored) {
      /* error reporting must never break the game */
    }
  }

  function readStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (error) {
      /* storage may be blocked (private mode, quota) — play on without persistence */
    }
  }

  function readNumber(key) {
    var value = Number(readStorage(key));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function readJson(key, fallback) {
    var raw = readStorage(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    writeStorage(key, JSON.stringify(value));
  }

  /* ------------------------------------------------------------------ *
   *  Pieces — block puzzle shapes with a distinct flat colour per shape family
   * ------------------------------------------------------------------ */

  function normalizeCells(cells) {
    var minRow = Infinity;
    var minCol = Infinity;
    cells.forEach(function (cell) {
      minRow = Math.min(minRow, cell[0]);
      minCol = Math.min(minCol, cell[1]);
    });
    return cells
      .map(function (cell) {
        return [cell[0] - minRow, cell[1] - minCol];
      })
      .sort(function (a, b) {
        return a[0] - b[0] || a[1] - b[1];
      });
  }

  function rotateClockwise(cells) {
    var maxRow = 0;
    cells.forEach(function (cell) {
      maxRow = Math.max(maxRow, cell[0]);
    });
    return normalizeCells(
      cells.map(function (cell) {
        return [cell[1], maxRow - cell[0]];
      })
    );
  }

  function uniqueRotations(baseCells) {
    var rotations = [];
    var seen = {};
    var current = normalizeCells(baseCells);
    for (var i = 0; i < 4; i += 1) {
      var key = JSON.stringify(current);
      if (!seen[key]) {
        seen[key] = true;
        rotations.push(current);
      }
      current = rotateClockwise(current);
    }
    return rotations;
  }

  function makeShape(id, color, cells) {
    var norm = normalizeCells(cells);
    var rows = 0;
    var cols = 0;
    norm.forEach(function (cell) {
      rows = Math.max(rows, cell[0] + 1);
      cols = Math.max(cols, cell[1] + 1);
    });
    return { id: id, color: color, cells: norm, rows: rows, cols: cols, size: norm.length };
  }

  function buildShapes() {
    var colors = {
      single: '#f43f5e',
      bar2: '#f59e0b',
      bar3: '#10b981',
      bar4: '#3b82f6',
      bar5: '#8b5cf6',
      square2: '#ec4899',
      square3: '#06b6d4',
      l2: '#f97316',
      l3: '#84cc16'
    };

    var shapes = [];

    shapes.push(makeShape('single', colors.single, [[0, 0]]));

    [2, 3, 4, 5].forEach(function (len) {
      var horizontal = [];
      for (var c = 0; c < len; c += 1) horizontal.push([0, c]);
      var vertical = horizontal.map(function (cell) {
        return [cell[1], cell[0]];
      });
      shapes.push(makeShape('bar' + len + '-h', colors['bar' + len], horizontal));
      shapes.push(makeShape('bar' + len + '-v', colors['bar' + len], vertical));
    });

    shapes.push(
      makeShape('square2', colors.square2, [
        [0, 0], [0, 1],
        [1, 0], [1, 1]
      ])
    );

    shapes.push(
      makeShape('square3', colors.square3, [
        [0, 0], [0, 1], [0, 2],
        [1, 0], [1, 1], [1, 2],
        [2, 0], [2, 1], [2, 2]
      ])
    );

    uniqueRotations([[0, 0], [1, 0], [1, 1]]).forEach(function (cells, index) {
      shapes.push(makeShape('l2-' + index, colors.l2, cells));
    });

    uniqueRotations([[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]).forEach(function (cells, index) {
      shapes.push(makeShape('l3-' + index, colors.l3, cells));
    });

    return shapes;
  }

  var SHAPES = buildShapes();

  function randomShape() {
    return SHAPES[Math.floor(Math.random() * SHAPES.length)];
  }

  function generateTray() {
    return [randomShape(), randomShape(), randomShape()];
  }

  /* ------------------------------------------------------------------ *
   *  State & DOM references
   * ------------------------------------------------------------------ */

  var state = {
    grid: new Array(BOARD_SIZE * BOARD_SIZE).fill(null),
    tray: [null, null, null],
    score: 0,
    best: 0,
    startBest: 0,
    busy: false,
    gameOver: false,
    scoreSubmitted: false,
    lastSubmitted: null,
    soundMuted: false,
    theme: 'dark',
    leaderboard: [],
    leaderboardSource: 'none',
    leaderboardError: null,
    leaderboardLoading: false,
    playerName: ''
  };

  var appEl = document.getElementById('app');
  var boardWrapEl = document.getElementById('boardWrap');
  var boardEl = document.getElementById('board');
  var ghostLayerEl = document.getElementById('ghostLayer');
  var dragLayerEl = document.getElementById('dragLayer');
  var trayEl = document.getElementById('tray');
  var toastEl = document.getElementById('toast');

  var scoreEl = document.getElementById('score');
  var bestEl = document.getElementById('best');
  var globalBestEl = document.getElementById('globalBest');

  var leaderboardBtn = document.getElementById('leaderboardBtn');
  var soundBtn = document.getElementById('soundBtn');
  var themeBtn = document.getElementById('themeBtn');

  var leaderboardModal = document.getElementById('leaderboardModal');
  var leaderboardCardEl = leaderboardModal.querySelector('.leaderboard-card');
  var leaderboardListEl = document.getElementById('leaderboardList');
  var leaderboardEmptyEl = document.getElementById('leaderboardEmpty');
  var leaderboardNoteEl = document.getElementById('leaderboardNote');
  var leaderboardRefreshBtn = document.getElementById('leaderboardRefreshBtn');

  var gameOverModal = document.getElementById('gameOverModal');
  var finalScoreEl = document.getElementById('finalScore');
  var finalBestEl = document.getElementById('finalBest');
  var newBestBadgeEl = document.getElementById('newBestBadge');
  var submitFormEl = document.getElementById('submitScoreForm');
  var nameInputEl = document.getElementById('playerNameInput');
  var submitBtnEl = document.getElementById('submitScoreBtn');
  var submitStatusEl = document.getElementById('submitStatus');
  var playAgainBtn = document.getElementById('playAgainBtn');
  var gameOverLeaderboardBtn = document.getElementById('gameOverLeaderboardBtn');

  var traySlots = Array.prototype.slice.call(trayEl.querySelectorAll('.tray-slot'));
  var cells = [];

  for (var cellIndex = 0; cellIndex < BOARD_SIZE * BOARD_SIZE; cellIndex += 1) {
    var cellEl = document.createElement('div');
    cellEl.className = 'cell';
    cellEl.setAttribute('role', 'gridcell');
    cellEl.dataset.index = String(cellIndex);
    boardEl.appendChild(cellEl);
    cells.push(cellEl);
  }

  var drag = null;
  var dragListenersBound = false;
  var toastTimer = null;
  var lastFocusedElement = null;

  /* ------------------------------------------------------------------ *
   *  Sound effects (Web Audio API, synthesized — no assets needed)
   * ------------------------------------------------------------------ */

  var sfx = (function () {
    var ctx = null;

    function ensureContext() {
      if (state.soundMuted) return null;
      try {
        if (!ctx) {
          var AudioCtor = window.AudioContext || window.webkitAudioContext;
          if (!AudioCtor) return null;
          ctx = new AudioCtor();
        }
        if (ctx.state === 'suspended') {
          ctx.resume().catch(function () {});
        }
        return ctx;
      } catch (error) {
        return null;
      }
    }

    function tone(freq, startOffset, duration, options) {
      var audio = ensureContext();
      if (!audio) return;
      var opts = options || {};
      try {
        var osc = audio.createOscillator();
        var gainNode = audio.createGain();
        var startAt = audio.currentTime + (startOffset || 0);
        osc.type = opts.type || 'sine';
        osc.frequency.setValueAtTime(freq, startAt);
        if (opts.slideTo) {
          osc.frequency.exponentialRampToValueAtTime(opts.slideTo, startAt + duration);
        }
        var peak = opts.gain || 0.08;
        gainNode.gain.setValueAtTime(0.0001, startAt);
        gainNode.gain.exponentialRampToValueAtTime(peak, startAt + 0.012);
        gainNode.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
        osc.connect(gainNode);
        gainNode.connect(audio.destination);
        osc.start(startAt);
        osc.stop(startAt + duration + 0.03);
      } catch (error) {
        /* audio is a nice-to-have; never break gameplay for it */
      }
    }

    return {
      unlock: function () {
        ensureContext();
      },
      place: function () {
        tone(220, 0, 0.09, { type: 'triangle', gain: 0.07, slideTo: 165 });
      },
      clear: function (lines) {
        var notes = [523.25, 659.25, 783.99, 1046.5];
        var count = Math.min(notes.length, Math.max(2, lines + 1));
        for (var i = 0; i < count; i += 1) {
          tone(notes[i], i * 0.055, 0.16, { type: 'sine', gain: 0.09 });
        }
        tone(notes[count - 1] * 1.5, count * 0.055, 0.22, { type: 'triangle', gain: 0.05 });
      },
      gameOver: function () {
        [392, 329.63, 261.63, 196].forEach(function (freq, index) {
          tone(freq, index * 0.14, 0.3, { type: 'sine', gain: 0.08 });
        });
      }
    };
  })();

  /* ------------------------------------------------------------------ *
   *  Rendering helpers
   * ------------------------------------------------------------------ */

  function makeBlock(color, extraClass) {
    var block = document.createElement('div');
    block.className = 'block' + (extraClass ? ' ' + extraClass : '');
    block.style.setProperty('--pc', color);
    return block;
  }

  function renderCellBlock(index, color, animate) {
    state.grid[index] = color;
    var cell = cells[index];
    cell.classList.add('filled');
    var block = makeBlock(color, animate ? 'pop' : '');
    cell.replaceChildren(block);
    if (animate) {
      block.addEventListener(
        'animationend',
        function () {
          block.classList.remove('pop');
        },
        { once: true }
      );
    }
  }

  function removeCellBlock(index) {
    state.grid[index] = null;
    var cell = cells[index];
    cell.classList.remove('filled');
    cell.replaceChildren();
  }

  function renderTraySlot(index) {
    var shape = state.tray[index];
    var slotEl = traySlots[index];
    slotEl.classList.toggle('is-empty', !shape);
    slotEl.replaceChildren();
    if (!shape) return;

    var pieceEl = document.createElement('div');
    pieceEl.className = 'tray-piece';
    pieceEl.dataset.slot = String(index);
    pieceEl.setAttribute('role', 'button');
    pieceEl.setAttribute('aria-label', 'Drag a ' + shape.size + ' block piece onto the board');
    pieceEl.style.gridTemplateColumns = 'repeat(' + shape.cols + ', var(--tcell))';

    var occupied = {};
    shape.cells.forEach(function (cell) {
      occupied[cell[0] * shape.cols + cell[1]] = true;
    });

    for (var r = 0; r < shape.rows; r += 1) {
      for (var c = 0; c < shape.cols; c += 1) {
        var part = document.createElement('div');
        if (occupied[r * shape.cols + c]) {
          part.className = 'tblock';
          part.style.setProperty('--pc', shape.color);
        } else {
          part.className = 'tblock empty';
        }
        pieceEl.appendChild(part);
      }
    }
    slotEl.appendChild(pieceEl);
  }

  function renderTray() {
    for (var index = 0; index < traySlots.length; index += 1) {
      renderTraySlot(index);
    }
  }

  function updateScoreUi(animate) {
    scoreEl.textContent = formatNumber(state.score);
    if (animate) {
      scoreEl.classList.remove('bump');
      void scoreEl.offsetWidth;
      scoreEl.classList.add('bump');
    }
  }

  function updateBestUi() {
    bestEl.textContent = formatNumber(state.best);
  }

  function updateGlobalBestUi() {
    if (state.leaderboard.length > 0) {
      globalBestEl.textContent = formatNumber(state.leaderboard[0].score);
      globalBestEl.title = state.leaderboardSource === 'cache' ? 'Cached global high score (offline)' : 'Global high score';
    } else {
      globalBestEl.textContent = '—';
      globalBestEl.title = 'No global score available yet';
    }
  }

  function showToast(message) {
    if (toastTimer) clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.classList.add('show');
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
      toastTimer = null;
    }, TOAST_MS);
  }

  function hideToast() {
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    toastEl.classList.remove('show');
  }

  function setSubmitStatus(message, type) {
    submitStatusEl.textContent = message || '';
    submitStatusEl.className = 'form-status' + (type ? ' ' + type : '');
  }

  /* ------------------------------------------------------------------ *
   *  Scoring & board logic
   * ------------------------------------------------------------------ */

  function addScore(points) {
    if (!points) return;
    state.score += points;
    updateScoreUi(true);
  }

  function lineBonus(lines) {
    if (lines <= 0) return 0;
    return LINE_BASE_POINTS * ((lines * (lines + 1)) / 2);
  }

  function updateBestLive() {
    if (state.score > state.best) {
      state.best = state.score;
      writeStorage(STORAGE_KEYS.best, String(state.best));
    }
    updateBestUi();
  }

  function canPlace(shape, row, col) {
    if (row < 0 || col < 0) return false;
    if (row + shape.rows > BOARD_SIZE || col + shape.cols > BOARD_SIZE) return false;
    for (var i = 0; i < shape.cells.length; i += 1) {
      var r = row + shape.cells[i][0];
      var c = col + shape.cells[i][1];
      if (state.grid[r * BOARD_SIZE + c]) return false;
    }
    return true;
  }

  function canShapeFitAnywhere(shape) {
    for (var row = 0; row <= BOARD_SIZE - shape.rows; row += 1) {
      for (var col = 0; col <= BOARD_SIZE - shape.cols; col += 1) {
        if (canPlace(shape, row, col)) return true;
      }
    }
    return false;
  }

  function anyTrayPieceFits() {
    return state.tray.some(function (shape) {
      return shape && canShapeFitAnywhere(shape);
    });
  }

  function rowIsFull(row) {
    for (var col = 0; col < BOARD_SIZE; col += 1) {
      if (!state.grid[row * BOARD_SIZE + col]) return false;
    }
    return true;
  }

  function colIsFull(col) {
    for (var row = 0; row < BOARD_SIZE; row += 1) {
      if (!state.grid[row * BOARD_SIZE + col]) return false;
    }
    return true;
  }

  function placeFromTray(slot, shape, row, col) {
    state.tray[slot] = null;
    renderTraySlot(slot);
    state.busy = true;
    sfx.place();

    shape.cells.forEach(function (cell) {
      var index = (row + cell[0]) * BOARD_SIZE + (col + cell[1]);
      renderCellBlock(index, shape.color, true);
    });

    addScore(shape.size);
    updateBestLive();
    resolveBoard().catch(function (error) {
      reportClientError(error, 'resolveBoard');
      state.busy = false;
    });
  }

  async function resolveBoard() {
    var fullRows = [];
    var fullCols = [];
    var i;

    for (i = 0; i < BOARD_SIZE; i += 1) {
      if (rowIsFull(i)) fullRows.push(i);
      if (colIsFull(i)) fullCols.push(i);
    }

    var lines = fullRows.length + fullCols.length;

    if (lines > 0) {
      var clearSet = {};
      fullRows.forEach(function (row) {
        for (var col = 0; col < BOARD_SIZE; col += 1) clearSet[row * BOARD_SIZE + col] = true;
      });
      fullCols.forEach(function (col) {
        for (var row = 0; row < BOARD_SIZE; row += 1) clearSet[row * BOARD_SIZE + col] = true;
      });

      var bonus = lineBonus(lines);
      addScore(bonus);
      sfx.clear(lines);
      showToast(
        lines === 1
          ? 'Line clear! +' + bonus
          : lines + ' lines! +' + bonus + ' combo'
      );

      Object.keys(clearSet).forEach(function (key) {
        var block = cells[Number(key)].querySelector('.block');
        if (block) block.classList.add('clearing');
      });

      await sleep(CLEAR_ANIMATION_MS);

      Object.keys(clearSet).forEach(function (key) {
        removeCellBlock(Number(key));
      });
    }

    if (state.tray.every(function (shape) { return !shape; })) {
      state.tray = generateTray();
      renderTray();
    }

    updateBestLive();
    state.busy = false;

    if (!anyTrayPieceFits()) {
      endGame();
    }
  }

  /* ------------------------------------------------------------------ *
   *  Drag & drop — pointer events with mouse/touch fallbacks
   * ------------------------------------------------------------------ */

  var supportsPointerEvents = typeof window.PointerEvent === 'function';

  function measureBoard() {
    var first = cells[0].getBoundingClientRect();
    var second = cells[1].getBoundingClientRect();
    var below = cells[BOARD_SIZE].getBoundingClientRect();
    var wrapRect = boardWrapEl.getBoundingClientRect();
    return {
      cellSize: first.width,
      gap: Math.max(0, second.left - first.right),
      pitchX: second.left - first.left,
      pitchY: below.top - first.top,
      originLeft: first.left,
      originTop: first.top,
      relLeft: first.left - wrapRect.left,
      relTop: first.top - wrapRect.top
    };
  }

  function buildFloatingPiece(shape, colorClass, metrics, kind) {
    var element = document.createElement('div');
    element.className = kind === 'ghost' ? 'ghost-piece' : 'floating-piece';
    element.style.gridTemplateColumns = 'repeat(' + shape.cols + ', ' + metrics.cellSize + 'px)';
    element.style.gap = metrics.gap + 'px';

    var occupied = {};
    shape.cells.forEach(function (cell) {
      occupied[cell[0] * shape.cols + cell[1]] = true;
    });

    for (var r = 0; r < shape.rows; r += 1) {
      for (var c = 0; c < shape.cols; c += 1) {
        var part = document.createElement('div');
        var hasBlock = !!occupied[r * shape.cols + c];
        part.className = colorClass + (hasBlock ? '' : ' empty');
        if (hasBlock) part.style.setProperty('--pc', shape.color);
        part.style.width = metrics.cellSize + 'px';
        part.style.height = metrics.cellSize + 'px';
        element.appendChild(part);
      }
    }
    return element;
  }

  function startDrag(input, slot, shape, pieceEl) {
    var metrics = measureBoard();
    var pieceRect = pieceEl.getBoundingClientRect();
    var pointerType = input.pointerType || 'mouse';
    var isTouch = pointerType === 'touch' || pointerType === 'pen';
    var floatW = shape.cols * metrics.cellSize + (shape.cols - 1) * metrics.gap;
    var floatH = shape.rows * metrics.cellSize + (shape.rows - 1) * metrics.gap;

    // Keep the grab point when the player grabs the piece itself. If they grab the
    // surrounding slot (larger hit area), centre the piece under their finger.
    var rawX = (input.clientX - pieceRect.left) / Math.max(1, pieceRect.width);
    var rawY = (input.clientY - pieceRect.top) / Math.max(1, pieceRect.height);
    var grabX = rawX < 0 || rawX > 1 ? 0.5 : clamp(rawX, 0, 1);
    var grabY = rawY < 0 || rawY > 1 ? 0.5 : clamp(rawY, 0, 1);

    var floatEl = buildFloatingPiece(shape, 'fblock', metrics, 'float');
    dragLayerEl.appendChild(floatEl);

    var ghostEl = buildFloatingPiece(shape, 'ghost-block', metrics, 'ghost');
    ghostEl.hidden = true;
    ghostLayerEl.appendChild(ghostEl);

    pieceEl.classList.add('is-dragging');

    drag = {
      pointerId: input.pointerId,
      pointerType: pointerType,
      slot: slot,
      shape: shape,
      pieceEl: pieceEl,
      floatEl: floatEl,
      ghostEl: ghostEl,
      floatW: floatW,
      floatH: floatH,
      grabX: grabX,
      grabY: grabY,
      isTouch: isTouch,
      lift: 0,
      target: null
    };

    bindDragListeners();
    updateDrag(input.clientX, input.clientY);
  }

  function targetForPosition(shape, floatLeft, floatTop, metrics) {
    var col = Math.round((floatLeft - metrics.originLeft) / metrics.pitchX);
    var row = Math.round((floatTop - metrics.originTop) / metrics.pitchY);

    if (canPlace(shape, row, col)) return { row: row, col: col };

    // Dropping on top of existing blocks is always invalid — the piece goes back
    // to the tray. Only a placement that pokes a fraction of a cell over the board
    // edge gets a second chance at the nearest in-bounds cells.
    var outOfBounds = row < 0 || col < 0 || row + shape.rows > BOARD_SIZE || col + shape.cols > BOARD_SIZE;
    if (!outOfBounds) return null;
    if (row < -1 || row > BOARD_SIZE || col < -1 || col > BOARD_SIZE) return null;

    var nudges = [
      [0, -1], [0, 1], [-1, 0], [1, 0],
      [-1, -1], [-1, 1], [1, -1], [1, 1]
    ];
    var best = null;
    var bestDistance = Infinity;

    for (var i = 0; i < nudges.length; i += 1) {
      var r = row + nudges[i][0];
      var c = col + nudges[i][1];
      if (!canPlace(shape, r, c)) continue;
      var dr = (r - row) * metrics.pitchY;
      var dc = (c - col) * metrics.pitchX;
      var distance = dr * dr + dc * dc;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { row: r, col: c };
      }
    }
    return best;
  }

  function updateDrag(clientX, clientY) {
    if (!drag) return;

    // Re-measure on every move so the drop target stays accurate after scrolls,
    // resizes, zoom changes or mobile browser chrome collapsing.
    var metrics = measureBoard();
    var shape = drag.shape;

    if (drag.isTouch && !drag.lift) {
      drag.lift = metrics.cellSize * 1.05 + 14;
    }

    var left = clientX - drag.grabX * drag.floatW;
    var top = drag.isTouch ? clientY - drag.floatH - drag.lift : clientY - drag.grabY * drag.floatH;

    drag.floatEl.style.transform = 'translate3d(' + left + 'px, ' + top + 'px, 0)';

    var target = targetForPosition(shape, left, top, metrics);

    if (target) {
      drag.target = target;
      drag.ghostEl.hidden = false;
      drag.ghostEl.style.transform =
        'translate3d(' +
        (metrics.relLeft + target.col * metrics.pitchX) +
        'px, ' +
        (metrics.relTop + target.row * metrics.pitchY) +
        'px, 0)';
    } else {
      drag.target = null;
      drag.ghostEl.hidden = true;
    }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.cancelable) event.preventDefault();
    try {
      updateDrag(event.clientX, event.clientY);
    } catch (error) {
      reportClientError(error, 'drag pointermove');
      cancelDrag();
    }
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    try {
      updateDrag(event.clientX, event.clientY);
    } catch (error) {
      reportClientError(error, 'drag pointerup');
      cancelDrag();
      return;
    }
    finishDrag(true);
  }

  function onPointerCancel(event) {
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    finishDrag(false);
  }

  function findTouch(list, id) {
    if (!list) return null;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].identifier === id) return list[i];
    }
    return null;
  }

  function onFallbackMouseMove(event) {
    if (!drag || drag.pointerType !== 'mouse') return;
    try {
      updateDrag(event.clientX, event.clientY);
    } catch (error) {
      reportClientError(error, 'mousemove drag');
      cancelDrag();
    }
  }

  function onFallbackMouseUp(event) {
    if (!drag || drag.pointerType !== 'mouse') return;
    try {
      updateDrag(event.clientX, event.clientY);
    } catch (error) {
      reportClientError(error, 'mouseup drag');
      cancelDrag();
      return;
    }
    finishDrag(true);
  }

  function onFallbackTouchMove(event) {
    if (!drag || drag.pointerType !== 'touch') return;
    var point = findTouch(event.changedTouches, drag.pointerId) || findTouch(event.touches, drag.pointerId);
    if (!point) return;
    if (event.cancelable) event.preventDefault();
    try {
      updateDrag(point.clientX, point.clientY);
    } catch (error) {
      reportClientError(error, 'touchmove drag');
      cancelDrag();
    }
  }

  function onFallbackTouchEnd(event) {
    if (!drag || drag.pointerType !== 'touch') return;
    var point = findTouch(event.changedTouches, drag.pointerId);
    if (!point) return;
    try {
      updateDrag(point.clientX, point.clientY);
    } catch (error) {
      reportClientError(error, 'touchend drag');
      cancelDrag();
      return;
    }
    finishDrag(true);
  }

  function onFallbackTouchCancel(event) {
    if (!drag || drag.pointerType !== 'touch') return;
    if (!findTouch(event.changedTouches, drag.pointerId)) return;
    finishDrag(false);
  }

  function onWindowBlur() {
    cancelDrag();
  }

  function onVisibilityChange() {
    if (document.hidden) cancelDrag();
  }

  function bindDragListeners() {
    if (dragListenersBound) return;
    dragListenersBound = true;

    if (supportsPointerEvents) {
      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    } else {
      window.addEventListener('mousemove', onFallbackMouseMove);
      window.addEventListener('mouseup', onFallbackMouseUp);
      window.addEventListener('touchmove', onFallbackTouchMove, { passive: false });
      window.addEventListener('touchend', onFallbackTouchEnd);
      window.addEventListener('touchcancel', onFallbackTouchCancel);
    }

    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  function unbindDragListeners() {
    if (!dragListenersBound) return;
    dragListenersBound = false;

    if (supportsPointerEvents) {
      window.removeEventListener('pointermove', onPointerMove, { passive: false });
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
    } else {
      window.removeEventListener('mousemove', onFallbackMouseMove);
      window.removeEventListener('mouseup', onFallbackMouseUp);
      window.removeEventListener('touchmove', onFallbackTouchMove, { passive: false });
      window.removeEventListener('touchend', onFallbackTouchEnd);
      window.removeEventListener('touchcancel', onFallbackTouchCancel);
    }

    window.removeEventListener('blur', onWindowBlur);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  function finishDrag(commit) {
    if (!drag) return;
    var current = drag;
    drag = null;
    unbindDragListeners();

    var target = commit ? current.target : null;

    if (target) {
      current.ghostEl.remove();
      current.floatEl.remove();
      current.pieceEl.classList.remove('is-dragging');
      try {
        placeFromTray(current.slot, current.shape, target.row, target.col);
      } catch (error) {
        reportClientError(error, 'placeFromTray');
        state.busy = false;
      }
    } else {
      returnPieceToTray(current);
    }
  }

  function cancelDrag() {
    if (!drag) return;
    finishDrag(false);
  }

  function returnPieceToTray(current) {
    current.ghostEl.remove();
    var trayRect = current.pieceEl.getBoundingClientRect();
    var floatEl = current.floatEl;
    var pieceEl = current.pieceEl;
    var finalized = false;

    function finalize() {
      if (finalized) return;
      finalized = true;
      floatEl.remove();
      if (!drag || drag.pieceEl !== pieceEl) {
        pieceEl.classList.remove('is-dragging');
      }
    }

    if (typeof floatEl.animate === 'function' && trayRect.width > 0) {
      var scale = trayRect.width / Math.max(1, current.floatW);
      var fromTransform = floatEl.style.transform || 'translate3d(0px, 0px, 0)';
      var animation = floatEl.animate(
        [
          { transform: fromTransform, opacity: 1 },
          {
            transform: 'translate3d(' + trayRect.left + 'px, ' + trayRect.top + 'px, 0) scale(' + scale + ')',
            opacity: 0.25
          }
        ],
        { duration: 190, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }
      );
      animation.finished.then(finalize).catch(finalize);
      setTimeout(finalize, 260);
    } else {
      finalize();
    }
  }

  function tryStartDrag(target, clientX, clientY, pointerType, pointerId) {
    try {
      if (state.busy || state.gameOver || drag) return false;

      // Anywhere inside a filled tray slot starts the drag — a much larger hit area
      // than just the block cells themselves.
      var slotEl = target && target.closest ? target.closest('.tray-slot') : null;
      if (!slotEl) return false;

      var slot = Number(slotEl.dataset.slot);
      var shape = state.tray[slot];
      if (!shape) return false;

      var pieceEl = slotEl.querySelector('.tray-piece');
      if (!pieceEl) return false;

      startDrag(
        { clientX: clientX, clientY: clientY, pointerType: pointerType, pointerId: pointerId },
        slot,
        shape,
        pieceEl
      );
      return true;
    } catch (error) {
      reportClientError(error, 'startDrag');
      cancelDrag();
      return false;
    }
  }

  function handleTrayPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    var started = tryStartDrag(event.target, event.clientX, event.clientY, event.pointerType || 'mouse', event.pointerId);
    if (!started) return;
    event.preventDefault();
    if (trayEl.setPointerCapture && event.pointerId !== undefined) {
      try {
        trayEl.setPointerCapture(event.pointerId);
      } catch (error) {
        /* pointer capture is an enhancement; window listeners still receive the events */
      }
    }
  }

  function handleTrayMouseDown(event) {
    if (supportsPointerEvents || event.button !== 0) return;
    if (tryStartDrag(event.target, event.clientX, event.clientY, 'mouse', 'mouse')) {
      event.preventDefault();
    }
  }

  function handleTrayTouchStart(event) {
    if (supportsPointerEvents) return;
    var point = event.changedTouches && event.changedTouches[0];
    if (!point) return;
    if (tryStartDrag(event.target, point.clientX, point.clientY, 'touch', point.identifier)) {
      if (event.cancelable) event.preventDefault();
    }
  }

  /* ------------------------------------------------------------------ *
   *  Game over & score submission
   * ------------------------------------------------------------------ */

  function endGame() {
    if (state.gameOver) return;
    state.gameOver = true;
    state.busy = true;
    sfx.gameOver();

    var isNewBest = state.score > state.startBest && state.score > 0;
    finalScoreEl.textContent = formatNumber(state.score);
    finalBestEl.textContent = formatNumber(state.best);
    newBestBadgeEl.hidden = !isNewBest;

    state.scoreSubmitted = false;
    submitBtnEl.disabled = false;
    submitBtnEl.textContent = 'Submit score';
    nameInputEl.disabled = false;
    nameInputEl.value = state.playerName || '';
    setSubmitStatus('', '');

    openModal(gameOverModal);

    if (window.matchMedia && window.matchMedia('(min-width: 640px)').matches) {
      setTimeout(function () {
        if (!gameOverModal.hidden) {
          try {
            nameInputEl.focus();
          } catch (error) {}
        }
      }, 260);
    }
  }

  function queuePendingScore(name, score) {
    var queue = readJson(STORAGE_KEYS.pendingScores, []);
    if (!Array.isArray(queue)) queue = [];
    queue.push({
      id: Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      name: name,
      score: score,
      queuedAt: new Date().toISOString()
    });
    writeJson(STORAGE_KEYS.pendingScores, queue.slice(-20));
  }

  async function flushPendingScores() {
    if (window.ApiClient.isOfflineDeployment) return;
    var queue = readJson(STORAGE_KEYS.pendingScores, []);
    if (!Array.isArray(queue) || queue.length === 0) return;

    var remaining = [];
    var latestScores = null;

    for (var i = 0; i < queue.length; i += 1) {
      var item = queue[i];
      if (!item || !item.name || !item.score) continue;
      var result = await window.ApiClient.submitHighscore(item.name, item.score);
      if (result.ok) {
        latestScores = result.data;
      } else if (result.status === 0 || result.status >= 500) {
        remaining.push(item);
      }
      /* 4xx responses are dropped — the entry is invalid and will never succeed */
    }

    writeJson(STORAGE_KEYS.pendingScores, remaining);
    if (latestScores) {
      updateLeaderboardState(latestScores, 'server');
    }
  }

  async function handleSubmitScore(event) {
    event.preventDefault();
    if (state.scoreSubmitted) return;

    var name = sanitizeName(nameInputEl.value);
    if (!name) {
      setSubmitStatus('Please enter a name (1–20 characters).', 'error');
      nameInputEl.focus();
      return;
    }
    if (!Number.isInteger(state.score) || state.score < 1) {
      setSubmitStatus('Score must be at least 1 to submit.', 'error');
      return;
    }

    state.playerName = name;
    writeStorage(STORAGE_KEYS.playerName, name);

    if (window.ApiClient.isOfflineDeployment) {
      state.scoreSubmitted = true;
      submitBtnEl.disabled = true;
      submitBtnEl.textContent = 'Saved locally';
      nameInputEl.disabled = true;
      setSubmitStatus(
        'Global leaderboard needs the Azure Functions API. Your best score is saved on this device.',
        'info'
      );
      return;
    }

    submitBtnEl.disabled = true;
    submitBtnEl.textContent = 'Submitting…';
    nameInputEl.disabled = true;

    var result = await window.ApiClient.submitHighscore(name, state.score);

    if (result.ok) {
      state.scoreSubmitted = true;
      state.lastSubmitted = { name: name, score: state.score };
      updateLeaderboardState(result.data, 'server');
      submitBtnEl.textContent = 'Submitted';
      var rank = -1;
      for (var i = 0; i < result.data.length; i += 1) {
        var entry = result.data[i];
        if (entry.name === name && entry.score === state.score) {
          rank = i;
          break;
        }
      }
      setSubmitStatus(
        rank >= 0
          ? 'Submitted! You are #' + (rank + 1) + ' on the global leaderboard.'
          : 'Score submitted to the global leaderboard!',
        'success'
      );
      return;
    }

    if (result.status === 0 || result.status >= 500) {
      queuePendingScore(name, state.score);
      state.scoreSubmitted = true;
      submitBtnEl.textContent = 'Saved locally';
      setSubmitStatus(
        'The leaderboard is unreachable right now. Your score is saved locally and will be submitted automatically when you are back online.',
        'info'
      );
      return;
    }

    submitBtnEl.disabled = false;
    submitBtnEl.textContent = 'Submit score';
    nameInputEl.disabled = false;
    setSubmitStatus(result.error || 'Could not submit score. Please try again.', 'error');
  }

  /* ------------------------------------------------------------------ *
   *  Leaderboard
   * ------------------------------------------------------------------ */

  function normalizeCachedScores(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(function (entry) {
        return entry && typeof entry === 'object' && Number.isFinite(Number(entry.score)) && typeof entry.name === 'string';
      })
      .map(function (entry) {
        return {
          name: entry.name,
          score: Number(entry.score),
          createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null
        };
      })
      .sort(function (a, b) {
        return b.score - a.score;
      })
      .slice(0, TOP_N);
  }

  function readLeaderboardCache() {
    var cached = readJson(STORAGE_KEYS.leaderboardCache, null);
    if (!cached || !Array.isArray(cached.scores)) return null;
    var scores = normalizeCachedScores(cached.scores);
    return scores.length > 0 ? scores : null;
  }

  function applyCachedLeaderboard() {
    var cached = readLeaderboardCache();
    if (cached) {
      state.leaderboard = cached;
      state.leaderboardSource = 'cache';
    }
    updateGlobalBestUi();
    renderLeaderboard();
  }

  function updateLeaderboardState(scores, source) {
    state.leaderboard = Array.isArray(scores) ? scores : [];
    state.leaderboardSource = source;
    state.leaderboardError = null;
    if (source === 'server') {
      writeJson(STORAGE_KEYS.leaderboardCache, {
        savedAt: new Date().toISOString(),
        scores: state.leaderboard
      });
    }
    updateGlobalBestUi();
    renderLeaderboard();
  }

  function renderLeaderboard() {
    var scores = state.leaderboard || [];
    var loading = state.leaderboardLoading;

    leaderboardCardEl.classList.toggle('is-loading', loading);

    var note = 'Top 10 global scores';
    if (loading) {
      note = 'Loading top scores…';
    } else if (state.leaderboardSource === 'cache') {
      note = 'Offline — showing the last saved leaderboard';
    } else if (state.leaderboardSource === 'server') {
      note = 'Top 10 global scores';
    } else if (window.ApiClient.isOfflineDeployment) {
      note = 'Local mode — leaderboard API not connected';
    } else if (state.leaderboardError) {
      note = 'Leaderboard unavailable';
    }
    leaderboardNoteEl.textContent = note;

    leaderboardListEl.replaceChildren();
    scores.forEach(function (entry, index) {
      var li = document.createElement('li');
      li.className = 'lb-row' + (index < 3 ? ' is-top' : '');
      li.dataset.rank = String(index + 1);
      if (
        state.lastSubmitted &&
        entry.name === state.lastSubmitted.name &&
        entry.score === state.lastSubmitted.score
      ) {
        li.classList.add('is-me');
      }

      var rankEl = document.createElement('span');
      rankEl.className = 'lb-rank';
      rankEl.textContent = String(index + 1);

      var playerEl = document.createElement('span');
      playerEl.className = 'lb-player';

      var nameEl = document.createElement('span');
      nameEl.className = 'lb-name';
      nameEl.textContent = entry.name;
      nameEl.title = entry.name;

      var dateEl = document.createElement('span');
      dateEl.className = 'lb-date';
      dateEl.textContent = formatScoreDate(entry.createdAt) || '—';

      playerEl.appendChild(nameEl);
      playerEl.appendChild(dateEl);

      var scoreElRow = document.createElement('span');
      scoreElRow.className = 'lb-score';
      scoreElRow.textContent = formatNumber(entry.score);

      li.appendChild(rankEl);
      li.appendChild(playerEl);
      li.appendChild(scoreElRow);
      leaderboardListEl.appendChild(li);
    });

    var isEmpty = scores.length === 0;
    leaderboardListEl.hidden = isEmpty;
    leaderboardEmptyEl.hidden = !isEmpty;

    if (isEmpty) {
      if (loading) {
        leaderboardEmptyEl.textContent = 'Loading leaderboard…';
      } else if (window.ApiClient.isOfflineDeployment) {
        leaderboardEmptyEl.textContent =
          'The global leaderboard is not connected in this static deployment. Your personal best and pending scores are stored on this device.';
      } else if (state.leaderboardError) {
        leaderboardEmptyEl.textContent =
          'Could not load the global leaderboard right now (' + state.leaderboardError + '). Your personal best is saved on this device.';
      } else {
        leaderboardEmptyEl.textContent = 'No scores yet. Be the first to make the leaderboard!';
      }
    }

    var refreshDisabled = loading || window.ApiClient.isOfflineDeployment;
    leaderboardRefreshBtn.disabled = refreshDisabled;
    leaderboardRefreshBtn.textContent = loading ? 'Refreshing…' : 'Refresh';
  }

  async function refreshLeaderboard() {
    if (state.leaderboardLoading) return null;

    if (window.ApiClient.isOfflineDeployment) {
      if (state.leaderboardSource !== 'server') {
        state.leaderboardSource = state.leaderboard.length > 0 ? 'cache' : 'none';
      }
      renderLeaderboard();
      return { ok: false, offline: true, status: 0, error: 'Leaderboard API not connected.', data: null };
    }

    state.leaderboardLoading = true;
    renderLeaderboard();

    var result = await window.ApiClient.fetchHighscores();
    state.leaderboardLoading = false;

    if (result.ok) {
      updateLeaderboardState(result.data, 'server');
    } else {
      state.leaderboardError = result.error || 'Network unavailable';
      if (state.leaderboardSource !== 'server') {
        var cached = readLeaderboardCache();
        state.leaderboard = cached || [];
        state.leaderboardSource = cached ? 'cache' : 'none';
      }
      updateGlobalBestUi();
      renderLeaderboard();
    }
    return result;
  }

  /* ------------------------------------------------------------------ *
   *  Modals, theme, sound toggles
   * ------------------------------------------------------------------ */

  function openModal(modal) {
    lastFocusedElement = document.activeElement;
    modal.hidden = false;
    var focusTarget = modal.querySelector('button, input');
    if (focusTarget && modal === leaderboardModal) {
      setTimeout(function () {
        try {
          focusTarget.focus();
        } catch (error) {}
      }, 20);
    }
  }

  function closeModal(modal) {
    if (modal.hidden) return;
    modal.hidden = true;
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function' && document.contains(lastFocusedElement)) {
      try {
        lastFocusedElement.focus();
      } catch (error) {}
    }
  }

  function openLeaderboard() {
    openModal(leaderboardModal);
    refreshLeaderboard();
  }

  function applyTheme(theme) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', state.theme);
    writeStorage(STORAGE_KEYS.theme, state.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', state.theme === 'light' ? '#edf1f8' : '#0a0f1d');
    themeBtn.setAttribute('aria-label', state.theme === 'light' ? 'Switch to dark theme' : 'Switch to light theme');
    themeBtn.title = state.theme === 'light' ? 'Dark mode' : 'Light mode';
  }

  function applyMuted(muted) {
    state.soundMuted = !!muted;
    document.documentElement.dataset.muted = state.soundMuted ? 'true' : 'false';
    soundBtn.setAttribute('aria-pressed', state.soundMuted ? 'true' : 'false');
    soundBtn.setAttribute('aria-label', state.soundMuted ? 'Unmute sound' : 'Mute sound');
    soundBtn.title = state.soundMuted ? 'Unmute sound' : 'Mute sound';
    writeStorage(STORAGE_KEYS.muted, state.soundMuted ? '1' : '0');
  }

  /* ------------------------------------------------------------------ *
   *  New game
   * ------------------------------------------------------------------ */

  function newGame() {
    if (drag) {
      unbindDragListeners();
      if (drag.ghostEl) drag.ghostEl.remove();
      if (drag.floatEl) drag.floatEl.remove();
      drag = null;
    }

    hideToast();
    cells.forEach(function (cell, index) {
      cell.replaceChildren();
      cell.classList.remove('filled');
      state.grid[index] = null;
    });

    state.score = 0;
    state.busy = false;
    state.gameOver = false;
    state.scoreSubmitted = false;
    state.lastSubmitted = null;
    state.startBest = state.best;
    state.tray = generateTray();

    renderTray();
    updateScoreUi(false);
    updateBestUi();

    // Reset the game-over form for the next round.
    submitStatusEl.textContent = '';
    submitStatusEl.className = 'form-status';
    submitBtnEl.disabled = false;
    submitBtnEl.textContent = 'Submit score';
    nameInputEl.disabled = false;

    closeModal(leaderboardModal);
    closeModal(gameOverModal);
  }

  /* ------------------------------------------------------------------ *
   *  Event wiring & init
   * ------------------------------------------------------------------ */

  function bindEvents() {
    if (supportsPointerEvents) {
      trayEl.addEventListener('pointerdown', handleTrayPointerDown);
    } else {
      trayEl.addEventListener('mousedown', handleTrayMouseDown);
      trayEl.addEventListener('touchstart', handleTrayTouchStart, { passive: false });
    }

    // Stop the browser's native drag / text selection / long-press menu from
    // interfering with block dragging.
    document.addEventListener('dragstart', function (event) {
      event.preventDefault();
    });
    var blockContextMenu = function (event) {
      event.preventDefault();
    };
    trayEl.addEventListener('contextmenu', blockContextMenu);
    boardEl.addEventListener('contextmenu', blockContextMenu);

    window.addEventListener('error', function (event) {
      var error = event.error && event.error.message ? event.error : { message: event.message || 'Uncaught error', stack: '' };
      reportClientError(
        error,
        'window.error ' + (event.filename || '') + ':' + (event.lineno || 0) + ':' + (event.colno || 0)
      );
    });
    window.addEventListener('unhandledrejection', function (event) {
      var reason = event.reason && event.reason.message ? event.reason : { message: String(event.reason || 'Unhandled rejection'), stack: '' };
      reportClientError(reason, 'unhandledrejection');
    });

    themeBtn.addEventListener('click', function () {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });

    soundBtn.addEventListener('click', function () {
      applyMuted(!state.soundMuted);
      if (!state.soundMuted) sfx.place();
    });

    leaderboardBtn.addEventListener('click', openLeaderboard);
    gameOverLeaderboardBtn.addEventListener('click', openLeaderboard);

    leaderboardModal.addEventListener('click', function (event) {
      var target = event.target;
      if (target && target.closest && target.closest('[data-close="leaderboard"]')) {
        closeModal(leaderboardModal);
      }
    });

    leaderboardRefreshBtn.addEventListener('click', function () {
      refreshLeaderboard();
    });

    submitFormEl.addEventListener('submit', handleSubmitScore);

    playAgainBtn.addEventListener('click', function () {
      newGame();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !leaderboardModal.hidden) {
        closeModal(leaderboardModal);
      }
    });

    window.addEventListener('resize', function () {
      if (drag) cancelDrag();
    });

    var unlockAudioOnce = function () {
      sfx.unlock();
      window.removeEventListener('pointerdown', unlockAudioOnce);
      window.removeEventListener('mousedown', unlockAudioOnce);
      window.removeEventListener('touchstart', unlockAudioOnce);
    };
    window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
    window.addEventListener('mousedown', unlockAudioOnce, { passive: true });
    window.addEventListener('touchstart', unlockAudioOnce, { passive: true });

    window.addEventListener('online', function () {
      refreshLeaderboard().then(function () {
        return flushPendingScores();
      }).catch(function () {});
    });
  }

  async function init() {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
    applyMuted(readStorage(STORAGE_KEYS.muted) === '1');

    state.best = readNumber(STORAGE_KEYS.best);
    state.playerName = sanitizeName(readStorage(STORAGE_KEYS.playerName) || '');

    bindEvents();
    applyCachedLeaderboard();
    newGame();

    try {
      await refreshLeaderboard();
      await flushPendingScores();
    } catch (error) {
      /* offline play must keep working even if the leaderboard bootstrapping fails */
    }
  }

  init();
})();
