/* 천자문 한자 공부방 — standalone study app (localStorage only, no backend) */
(function () {
  'use strict';

  var DATA = window.HANJA_DATA;
  var STORAGE_KEY = 'hanja_study_standalone_v1';
  var GRADES = ['g9', 'g8', 'g7', 'gm'];
  var CHUNK_SIZE = 50;
  var CHUNK_COUNT = 18;
  // 중등 900자(data-middle.js)는 '중등' 탭을 처음 누를 때 지연 로딩합니다.
  var MIDDLE_STUB = { id: 'gm', name: '중등', subtitle: '교육부 중학교 한문 교육용 기초한자 900자 (50자씩 18묶음)', chars: [] };
  var MODES = [
    { id: 'learn', label: '① 모양·이름 배우기' },
    { id: 'write', label: '② 획순 받아쓰기' },
    { id: 'quiz', label: '③ 객관식 문제' }
  ];
  var HW_DATA_BASE = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/';
  var FALLBACK = (DATA && DATA.meta && DATA.meta.hanziFallback) || {};
  function mergeFallback(map) {
    if (!map) return;
    for (var k in map) {
      if (Object.prototype.hasOwnProperty.call(map, k) && !FALLBACK[k]) FALLBACK[k] = map[k];
    }
  }

  function $(id) { return document.getElementById(id); }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* ---------------- state ---------------- */
  function freshGradeState() {
    return { seen: [], mastered: [], dictDone: [], quizBest: null, wrong: [] };
  }
  function defaultState() {
    return {
      version: 1,
      activeGrade: 'g9',
      activeMode: 'learn',
      tzOnly: false,
      gmChunk: 1,
      gmQuery: '',
      grades: {
        g9: freshGradeState(),
        g8: freshGradeState(),
        g7: freshGradeState(),
        gm: freshGradeState()
      }
    };
  }

  function loadState() {
    var base = defaultState();
    var raw = null;
    try { raw = window.localStorage.getItem(STORAGE_KEY); } catch (e) { return base; }
    if (!raw) return base;
    try {
      var p = JSON.parse(raw);
      if (!p || typeof p !== 'object') return base;
      if (GRADES.indexOf(p.activeGrade) >= 0) base.activeGrade = p.activeGrade;
      if (['learn', 'write', 'quiz'].indexOf(p.activeMode) >= 0) base.activeMode = p.activeMode;
      base.tzOnly = !!p.tzOnly;
      var ch = Number(p.gmChunk);
      if (isFinite(ch) && ch >= 0 && ch <= CHUNK_COUNT && Math.floor(ch) === ch) base.gmChunk = ch;
      if (typeof p.gmQuery === 'string') base.gmQuery = p.gmQuery.slice(0, 40);
      GRADES.forEach(function (g) {
        var src = (p.grades && p.grades[g]) || {};
        var dst = base.grades[g];
        ['seen', 'mastered', 'dictDone', 'wrong'].forEach(function (k) {
          if (Array.isArray(src[k])) {
            dst[k] = src[k].filter(function (x) { return typeof x === 'string'; });
          }
        });
        if (typeof src.quizBest === 'number' && isFinite(src.quizBest)) {
          dst.quizBest = Math.max(0, Math.min(10, Math.round(src.quizBest)));
        }
      });
    } catch (e) {
      return base;
    }
    return base;
  }

  var storageWarned = false;
  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      if (!storageWarned) {
        storageWarned = true;
        toast('이 브라우저에서는 진도 저장이 제한돼요.');
      }
    }
  }

  var state = loadState();

  function hasGrade(g) { return !!(DATA.grades && DATA.grades[g]); }
  function gradeData(g) {
    var id = g || state.activeGrade;
    if (DATA.grades && DATA.grades[id]) return DATA.grades[id];
    if (id === 'gm') return MIDDLE_STUB;
    return DATA.grades.g9;
  }
  function gs(g) {
    var id = g || state.activeGrade;
    if (!state.grades[id]) state.grades[id] = freshGradeState();
    return state.grades[id];
  }
  function normQuery(q) { return String(q || '').trim().toLowerCase(); }
  function charMatches(c, q) {
    if (!q) return true;
    var raw = String(q).trim();
    if (c.hanja.indexOf(raw) >= 0) return true;
    if ((c.hun || '').toLowerCase().indexOf(q) >= 0) return true;
    if ((c.eum || '').toLowerCase().indexOf(q) >= 0) return true;
    if ((c.hunEum || '').toLowerCase().indexOf(q) >= 0) return true;
    var words = c.words || [];
    for (var i = 0; i < words.length; i++) {
      if ((words[i][0] || '').indexOf(raw) >= 0) return true;
      if ((words[i][1] || '').toLowerCase().indexOf(q) >= 0) return true;
    }
    return false;
  }
  function matchScore(c, q, raw) {
    if (c.hanja === raw) return 0;
    if (c.hanja.indexOf(raw) >= 0) return 1;
    var hun = (c.hun || '').toLowerCase();
    var eum = (c.eum || '').toLowerCase();
    if (hun === q || eum === q) return 2;
    if (hun.indexOf(q) >= 0 || eum.indexOf(q) >= 0 || (c.hunEum || '').toLowerCase().indexOf(q) >= 0) return 3;
    return 4; // 단어(예시 단어)에서 걸린 경우
  }
  function activeChars() {
    var gd = gradeData();
    var chars = gd.chars || [];
    if (state.activeGrade === 'gm' && chars.length) {
      var q = normQuery(state.gmQuery);
      if (q) {
        var raw = String(state.gmQuery || '').trim();
        var scored = [];
        for (var k = 0; k < chars.length; k++) {
          var c = chars[k];
          if (charMatches(c, q)) scored.push({ c: c, i: k, s: matchScore(c, q, raw) });
        }
        scored.sort(function (a, b) { return a.s - b.s || a.i - b.i; });
        chars = scored.map(function (x) { return x.c; });
      } else if (state.gmChunk > 0) {
        chars = chars.slice((state.gmChunk - 1) * CHUNK_SIZE, state.gmChunk * CHUNK_SIZE);
      }
    }
    if (state.tzOnly) chars = chars.filter(function (c) { return !!c.tz; });
    return chars;
  }
  function findChar(ch) {
    var chars = gradeData().chars || [];
    for (var i = 0; i < chars.length; i++) {
      if (chars[i].hanja === ch) return chars[i];
    }
    return null;
  }

  /* ---------------- 중등 900자 지연 로딩 ---------------- */
  var middleLoad = null;
  function ensureMiddle() {
    if (hasGrade('gm')) return Promise.resolve(DATA.grades.gm);
    if (middleLoad) return middleLoad;
    middleLoad = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'data-middle.js';
      s.async = true;
      s.onload = function () {
        if (window.HANJA_MIDDLE && window.HANJA_MIDDLE.grade && window.HANJA_MIDDLE.grade.chars) {
          DATA.grades.gm = window.HANJA_MIDDLE.grade;
          mergeFallback(window.HANJA_MIDDLE.meta && window.HANJA_MIDDLE.meta.hanziFallback);
          resolve(DATA.grades.gm);
        } else {
          middleLoad = null;
          reject(new Error('bad middle data'));
        }
      };
      s.onerror = function () {
        middleLoad = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('middle data load failed'));
      };
      document.head.appendChild(s);
    });
    return middleLoad;
  }
  function emptyGradeState() { return freshGradeState(); }

  /* ---------------- runtime ui state ---------------- */
  var currentDetail = { index: -1, list: [] };
  var detail = { writer: null, token: 0 };

  var write = {
    index: 0, pos: 0, order: [], orderKey: '', guide: true, writer: null, char: null,
    total: 0, current: 0, mistakes: 0, token: 0, completed: false
  };

  var quiz = {
    type: 'mix', items: [], idx: 0, correct: 0, streak: 0,
    bestStreak: 0, answered: false, retry: false, lastSig: ''
  };

  /* ---------------- hanzi-writer data loader ---------------- */
  var hwCache = Object.create(null);
  function hwKey(ch) { return FALLBACK[ch] || ch; }
  function loadHwData(ch) {
    var key = hwKey(ch);
    if (hwCache[key]) return Promise.resolve(hwCache[key]);
    var url = HW_DATA_BASE + encodeURIComponent(key) + '.json';
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      hwCache[key] = d;
      return d;
    });
  }
  function hwLoader(ch, onLoad, onError) {
    loadHwData(ch).then(function (d) { onLoad(d); }).catch(function (err) {
      if (typeof onError === 'function') onError(err);
    });
  }

  /* ---------------- toast & speech ---------------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2400);
  }

  function speak(text) {
    if (!('speechSynthesis' in window) || typeof window.SpeechSynthesisUtterance !== 'function') {
      toast('이 브라우저에서는 음성 듣기를 지원하지 않아요.');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      var u = new window.SpeechSynthesisUtterance(String(text).replace(/\//g, ' '));
      u.lang = 'ko-KR';
      u.rate = 0.85;
      u.pitch = 1;
      var voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
      for (var i = 0; i < voices.length; i++) {
        if (/^ko/i.test(voices[i].lang)) { u.voice = voices[i]; break; }
      }
      window.speechSynthesis.speak(u);
    } catch (e) {
      toast('음성 듣기를 재생하지 못했어요.');
    }
  }

  /* ---------------- chrome rendering ---------------- */
  function renderGradeTabs() {
    var html = GRADES.map(function (g) {
      var gd = (DATA.grades && DATA.grades[g]) || (g === 'gm' ? MIDDLE_STUB : DATA.grades.g9);
      var count = (gd.chars && gd.chars.length) || (g === 'gm' ? 900 : 0);
      var active = g === state.activeGrade;
      return '<button type="button" class="grade-tab' + (active ? ' active' : '') +
        '" role="tab" aria-selected="' + (active ? 'true' : 'false') +
        '" data-grade="' + g + '">' + escapeHtml(gd.name) +
        ' <small>' + count + '자</small></button>';
    }).join('');
    $('gradeTabs').innerHTML = html;
  }

  function renderModeTabs() {
    var html = MODES.map(function (m) {
      var active = m.id === state.activeMode;
      return '<button type="button" class="mode-tab' + (active ? ' active' : '') +
        '" role="tab" aria-selected="' + (active ? 'true' : 'false') +
        '" data-mode="' + m.id + '">' + m.label + '</button>';
    }).join('');
    $('modeTabs').innerHTML = html;
  }

  function validCount(arr, chars) {
    var set = Object.create(null);
    chars.forEach(function (c) { set[c.hanja] = true; });
    var seenObj = Object.create(null);
    var n = 0;
    (arr || []).forEach(function (x) {
      if (set[x] && !seenObj[x]) { seenObj[x] = true; n++; }
    });
    return n;
  }

  function renderHeader() {
    var gd = gradeData();
    var s = gs();
    var chars = gd.chars;
    var total = chars.length;
    var allowed = Object.create(null);
    chars.forEach(function (c) { allowed[c.hanja] = true; });

    var union = Object.create(null);
    var nc = 0;
    (s.seen || []).concat(s.mastered || []).forEach(function (x) {
      if (allowed[x] && !union[x]) { union[x] = true; nc++; }
    });
    var studied = nc;
    var mastered = validCount(s.mastered, chars);
    var dictDone = validCount(s.dictDone, chars);
    var pct = total ? Math.round((studied / total) * 100) : 0;

    $('progressStats').innerHTML =
      '<div class="stat"><span class="stat-label">학습</span><strong>' + studied + ' / ' + total + '자</strong></div>' +
      '<div class="stat"><span class="stat-label">받아쓰기 완료</span><strong>' + dictDone + ' / ' + total + '자</strong></div>' +
      '<div class="stat"><span class="stat-label">퀴즈 최고점</span><strong>' +
      (s.quizBest == null ? '– <em>/ 10</em>' : s.quizBest + ' <em>/ 10</em>') + '</strong></div>';
    $('progressBar').style.width = pct + '%';
    $('progressBarWrap').setAttribute('aria-valuenow', String(pct));
    $('progressNote').textContent =
      '외운 글자 ' + mastered + '자 · 진행 중 ' + Math.max(0, studied - mastered) +
      '자 · 남은 글자 ' + Math.max(0, total - studied) + '자';
  }

  function tzChars() {
    return (gradeData().chars || []).filter(function (c) { return !!c.tz; });
  }

  function updateTzToggle() {
    $('tzCount').textContent = String(tzChars().length);
    $('tzToggle').setAttribute('aria-pressed', state.tzOnly ? 'true' : 'false');
    $('tzToggleLabel').textContent = state.tzOnly ? '천자문 글자만 보는 중' : '천자문 글자만';
  }

  function chunkLabel(n) { return ((n - 1) * CHUNK_SIZE + 1) + '~' + (n * CHUNK_SIZE); }

  function middleScopeLabel() {
    var q = String(state.gmQuery || '').trim();
    if (q) return '검색 "' + q + '"';
    if (state.gmChunk > 0) return chunkLabel(state.gmChunk) + ' 묶음';
    return '전체 900자';
  }

  function renderMiddleFilters() {
    var box = $('midFilters');
    if (!box) return;
    var isMid = state.activeGrade === 'gm';
    box.hidden = !isMid;
    if (!isMid) return;
    var loaded = hasGrade('gm');
    var input = $('midSearch');
    if (input && input.value !== state.gmQuery) input.value = state.gmQuery;
    var clearBtn = $('midSearchClear');
    if (clearBtn) clearBtn.hidden = !state.gmQuery;

    var q = String(state.gmQuery || '').trim();
    var html = '<button type="button" class="chunk-btn' + (state.gmChunk === 0 && !q ? ' active' : '') +
      '" data-chunk="0" aria-pressed="' + (state.gmChunk === 0 && !q ? 'true' : 'false') + '">전체 900</button>';
    for (var n = 1; n <= CHUNK_COUNT; n++) {
      var on = state.gmChunk === n && !q;
      html += '<button type="button" class="chunk-btn' + (on ? ' active' : '') +
        '" data-chunk="' + n + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + chunkLabel(n) + '</button>';
    }
    $('chunkStrip').innerHTML = html;
    $('chunkStrip').classList.toggle('searching', !!q);

    var status = $('midStatus');
    if (!loaded) {
      status.textContent = '중등 900자 데이터를 불러오는 중…';
      return;
    }
    var list = activeChars();
    var tzNote = state.tzOnly ? ' (천자문 글자만 ' + list.length + '자)' : '';
    if (q) {
      status.textContent = '검색 "' + q + '" · 결과 ' + list.length + '자' + tzNote + ' · 전체 900자에서 찾았어요';
    } else if (state.gmChunk > 0) {
      status.textContent = chunkLabel(state.gmChunk) + ' 묶음 · ' + list.length + '자' + tzNote;
    } else {
      status.textContent = '전체 900자 · ' + list.length + '자' + tzNote;
    }
  }

  function renderGradeSubtitle() {
    var gd = gradeData();
    var list = activeChars();
    var tail;
    if (state.activeGrade === 'gm') {
      if (!hasGrade('gm')) tail = '불러오는 중…';
      else tail = middleScopeLabel() + ' · ' + list.length + '자' + (state.tzOnly ? ' (천자문 글자만)' : '');
    } else {
      tail = state.tzOnly ? '천자문 글자 ' + list.length + '자만 보는 중' : '전체 ' + ((gd.chars && gd.chars.length) || 0) + '자';
    }
    $('gradeSubtitle').textContent = gd.subtitle + ' · ' + tail;
  }

  function showCurrentView() {
    var mode = state.activeMode;
    $('viewLearn').hidden = mode !== 'learn';
    $('viewWrite').hidden = mode !== 'write';
    $('viewQuiz').hidden = mode !== 'quiz';
  }

  function renderChrome() {
    renderGradeTabs();
    renderModeTabs();
    renderHeader();
    updateTzToggle();
    renderMiddleFilters();
    renderGradeSubtitle();
    showCurrentView();
  }

  /* ---------------- learn view ---------------- */
  function statusOf(hanja, s) {
    if (s.mastered.indexOf(hanja) >= 0) return 'done';
    if (s.seen.indexOf(hanja) >= 0) return 'ing';
    return 'un';
  }
  function statusInfo(st) {
    if (st === 'done') return { label: '완료' };
    if (st === 'ing') return { label: '진행' };
    return { label: '학습 전' };
  }

  function renderLearnGrid() {
    var list = activeChars();
    var s = gs();
    var labels = { un: '학습 전', ing: '진행', done: '완료' };
    $('charGrid').innerHTML = list.map(function (c, i) {
      var st = statusOf(c.hanja, s);
      return '<button type="button" class="char-card st-' + st + '" data-idx="' + i +
        '" aria-label="' + escapeHtml(c.hanja + ' ' + c.hunEum + ', ' + labels[st]) + '">' +
        (c.tz ? '<span class="card-tz" aria-hidden="true">千</span>' : '') +
        '<span class="card-glyph">' + c.hanja + '</span>' +
        '<span class="card-name">' + escapeHtml(c.hunEum) + '</span>' +
        '<span class="card-status"><i class="dot ' + st + '"></i>' + labels[st] + '</span>' +
        '</button>';
    }).join('');
    var empty = $('learnEmpty');
    empty.hidden = list.length > 0;
    if (list.length) empty.textContent = '';
    else if (state.activeGrade === 'gm' && !hasGrade('gm')) empty.textContent = '중등 900자 데이터를 불러오는 중…';
    else if (state.activeGrade === 'gm' && String(state.gmQuery || '').trim()) empty.textContent = '검색 결과가 없어요. 다른 훈·음·한자로 찾아보세요.';
    else empty.textContent = '조건에 맞는 글자가 없어요.';
  }

  /* ---------------- detail dialog ---------------- */
  function currentDetailChar() {
    if (!currentDetail.list.length) return null;
    if (currentDetail.index < 0 || currentDetail.index >= currentDetail.list.length) return null;
    return currentDetail.list[currentDetail.index];
  }

  function fillDetail(c, i, total) {
    var st = statusOf(c.hanja, gs());
    $('detailName').textContent = c.hunEum;
    var meta = '<span class="meta-chip rad">부수 <b>' + c.radical + '</b></span>' +
      '<span class="meta-chip">총획 <b>' + c.strokes + '획</b></span>';
    if (c.also) meta += '<span class="meta-chip">또 <b>' + escapeHtml(c.also) + '</b></span>';
    $('detailMeta').innerHTML = meta;

    $('detailWords').innerHTML = (c.words || []).map(function (w) {
      return '<li><span class="w-hanja">' + escapeHtml(w[0]) + '</span><span class="w-hangul">' + escapeHtml(w[1]) + '</span></li>';
    }).join('');

    var badge = $('detailTz');
    var verse = $('detailTzVerse');
    if (c.tz) {
      badge.hidden = false;
      badge.textContent = '千字文 글자';
      verse.hidden = false;
      verse.innerHTML = '<span class="tz-verse-label">千字文 ' + c.tz.no + '번째 구절</span>' +
        '<span class="tz-verse-text">' + escapeHtml(c.tz.verse) + '</span>';
    } else {
      badge.hidden = true;
      verse.hidden = true;
      verse.innerHTML = '';
    }

    var chip = $('detailStatus');
    chip.className = 'status-chip' + (st === 'un' ? '' : ' ' + st);
    chip.textContent = statusInfo(st).label;

    var btn = $('detailMaster');
    var done = st === 'done';
    btn.classList.toggle('active', done);
    btn.setAttribute('aria-pressed', done ? 'true' : 'false');
    btn.textContent = done ? '✓ 외웠어요!' : '외웠어요!';

    $('detailIndex').textContent = (i + 1) + ' / ' + total + ' · ' + gradeData().name +
      (state.tzOnly ? ' · 천자문 글자만' : '');
  }

  function detailSize(box) {
    var w = (box && box.clientWidth) ? box.clientWidth : 230;
    return Math.max(150, Math.min(260, Math.floor(w)));
  }

  function buildDetailWriter(c) {
    var token = ++detail.token;
    var target = $('detailWriter');
    var fallback = $('detailFallbackGlyph');
    var errEl = $('detailWriterError');
    var demoBtn = $('detailDemoBtn');
    target.innerHTML = '';
    detail.writer = null;
    fallback.hidden = false;
    fallback.textContent = c.hanja;
    errEl.hidden = true;
    errEl.textContent = '';
    demoBtn.disabled = false;

    if (!window.HanziWriter) {
      demoBtn.disabled = true;
      errEl.hidden = false;
      errEl.textContent = '획순 애니메이션을 불러오지 못했어요. (인터넷 연결을 확인해 주세요)';
      return;
    }

    window.requestAnimationFrame(function () {
      if (token !== detail.token) return;
      var box = target.parentElement;
      var s = detailSize(box);
      try {
        detail.writer = window.HanziWriter.create(target, c.hanja, {
          width: s,
          height: s,
          padding: Math.round(s * 0.05),
          showCharacter: true,
          showOutline: false,
          strokeColor: '#1e293b',
          drawingColor: '#1e293b',
          highlightColor: '#b45309',
          charDataLoader: hwLoader,
          strokeAnimationSpeed: 1.1,
          delayBetweenStrokes: 420,
          onLoadCharDataSuccess: function () {
            if (token === detail.token) fallback.hidden = true;
          },
          onLoadCharDataError: function () {
            if (token !== detail.token) return;
            fallback.hidden = false;
            demoBtn.disabled = true;
            errEl.hidden = false;
            errEl.textContent = '획순 데이터를 불러오지 못했어요. 글자 모양과 설명은 그대로 볼 수 있어요.';
          }
        });
      } catch (e) {
        demoBtn.disabled = true;
        errEl.hidden = false;
        errEl.textContent = '획순 애니메이션을 시작하지 못했어요.';
      }
    });
  }

  function openDetail(index) {
    var list = activeChars();
    if (!list.length) return;
    var n = list.length;
    var i = ((index % n) + n) % n;
    currentDetail = { index: i, list: list };
    var c = list[i];
    var s = gs();
    if (s.mastered.indexOf(c.hanja) < 0 && s.seen.indexOf(c.hanja) < 0) {
      s.seen.push(c.hanja);
      saveState();
      renderLearnGrid();
      renderHeader();
    }
    fillDetail(c, i, n);
    var dlg = $('studyDialog');
    if (!dlg.open) {
      if (typeof dlg.showModal === 'function') dlg.showModal();
      else dlg.setAttribute('open', '');
      document.body.classList.add('modal-open');
    }
    buildDetailWriter(c);
  }

  function toggleMasterCurrent() {
    var c = currentDetailChar();
    if (!c) return;
    var s = gs();
    var at = s.mastered.indexOf(c.hanja);
    if (at >= 0) {
      s.mastered.splice(at, 1);
      toast('완료 표시를 풀었어요.');
    } else {
      s.mastered.push(c.hanja);
      if (s.seen.indexOf(c.hanja) < 0) s.seen.push(c.hanja);
      toast('외웠어요! 완료로 표시했어요.');
    }
    saveState();
    fillDetail(c, currentDetail.index, currentDetail.list.length);
    renderLearnGrid();
    renderHeader();
  }

  /* ---------------- write view ---------------- */
  function writeSize() {
    var grid = $('practiceGrid');
    var w = (grid && grid.clientWidth) ? grid.clientWidth : 300;
    return Math.max(200, Math.min(360, Math.floor(w)));
  }

  function setWriteMessage(text, cls) {
    var el = $('writeMessage');
    el.textContent = text;
    el.className = 'write-message' + (cls ? ' ' + cls : '');
  }

  function clearGridFx() {
    var grid = $('practiceGrid');
    grid.classList.remove('shake');
    $('feedbackFlash').classList.remove('flash');
    $('feedbackPulse').classList.remove('pulse');
  }

  function flashWrongFx() {
    var grid = $('practiceGrid');
    var fl = $('feedbackFlash');
    grid.classList.remove('shake');
    fl.classList.remove('flash');
    void grid.offsetWidth;
    grid.classList.add('shake');
    fl.classList.add('flash');
    setTimeout(function () { grid.classList.remove('shake'); }, 400);
    setTimeout(function () { fl.classList.remove('flash'); }, 520);
  }

  function pulseOkFx() {
    var pulse = $('feedbackPulse');
    pulse.classList.remove('pulse');
    void pulse.offsetWidth;
    pulse.classList.add('pulse');
    setTimeout(function () { pulse.classList.remove('pulse'); }, 560);
  }

  function syncWriteGuideUI() {
    var seg = $('writeModeSeg');
    var btns = seg.querySelectorAll('button[data-guide]');
    for (var i = 0; i < btns.length; i++) {
      var on = (btns[i].getAttribute('data-guide') === '1') === write.guide;
      btns[i].classList.toggle('active', on);
    }
    var btn = $('btnGuide');
    btn.setAttribute('aria-pressed', write.guide ? 'true' : 'false');
    btn.textContent = write.guide ? '가이드 ON' : '가이드 OFF';
  }

  function hideWriteResult() {
    $('writeResult').hidden = true;
  }

  function renderWriteStrip() {
    var list = activeChars();
    var s = gs();
    var order = (write.order && write.order.length === list.length)
      ? write.order
      : list.map(function (_, k) { return k; });
    var html = order.map(function (i) {
      var c = list[i];
      var done = s.dictDone.indexOf(c.hanja) >= 0;
      var cls = 'strip-chip' + (i === write.index ? ' active' : '') +
        (done ? ' done' : '') + (c.tz ? ' tz' : '');
      return '<button type="button" class="' + cls + '" data-idx="' + i +
        '" title="' + escapeHtml(c.hunEum) +
        '" aria-label="' + escapeHtml(c.hanja + ' ' + c.hunEum + (done ? ', 완료' : '')) + '">' +
        c.hanja + (done ? '<span class="chip-badge" aria-hidden="true">✓</span>' : '') +
        '</button>';
    }).join('');
    var strip = $('writeStrip');
    strip.innerHTML = html;
    var activeChip = strip.querySelector('.strip-chip.active');
    if (activeChip) {
      var targetLeft = activeChip.offsetLeft - (strip.clientWidth - activeChip.offsetWidth) / 2;
      strip.scrollLeft = Math.max(0, targetLeft);
    }
  }

  /* 글자 출제 순서: 들어올 때·범위를 바꿀 때마다 Fisher–Yates 로 새로 섞고, 이전 순서와 첫 글자가 겹치지 않게 한다. */
  function writePoolKey(list) {
    return state.activeGrade + '|' + (state.tzOnly ? '1' : '0') + '|' + state.gmChunk + '|' +
      normQuery(state.gmQuery) + '|' + list.length + '|' +
      (list[0] ? list[0].hanja : '') + '|' + (list[list.length - 1] ? list[list.length - 1].hanja : '');
  }
  function sameIntOrder(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  function nextWriteOrder(list, key) {
    var idxs = list.map(function (_, i) { return i; });
    var n = idxs.length;
    if (n <= 1) return idxs;
    var prev = write.order, prevKey = write.orderKey;
    var out = shuffle(idxs);
    if (prevKey === key && prev && prev.length === n) {
      var tries = 0;
      while (tries < 30 && (sameIntOrder(out, prev) || out[0] === prev[0])) {
        out = shuffle(idxs);
        tries++;
      }
    }
    return out;
  }
  function loadWritePosition(pos) {
    var list = activeChars();
    if (!list.length) return;
    var key = writePoolKey(list);
    if (write.orderKey !== key || !write.order || write.order.length !== list.length) {
      write.order = nextWriteOrder(list, key);
      write.orderKey = key;
    }
    var n = write.order.length;
    var p = ((pos % n) + n) % n;
    write.pos = p;
    loadWriteChar(write.order[p], p);
  }

  function showWriteEmpty() {
    write.order = [];
    write.orderKey = writePoolKey([]);
    write.char = null;
    write.token++;
    if (write.writer) { try { write.writer.cancelQuiz(); } catch (e) { /* ignore */ } write.writer = null; }
    $('writeCanvas').innerHTML = '';
    $('writePos').textContent = '0 / 0';
    $('writeQuestion').innerHTML = '';
    $('writeInstruction').textContent = '';
    $('writeStrokeProgress').textContent = '0 / 0획';
    $('writeMistakes').textContent = '0회';
    $('writeStrip').innerHTML = '';
    hideWriteResult();
    clearGridFx();
    setWriteMessage('조건에 맞는 글자가 없어요.', 'bad');
  }

  function enterWrite() {
    var list = activeChars();
    if (!list.length) { showWriteEmpty(); return; }
    var key = writePoolKey(list);
    write.order = nextWriteOrder(list, key);
    write.orderKey = key;
    syncWriteGuideUI();
    loadWritePosition(0);
  }

  function shuffleWriteNow() {
    var list = activeChars();
    if (!list.length) return;
    var key = writePoolKey(list);
    write.order = nextWriteOrder(list, key);
    write.orderKey = key;
    syncWriteGuideUI();
    loadWritePosition(0);
    toast('글자 순서를 새로 섞었어요.');
  }

  function loadWriteChar(index, pos) {
    var list = activeChars();
    if (!list.length) return;
    var n = list.length;
    var i = ((index % n) + n) % n;
    if (!write.order || write.order.length !== n) {
      write.order = nextWriteOrder(list, writePoolKey(list));
      write.orderKey = writePoolKey(list);
    }
    if (typeof pos !== 'number') {
      pos = write.order.indexOf(i);
      if (pos < 0) {
        write.order = nextWriteOrder(list, writePoolKey(list));
        write.orderKey = writePoolKey(list);
        pos = write.order.indexOf(i);
      }
    }
    write.pos = pos < 0 ? 0 : pos;
    write.index = i;
    var c = list[i];
    var token = ++write.token;

    if (write.writer) {
      try { write.writer.cancelQuiz(); } catch (e) { /* ignore */ }
      write.writer = null;
    }
    write.char = c;
    write.mistakes = 0;
    write.current = 0;
    write.completed = false;
    write.total = c.strokes; // provisional until writer data arrives

    $('writePos').textContent = (write.pos + 1) + ' / ' + n + ' · ' + gradeData().name +
      (state.activeGrade === 'gm' ? ' · ' + middleScopeLabel() : '');
    renderWritePrompt(c);
    $('writeStrokeProgress').textContent = '0 / ' + write.total + '획';
    $('writeMistakes').textContent = '0회';
    setWriteMessage('첫 획을 써 보세요!', '');
    hideWriteResult();
    clearGridFx();
    renderWriteStrip();

    var target = $('writeCanvas');
    target.innerHTML = '';

    if (!window.HanziWriter) {
      setWriteMessage('획순 기능을 불러오지 못했어요. 인터넷 연결을 확인한 뒤 새로고침해 주세요.', 'bad');
      return;
    }

    loadHwData(c.hanja).then(function (data) {
      if (token !== write.token) return;
      write.total = (data && data.strokes) ? data.strokes.length : c.strokes;
      $('writeStrokeProgress').textContent = '0 / ' + write.total + '획';
      var s = writeSize();
      target.innerHTML = '';
      try {
        write.writer = window.HanziWriter.create(target, c.hanja, {
          width: s,
          height: s,
          padding: Math.round(s * 0.06),
          showCharacter: false,
          showOutline: write.guide,
          strokeColor: '#1e293b',
          outlineColor: '#c9c2b4',
          drawingColor: '#1e293b',
          highlightColor: '#b45309',
          drawingWidth: 5,
          leniency: 1.0,
          charDataLoader: hwLoader,
          onLoadCharDataError: function () {
            if (token !== write.token) return;
            setWriteMessage('이 글자의 획순 데이터를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', 'bad');
          }
        });
        startWriteQuiz(token);
      } catch (e) {
        if (token === write.token) setWriteMessage('획순 연습을 시작하지 못했어요. 새로고침해 주세요.', 'bad');
      }
    }).catch(function () {
      if (token !== write.token) return;
      setWriteMessage('획순 데이터를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', 'bad');
    });
  }

  function renderWritePrompt(c) {
    if (write.guide) {
      $('writeQuestion').innerHTML = '<span class="write-char-hint">' + c.hanja + '</span>' +
        '<span class="write-name">' + escapeHtml(c.hunEum) + '</span>';
      $('writeInstruction').textContent = '옅은 글씨를 따라 획순대로 써 보세요. 틀린 획은 빨갛게 알려 드려요.';
    } else {
      $('writeQuestion').innerHTML = '<span class="write-name big">' + escapeHtml(c.hunEum) + '</span>' +
        '<span class="write-secret">한자는 무엇일까요? 직접 써 보세요</span>';
      $('writeInstruction').textContent = '훈·음을 보고 획순대로 직접 써 보세요. 틀린 획은 빨갛게 알려 드려요.';
    }
  }

  function applyGuideChange() {
    syncWriteGuideUI();
    if (write.char) renderWritePrompt(write.char);
    if (write.writer) {
      try {
        if (write.guide) write.writer.showOutline({ duration: 150 });
        else write.writer.hideOutline({ duration: 150 });
      } catch (e) { /* ignore */ }
    }
  }

  function startWriteQuiz(token) {
    if (token !== write.token || !write.writer) return;
    write.mistakes = 0;
    write.current = 0;
    write.completed = false;
    hideWriteResult();
    clearGridFx();
    $('writeMistakes').textContent = '0회';
    $('writeStrokeProgress').textContent = '0 / ' + write.total + '획';

    write.writer.quiz({
      showOutline: write.guide,
      showHintAfterMisses: 2,
      leniency: 1.0,
      highlightColor: '#b45309',
      markStrokeCorrectAfterMisses: false,
      onMistake: function (sd) {
        if (token !== write.token) return;
        handleWriteMistake(sd);
      },
      onCorrectStroke: function (sd) {
        if (token !== write.token) return;
        handleWriteCorrect(sd);
      },
      onComplete: function (sd) {
        if (token !== write.token) return;
        handleWriteComplete(sd);
      }
    });
  }

  function handleWriteMistake(sd) {
    write.mistakes = sd && typeof sd.totalMistakes === 'number' ? sd.totalMistakes : (write.mistakes + 1);
    $('writeMistakes').textContent = write.mistakes + '회';
    var hintSoon = sd && sd.mistakesOnStroke >= 2;
    setWriteMessage(
      hintSoon
        ? '순서나 방향을 확인해 보세요! 올바른 획을 반짝여 보여 드려요.'
        : '순서나 방향을 확인해 보세요! 다시 한번 써 보세요.',
      'bad'
    );
    flashWrongFx();
  }

  function handleWriteCorrect(sd) {
    var num = sd && typeof sd.strokeNum === 'number' ? sd.strokeNum + 1 : (write.current + 1);
    write.current = Math.min(write.total, num);
    $('writeStrokeProgress').textContent = write.current + ' / ' + write.total + '획';
    setWriteMessage(
      write.current >= write.total ? '마지막 획까지 좋아요!' : '좋아요! 다음 획을 써 보세요.',
      'good'
    );
    pulseOkFx();
  }

  function handleWriteComplete(sd) {
    write.completed = true;
    write.current = write.total;
    $('writeStrokeProgress').textContent = write.total + ' / ' + write.total + '획';
    var s = gs();
    if (write.char && s.dictDone.indexOf(write.char.hanja) < 0) {
      s.dictDone.push(write.char.hanja);
      saveState();
    }
    var n = (sd && typeof sd.totalMistakes === 'number') ? sd.totalMistakes : write.mistakes;
    setWriteMessage(n === 0 ? '완벽해요! 오답 없이 모두 썼어요.' : '완성! 오답을 떠올리며 한 번 더 써 보세요.', n === 0 ? 'good' : '');
    $('writeResultText').textContent = write.char.hanja + ' · ' + write.char.hunEum + ' — 완성! 오답 ' + n + '회';
    $('writeResult').hidden = false;
    try { $('writeResult').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
    renderHeader();
    renderWriteStrip();
  }

  function onWriteDemo() {
    if (!write.writer) return;
    var token = write.token;
    try {
      write.writer.cancelQuiz();
      hideWriteResult();
      clearGridFx();
      setWriteMessage('획순을 천천히 보여 드려요…', '');
      $('writeStrokeProgress').textContent = '0 / ' + write.total + '획';
      $('writeMistakes').textContent = '0회';
      write.writer.animateCharacter({
        onComplete: function () {
          if (token !== write.token) return;
          startWriteQuiz(token);
          setWriteMessage('이제 직접 써 보세요!', '');
        }
      });
    } catch (e) {
      startWriteQuiz(token);
    }
  }

  function onWriteHint() {
    if (!write.writer || write.completed) return;
    var strokeNum = Math.min(write.current, Math.max(0, write.total - 1));
    try {
      write.writer.highlightStroke(strokeNum);
      setWriteMessage('다음 획 모양을 반짝여 보여 드려요.', '');
    } catch (e) { /* ignore */ }
  }

  /* ---------------- quiz view ---------------- */
  function syncQuizTypeUI() {
    var btns = $('quizTypeSeg').querySelectorAll('button[data-type]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-type') === quiz.type);
    }
  }

  function wrongCharsOfGrade() {
    var chars = gradeData().chars;
    var allowed = Object.create(null);
    chars.forEach(function (c) { allowed[c.hanja] = true; });
    return (gs().wrong || []).filter(function (ch) { return allowed[ch]; });
  }

  function renderQuizStart() {
    var s = gs();
    $('quizStart').hidden = false;
    $('quizPlay').hidden = true;
    $('quizResult').hidden = true;

    var wrong = wrongCharsOfGrade();
    var retryBtn = $('btnQuizRetry');
    if (wrong.length) {
      retryBtn.hidden = false;
      retryBtn.textContent = '틀린 문제 다시 풀기 (' + wrong.length + '자)';
    } else {
      retryBtn.hidden = true;
    }

    var wn = $('wrongNote');
    if (wrong.length) {
      var entries = wrong.map(findChar).filter(Boolean);
      wn.hidden = false;
      wn.innerHTML = '<p class="wrong-note-title">오답 노트 · ' + entries.length + '자</p>' +
        '<div class="wrong-chips">' +
        entries.slice(0, 24).map(function (c) {
          return '<span class="wrong-chip"><b>' + c.hanja + '</b>' + escapeHtml(c.hunEum) + '</span>';
        }).join('') +
        (entries.length > 24 ? '<span class="wrong-chip">+' + (entries.length - 24) + '</span>' : '') +
        '</div>';
    } else {
      wn.hidden = true;
      wn.innerHTML = '';
    }

    var best = s.quizBest;
    var scopeNote = '';
    if (state.activeGrade === 'gm') scopeNote = ' · ' + middleScopeLabel() + ' ' + activeChars().length + '자에서 출제';
    else if (state.tzOnly) scopeNote = ' · 천자문 글자 ' + activeChars().length + '자에서 출제';
    $('quizBest').textContent = (best == null ? '아직 퀴즈를 풀지 않았어요.' : '이번 급수 최고점: ' + best + ' / 10') + scopeNote;
  }

  function makeQuestion(entry, pool) {
    var qType = quiz.type === 'mix' ? (Math.random() < 0.5 ? 'h2n' : 'n2h') : quiz.type;
    var others = pool.filter(function (c) { return c.hanja !== entry.hanja; });
    var diff = shuffle(others.filter(function (c) { return c.eum !== entry.eum; }));
    var same = shuffle(others.filter(function (c) { return c.eum === entry.eum; }));
    var picked = [];
    var i;
    for (i = 0; i < diff.length && picked.length < 3; i++) {
      if (qType === 'h2n' && diff[i].hunEum === entry.hunEum) continue;
      picked.push(diff[i]);
    }
    for (i = 0; i < same.length && picked.length < 3; i++) {
      if (qType === 'h2n' && same[i].hunEum === entry.hunEum) continue;
      if (picked.some(function (x) { return x.hanja === same[i].hanja; })) continue;
      picked.push(same[i]);
    }
    for (i = 0; i < others.length && picked.length < 3; i++) {
      if (!picked.some(function (x) { return x.hanja === others[i].hanja; })) picked.push(others[i]);
    }
    var opts = shuffle([entry].concat(picked));
    return { entry: entry, qType: qType, options: opts, answer: opts.indexOf(entry), userCorrect: null };
  }

  function quizSignature(items) {
    return items.map(function (q) {
      return q.entry.hanja + ':' + q.options.map(function (o) { return o.hanja; }).join(',');
    }).join('|');
  }

  function startQuizRound(opts) {
    opts = opts || {};
    var gd = gradeData();
    var retry = !!opts.retry;
    var pool;
    if (retry) {
      var chars = (opts.only && opts.only.length) ? opts.only : wrongCharsOfGrade();
      pool = chars.map(findChar).filter(Boolean);
    } else {
      pool = activeChars().slice();
    }
    if (!pool.length) {
      toast('출제할 글자가 없어요.');
      resetQuizToStart();
      return;
    }
    var n = Math.min(10, pool.length);
    var base = activeChars();
    var distractorPool = (!retry && base.length >= 4) ? base : (gd.chars || []);
    if (!distractorPool || distractorPool.length < 4) distractorPool = gd.chars || pool;
    // 문제 순서·보기 순서를 Fisher–Yates 로 새로 섞고, 이전 라운드와 완전히 같은 순서는 피한다.
    var items, sig, tries = 0;
    do {
      var picked = shuffle(pool).slice(0, n);
      items = picked.map(function (entry) { return makeQuestion(entry, distractorPool); });
      sig = quizSignature(items);
      tries++;
    } while (!retry && sig === quiz.lastSig && tries < 30);
    if (!retry) quiz.lastSig = sig;
    quiz.items = items;
    quiz.idx = 0;
    quiz.correct = 0;
    quiz.streak = 0;
    quiz.bestStreak = 0;
    quiz.answered = false;
    quiz.retry = retry;

    $('quizStart').hidden = true;
    $('quizResult').hidden = true;
    $('quizPlay').hidden = false;
    renderQuestion();
    try { $('quizPlay').scrollIntoView({ block: 'start', behavior: 'auto' }); } catch (e) { /* ignore */ }
  }

  function renderQuestion() {
    var q = quiz.items[quiz.idx];
    if (!q) return;
    quiz.answered = false;
    $('quizCounter').textContent = '문제 ' + (quiz.idx + 1) + ' / ' + quiz.items.length;
    $('quizScoreLive').textContent = '맞힌 문제 ' + quiz.correct + ' · 연속 ' + quiz.streak;
    $('quizAsk').textContent = q.qType === 'h2n' ? '이 한자의 훈·음은 무엇일까요?' : '이 훈·음에 맞는 한자는 무엇일까요?';
    $('quizPrompt').innerHTML = q.qType === 'h2n'
      ? '<span class="quiz-hanja">' + q.entry.hanja + '</span>'
      : '<span class="quiz-hunEum">' + escapeHtml(q.entry.hunEum) + '</span>';

    $('quizOptions').innerHTML = q.options.map(function (c, i) {
      var inner = q.qType === 'h2n'
        ? escapeHtml(c.hunEum)
        : '<span class="opt-hanja">' + c.hanja + '</span>';
      return '<button type="button" class="opt-btn" data-opt="' + i + '">' + inner + '</button>';
    }).join('');

    var fb = $('quizFeedback');
    fb.hidden = true;
    fb.className = 'quiz-feedback';
    fb.innerHTML = '';
    $('quizNextRow').hidden = true;
    $('btnQuizNext').textContent = (quiz.idx + 1 >= quiz.items.length) ? '결과 보기 →' : '다음 문제 →';
  }

  function answerQuestion(optIndex) {
    if (quiz.answered) return;
    var q = quiz.items[quiz.idx];
    if (!q) return;
    if (optIndex < 0 || optIndex >= q.options.length) return;
    quiz.answered = true;

    var correct = optIndex === q.answer;
    q.userCorrect = correct;
    var btns = $('quizOptions').querySelectorAll('.opt-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = true;
      if (i === q.answer) btns[i].classList.add('correct');
      else if (i === optIndex) btns[i].classList.add('wrong');
      else btns[i].classList.add('dim');
    }

    var entry = q.entry;
    var s = gs();
    if (correct) {
      quiz.correct++;
      quiz.streak++;
      if (quiz.streak > quiz.bestStreak) quiz.bestStreak = quiz.streak;
      if (s.wrong.indexOf(entry.hanja) >= 0) {
        s.wrong = s.wrong.filter(function (x) { return x !== entry.hanja; });
        saveState();
      }
    } else {
      quiz.streak = 0;
      if (s.wrong.indexOf(entry.hanja) < 0) {
        s.wrong.push(entry.hanja);
        saveState();
      }
    }
    $('quizScoreLive').textContent = '맞힌 문제 ' + quiz.correct + ' · 연속 ' + quiz.streak;

    var fb = $('quizFeedback');
    fb.hidden = false;
    fb.className = 'quiz-feedback ' + (correct ? 'ok' : 'bad');
    var wordsText = (entry.words || []).map(function (w) { return w[0] + ' ' + w[1]; }).join(' · ');
    var html;
    if (correct) {
      html = '<strong>정답이에요! 👍</strong>' +
        '<div class="fb-line"><b>' + entry.hanja + ' · ' + escapeHtml(entry.hunEum) + '</b> — 부수 ' +
        entry.radical + ' · 총획 ' + entry.strokes + '획' +
        (entry.also ? ' · 또 ' + escapeHtml(entry.also) : '') + '</div>';
    } else {
      html = '<strong>아쉬워요! 정답은 <span class="fb-answer">' + entry.hanja + ' · ' +
        escapeHtml(entry.hunEum) + '</span></strong>' +
        '<div class="fb-line">부수 ' + entry.radical + ' · 총획 ' + entry.strokes + '획' +
        (entry.also ? ' · 또 ' + escapeHtml(entry.also) : '') + '</div>';
    }
    html += '<div class="fb-line">대표 단어: ' + escapeHtml(wordsText) + '</div>';
    if (entry.tz) {
      html += '<div class="fb-verse">千字文 ' + entry.tz.no + '구 · ' + escapeHtml(entry.tz.verse) + '</div>';
    }
    if (!correct) html += '<div class="fb-line">이 글자는 오답 노트에 담아 둘게요.</div>';
    fb.innerHTML = html;
    $('quizNextRow').hidden = false;
    try { $('quizNextRow').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { /* ignore */ }
  }

  function nextQuestion() {
    if (!quiz.answered) return;
    if (quiz.idx + 1 >= quiz.items.length) finishQuiz();
    else {
      quiz.idx++;
      renderQuestion();
    }
  }

  function finishQuiz() {
    var total = quiz.items.length;
    var score = quiz.correct;
    var s = gs();
    var newBest = false;
    if (!quiz.retry) {
      if (s.quizBest == null || score > s.quizBest) {
        s.quizBest = score;
        saveState();
        newBest = true;
      }
    }

    $('quizStart').hidden = true;
    $('quizPlay').hidden = true;
    $('quizResult').hidden = false;

    $('resultScore').innerHTML = score + ' <em>/ ' + total + '</em>';
    var ratio = total ? (score / total) : 0;
    var msg = ratio === 1
      ? '완벽해요! 모두 맞혔어요. 🎉'
      : ratio >= 0.7
        ? '잘했어요! 틀린 문제만 다시 확인해 보세요.'
        : '조금 더 연습해 볼까요? 틀린 문제를 다시 풀어 보세요.';
    if (newBest) msg += ' <span class="result-new">새 최고 기록!</span>';
    if (quiz.retry) msg += ' <span class="result-new">오답 노트 다시 풀기</span>';
    $('resultMsg').innerHTML = msg;

    var wrongEntries = quiz.items.filter(function (it) { return it.userCorrect === false; })
      .map(function (it) { return it.entry; });
    var rw = $('resultWrong');
    if (wrongEntries.length) {
      rw.hidden = false;
      rw.innerHTML = '<h3>틀린 문제 ' + wrongEntries.length + '개</h3><ul>' +
        wrongEntries.map(function (c) {
          return '<li><b>' + c.hanja + '</b>' + escapeHtml(c.hunEum) + '</li>';
        }).join('') + '</ul>';
    } else {
      rw.hidden = true;
      rw.innerHTML = '';
    }
    var retryWrongBtn = $('btnResultRetryWrong');
    retryWrongBtn.hidden = wrongEntries.length === 0;
    retryWrongBtn.dataset.chars = wrongEntries.map(function (c) { return c.hanja; }).join(',');
    renderHeader();
  }

  function resetQuizToStart() {
    quiz.items = [];
    quiz.idx = 0;
    quiz.correct = 0;
    quiz.streak = 0;
    quiz.retry = false;
    quiz.answered = false;
    renderQuizStart();
  }

  /* ③ 객관식 문제 탭에 들어올 때마다(페이지 진입·급수/묶음 변경·모드 전환) 새 라운드를 무작위로 시작한다. */
  function enterQuiz() {
    syncQuizTypeUI();
    if (!activeChars().length) { resetQuizToStart(); return; }
    startQuizRound({ retry: false });
  }

  /* ---------------- transitions ---------------- */
  function resetWriteOrderState() {
    write.char = null;
    write.index = 0;
    write.pos = 0;
    write.order = [];
    write.orderKey = '';
  }

  function onGradeChange(g) {
    if (g === state.activeGrade || GRADES.indexOf(g) < 0) return;
    if (g === 'gm' && !hasGrade('gm')) {
      var prev = state.activeGrade;
      state.activeGrade = 'gm';
      saveState();
      resetWriteOrderState();
      write.token++;
      if ($('studyDialog').open) $('studyDialog').close();
      renderChrome();
      renderLearnGrid();
      ensureMiddle().then(function () {
        if (state.activeGrade !== 'gm') return;
        resetWriteOrderState();
        renderChrome();
        if (state.activeMode === 'write') enterWrite();
        else if (state.activeMode === 'quiz') enterQuiz();
        else renderLearnGrid();
      }).catch(function () {
        state.activeGrade = prev;
        saveState();
        renderChrome();
        if (state.activeMode === 'write') enterWrite();
        else if (state.activeMode === 'quiz') enterQuiz();
        else renderLearnGrid();
        toast('중등 한자 데이터를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 눌러 주세요.');
      });
      return;
    }
    state.activeGrade = g;
    saveState();
    resetWriteOrderState();
    write.token++;
    if ($('studyDialog').open) $('studyDialog').close();
    renderChrome();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
  }

  function onModeChange(m) {
    var ok = MODES.some(function (x) { return x.id === m; });
    if (!ok) return;
    state.activeMode = m;
    if (m !== 'write') write.token++;
    saveState();
    renderModeTabs();
    showCurrentView();
    if (m === 'write') enterWrite();
    else if (m === 'quiz') enterQuiz();
    else renderLearnGrid();
  }

  function onTzToggle() {
    state.tzOnly = !state.tzOnly;
    saveState();
    updateTzToggle();
    renderMiddleFilters();
    renderGradeSubtitle();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
    toast(state.tzOnly ? '천자문에 나오는 글자만 보여 드려요.' : '전체 글자를 보여 드려요.');
  }

  /* 중등 묶음/검색이 바뀌면 현재 보고 있는 화면을 새로 그린다(받아쓰기는 새 순서, 퀴즈는 새 라운드). */
  function applyMiddleFilterChange() {
    saveState();
    resetWriteOrderState();
    write.token++;
    if ($('studyDialog').open) $('studyDialog').close();
    renderChrome();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
  }

  var searchTimer = null;
  function onMiddleSearchInput() {
    var val = $('midSearch').value || '';
    state.gmQuery = val.slice(0, 40);
    $('midSearchClear').hidden = !state.gmQuery;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () { applyMiddleFilterChange(); }, 140);
  }

  function onMiddleChunkClick(n) {
    clearTimeout(searchTimer);
    state.gmChunk = n;
    state.gmQuery = '';
    var input = $('midSearch');
    if (input) input.value = '';
    applyMiddleFilterChange();
  }

  function onReset() {
    var ok = window.confirm('모든 급수(9급·8급·7급·중등)의 학습·받아쓰기·퀴즈 기록을 이 브라우저에서 지울까요?\n지운 기록은 되돌릴 수 없어요.');
    if (!ok) return;
    var keep = {
      activeGrade: state.activeGrade, activeMode: state.activeMode, tzOnly: state.tzOnly,
      gmChunk: state.gmChunk, gmQuery: state.gmQuery
    };
    state = defaultState();
    state.activeGrade = keep.activeGrade;
    state.activeMode = keep.activeMode;
    state.tzOnly = keep.tzOnly;
    state.gmChunk = keep.gmChunk;
    state.gmQuery = keep.gmQuery;
    saveState();

    resetWriteOrderState();
    write.writer = null;
    write.token++;
    $('writeCanvas').innerHTML = '';

    renderChrome();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
    toast('진도를 모두 초기화했어요.');
  }

  /* ---------------- events ---------------- */
  function bindEvents() {
    $('gradeTabs').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.grade-tab') : null;
      if (!b) return;
      onGradeChange(b.getAttribute('data-grade'));
    });
    $('modeTabs').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.mode-tab') : null;
      if (!b) return;
      onModeChange(b.getAttribute('data-mode'));
    });
    $('tzToggle').addEventListener('click', onTzToggle);

    // 중등 900자: 검색 + 50자 묶음
    $('midSearch').addEventListener('input', onMiddleSearchInput);
    $('midSearch').addEventListener('search', onMiddleSearchInput);
    $('midSearchClear').addEventListener('click', function () {
      clearTimeout(searchTimer);
      state.gmQuery = '';
      $('midSearch').value = '';
      applyMiddleFilterChange();
      $('midSearch').focus();
    });
    $('chunkStrip').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.chunk-btn') : null;
      if (!b) return;
      onMiddleChunkClick(Number(b.getAttribute('data-chunk')));
    });

    $('charGrid').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.char-card') : null;
      if (!b) return;
      openDetail(Number(b.getAttribute('data-idx')));
    });

    // detail dialog
    $('dialogClose').addEventListener('click', function () { $('studyDialog').close(); });
    $('studyDialog').addEventListener('click', function (e) {
      if (e.target === $('studyDialog')) $('studyDialog').close();
    });
    $('studyDialog').addEventListener('close', function () {
      detail.token++;
      detail.writer = null;
      document.body.classList.remove('modal-open');
    });
    $('detailPrev').addEventListener('click', function () {
      if (currentDetail.list.length) openDetail(currentDetail.index - 1);
    });
    $('detailNext').addEventListener('click', function () {
      if (currentDetail.list.length) openDetail(currentDetail.index + 1);
    });
    $('detailMaster').addEventListener('click', toggleMasterCurrent);
    $('detailSpeakBtn').addEventListener('click', function () {
      var c = currentDetailChar();
      if (c) speak(c.hunEum);
    });
    $('detailDemoBtn').addEventListener('click', function () {
      if (detail.writer) {
        try { detail.writer.animateCharacter(); } catch (e) { /* ignore */ }
      }
    });

    // write view
    $('writeModeSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-guide]') : null;
      if (!b) return;
      var g = b.getAttribute('data-guide') === '1';
      if (g === write.guide) return;
      write.guide = g;
      applyGuideChange();
    });
    $('btnGuide').addEventListener('click', function () {
      write.guide = !write.guide;
      applyGuideChange();
    });
    $('btnDemo').addEventListener('click', onWriteDemo);
    $('btnHint').addEventListener('click', onWriteHint);
    $('btnShuffleWrite').addEventListener('click', shuffleWriteNow);
    $('btnRetry').addEventListener('click', function () {
      if (!write.char) return;
      startWriteQuiz(write.token);
      setWriteMessage('처음부터 다시 써 볼게요!', '');
    });
    $('btnAgain').addEventListener('click', function () {
      if (!write.char) return;
      startWriteQuiz(write.token);
      setWriteMessage('한 번 더 써 볼게요!', '');
    });
    $('btnSpeakWrite').addEventListener('click', function () {
      if (write.char) speak(write.char.hunEum);
    });
    $('writePrev').addEventListener('click', function () { loadWritePosition(write.pos - 1); });
    $('writeNext').addEventListener('click', function () { loadWritePosition(write.pos + 1); });
    $('btnNextChar').addEventListener('click', function () { loadWritePosition(write.pos + 1); });
    $('writeStrip').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.strip-chip') : null;
      if (!b) return;
      loadWriteChar(Number(b.getAttribute('data-idx')));
    });

    // quiz view
    $('quizTypeSeg').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button[data-type]') : null;
      if (!b) return;
      quiz.type = b.getAttribute('data-type');
      syncQuizTypeUI();
    });
    $('btnQuizStart').addEventListener('click', function () { startQuizRound({ retry: false }); });
    $('btnQuizRetry').addEventListener('click', function () { startQuizRound({ retry: true }); });
    $('btnQuizBackToStart').addEventListener('click', function () {
      resetQuizToStart();
      try { $('quizStart').scrollIntoView({ block: 'start', behavior: 'auto' }); } catch (e) { /* ignore */ }
    });
    $('quizOptions').addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('.opt-btn') : null;
      if (!b || b.disabled) return;
      answerQuestion(Number(b.getAttribute('data-opt')));
    });
    $('btnQuizNext').addEventListener('click', nextQuestion);
    $('btnResultAgain').addEventListener('click', function () { startQuizRound({ retry: false }); });
    $('btnResultLearn').addEventListener('click', function () { onModeChange('learn'); });
    $('btnResultRetryWrong').addEventListener('click', function () {
      var chars = ($('btnResultRetryWrong').dataset.chars || '').split(',').filter(Boolean);
      if (chars.length) startQuizRound({ retry: true, only: chars });
    });

    // reset
    $('btnReset').addEventListener('click', onReset);

    // resize
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if ($('studyDialog').open && detail.writer) {
          try {
            var ds = detailSize($('detailWriter').parentElement);
            detail.writer.updateDimensions({ width: ds, height: ds, padding: Math.round(ds * 0.05) });
          } catch (e) { /* ignore */ }
        }
        if (state.activeMode === 'write' && write.writer) {
          try {
            var ws = writeSize();
            write.writer.updateDimensions({ width: ws, height: ws, padding: Math.round(ws * 0.06) });
          } catch (e) { /* ignore */ }
        }
      }, 150);
    });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var doReg = function () {
      try {
        navigator.serviceWorker.register('./sw.js').catch(function () { /* http 등 미지원 환경 무시 */ });
      } catch (e) { /* ignore */ }
    };
    if (document.readyState === 'complete') doReg();
    else window.addEventListener('load', doReg);
  }

  function init() {
    renderChrome();
    bindEvents();
    syncQuizTypeUI();
    var startView = function () {
      if (state.activeMode === 'write') enterWrite();
      else if (state.activeMode === 'quiz') enterQuiz();
      else renderLearnGrid();
    };
    if (state.activeGrade === 'gm' && !hasGrade('gm')) {
      renderLearnGrid();
      ensureMiddle().then(function () {
        if (state.activeGrade !== 'gm') return;
        resetWriteOrderState();
        renderChrome();
        startView();
      }).catch(function () {
        state.activeGrade = 'g9';
        saveState();
        renderChrome();
        startView();
      });
    } else {
      startView();
    }
    var pg = $('practiceGrid');
    if (pg) {
      var lockTouchScroll = function (ev) {
        if (ev.cancelable) ev.preventDefault();
      };
      pg.addEventListener('touchstart', lockTouchScroll, { passive: false });
      pg.addEventListener('touchmove', lockTouchScroll, { passive: false });
    }
    registerServiceWorker();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
