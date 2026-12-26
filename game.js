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
   *  Pieces — 1010! shapes with a distinct flat colour per shape family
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
    resolveBoard();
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
   *  Drag & drop (pointer events: mouse, touch, pen)
   * ------------------------------------------------------------------ */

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

  function startDrag(event, slot, pieceEl) {
    var shape = state.tray[slot];
    if (!shape) return;

    var metrics = measureBoard();
    var pieceRect = pieceEl.getBoundingClientRect();
    var isTouch = event.pointerType !== 'mouse';
    var floatW = shape.cols * metrics.cellSize + (shape.cols - 1) * metrics.gap;
    var floatH = shape.rows * metrics.cellSize + (shape.rows - 1) * metrics.gap;

    var grabX = clamp((event.clientX - pieceRect.left) / Math.max(1, pieceRect.width), 0, 1);
    var grabY = clamp((event.clientY - pieceRect.top) / Math.max(1, pieceRect.height), 0, 1);

    var floatEl = buildFloatingPiece(shape, 'fblock', metrics, 'float');
    dragLayerEl.appendChild(floatEl);

    var ghostEl = buildFloatingPiece(shape, 'ghost-block', metrics, 'ghost');
    ghostEl.hidden = true;
    ghostLayerEl.appendChild(ghostEl);

    pieceEl.classList.add('is-dragging');

    drag = {
      pointerId: event.pointerId,
      slot: slot,
      shape: shape,
      pieceEl: pieceEl,
      floatEl: floatEl,
      ghostEl: ghostEl,
      metrics: metrics,
      floatW: floatW,
      floatH: floatH,
      grabX: grabX,
      grabY: grabY,
      isTouch: isTouch,
      lift: isTouch ? metrics.cellSize * 1.05 + 14 : 0,
      target: null
    };

    bindDragListeners();
    updateDrag(event.clientX, event.clientY);
  }

  function updateDrag(clientX, clientY) {
    if (!drag) return;
    var metrics = drag.metrics;
    var shape = drag.shape;

    var left = clientX - drag.grabX * drag.floatW;
    var top = drag.isTouch ? clientY - drag.floatH - drag.lift : clientY - drag.grabY * drag.floatH;

    drag.floatEl.style.transform = 'translate3d(' + left + 'px, ' + top + 'px, 0)';

    var col = Math.round((left - metrics.originLeft) / metrics.pitchX);
    var row = Math.round((top - metrics.originTop) / metrics.pitchY);

    if (canPlace(shape, row, col)) {
      drag.target = { row: row, col: col };
      drag.ghostEl.hidden = false;
      drag.ghostEl.style.transform =
        'translate3d(' +
        (metrics.relLeft + col * metrics.pitchX) +
        'px, ' +
        (metrics.relTop + row * metrics.pitchY) +
        'px, 0)';
    } else {
      drag.target = null;
      drag.ghostEl.hidden = true;
    }
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.cancelable) event.preventDefault();
    updateDrag(event.clientX, event.clientY);
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    var current = drag;
    updateDrag(event.clientX, event.clientY);
    var target = current.target;

    unbindDragListeners();
    drag = null;

    if (target) {
      current.ghostEl.remove();
      current.floatEl.remove();
      current.pieceEl.classList.remove('is-dragging');
      placeFromTray(current.slot, current.shape, target.row, target.col);
    } else {
      returnPieceToTray(current);
    }
  }

  function onPointerCancel(event) {
    if (!drag) return;
    if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
    var current = drag;
    unbindDragListeners();
    drag = null;
    returnPieceToTray(current);
  }

  function bindDragListeners() {
    if (dragListenersBound) return;
    dragListenersBound = true;
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  }

  function unbindDragListeners() {
    if (!dragListenersBound) return;
    dragListenersBound = false;
    window.removeEventListener('pointermove', onPointerMove, { passive: false });
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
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

  function handleTrayPointerDown(event) {
    if (state.busy || state.gameOver || drag) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    var pieceEl = event.target.closest ? event.target.closest('.tray-piece') : null;
    if (!pieceEl) return;
    var slot = Number(pieceEl.dataset.slot);
    if (!state.tray[slot]) return;
    event.preventDefault();
    startDrag(event, slot, pieceEl);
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
    trayEl.addEventListener('pointerdown', handleTrayPointerDown);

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
      if (drag) onPointerCancel();
    });

    window.addEventListener('pointerdown', function unlockAudioOnce() {
      sfx.unlock();
      window.removeEventListener('pointerdown', unlockAudioOnce);
    }, { passive: true });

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
