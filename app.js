/* 천자문 한자 공부방 — standalone study app (localStorage only, no backend) */
(function () {
  'use strict';

  var DATA = window.HANJA_DATA;
  var STORAGE_KEY = 'hanja_study_standalone_v1';
  var GRADES = ['g9', 'g8', 'g7'];
  var MODES = [
    { id: 'learn', label: '① 모양·이름 배우기' },
    { id: 'write', label: '② 획순 받아쓰기' },
    { id: 'quiz', label: '③ 객관식 문제' }
  ];
  var HW_DATA_BASE = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0/';
  var FALLBACK = (DATA && DATA.meta && DATA.meta.hanziFallback) || {};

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
      grades: {
        g9: freshGradeState(),
        g8: freshGradeState(),
        g7: freshGradeState()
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
      if (DATA.grades[p.activeGrade]) base.activeGrade = p.activeGrade;
      if (['learn', 'write', 'quiz'].indexOf(p.activeMode) >= 0) base.activeMode = p.activeMode;
      base.tzOnly = !!p.tzOnly;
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

  function gradeData(g) { return DATA.grades[g || state.activeGrade]; }
  function gs(g) { return state.grades[g || state.activeGrade]; }
  function activeChars() {
    var chars = gradeData().chars;
    return state.tzOnly ? chars.filter(function (c) { return !!c.tz; }) : chars;
  }
  function findChar(ch) {
    var chars = gradeData().chars;
    for (var i = 0; i < chars.length; i++) {
      if (chars[i].hanja === ch) return chars[i];
    }
    return null;
  }
  function emptyGradeState() { return freshGradeState(); }

  /* ---------------- runtime ui state ---------------- */
  var currentDetail = { index: -1, list: [] };
  var detail = { writer: null, token: 0 };

  var write = {
    index: 0, guide: true, writer: null, char: null,
    total: 0, current: 0, mistakes: 0, token: 0, completed: false
  };

  var quiz = {
    type: 'mix', items: [], idx: 0, correct: 0, streak: 0,
    bestStreak: 0, answered: false, retry: false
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
      var gd = DATA.grades[g];
      var active = g === state.activeGrade;
      return '<button type="button" class="grade-tab' + (active ? ' active' : '') +
        '" role="tab" aria-selected="' + (active ? 'true' : 'false') +
        '" data-grade="' + g + '">' + escapeHtml(gd.name) +
        ' <small>' + gd.chars.length + '자</small></button>';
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
    return gradeData().chars.filter(function (c) { return !!c.tz; });
  }

  function updateTzToggle() {
    $('tzCount').textContent = String(tzChars().length);
    $('tzToggle').setAttribute('aria-pressed', state.tzOnly ? 'true' : 'false');
    $('tzToggleLabel').textContent = state.tzOnly ? '천자문 글자만 보는 중' : '천자문 글자만';
  }

  function renderGradeSubtitle() {
    var gd = gradeData();
    var list = activeChars();
    $('gradeSubtitle').textContent = gd.subtitle + ' · ' +
      (state.tzOnly ? '천자문 글자 ' + list.length + '자만 보는 중' : '전체 ' + gd.chars.length + '자');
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
    $('learnEmpty').hidden = list.length > 0;
    $('learnEmpty').textContent = list.length ? '' : '조건에 맞는 글자가 없어요.';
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
    var html = list.map(function (c, i) {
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

  function enterWrite() {
    var list = activeChars();
    if (!list.length) return;
    var idx = 0;
    if (write.char) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].hanja === write.char.hanja) { idx = i; break; }
      }
    }
    write.index = idx;
    syncWriteGuideUI();
    loadWriteChar(idx);
  }

  function loadWriteChar(index) {
    var list = activeChars();
    if (!list.length) return;
    var n = list.length;
    var i = ((index % n) + n) % n;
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

    $('writePos').textContent = (i + 1) + ' / ' + n + ' · ' + gradeData().name;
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
    var tzNote = state.tzOnly ? ' · 천자문 글자 ' + activeChars().length + '자에서 출제' : '';
    $('quizBest').textContent = (best == null ? '아직 퀴즈를 풀지 않았어요.' : '이번 급수 최고점: ' + best + ' / 10') + tzNote;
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
      return;
    }
    var n = Math.min(10, pool.length);
    var picked = shuffle(pool).slice(0, n);
    var base = activeChars();
    var distractorPool = (!retry && base.length >= 4) ? base : gd.chars;
    quiz.items = picked.map(function (entry) { return makeQuestion(entry, distractorPool); });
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

  function enterQuiz() {
    resetQuizToStart();
    syncQuizTypeUI();
  }

  /* ---------------- transitions ---------------- */
  function onGradeChange(g) {
    if (g === state.activeGrade || !DATA.grades[g]) return;
    state.activeGrade = g;
    saveState();
    write.char = null;
    write.index = 0;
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
    renderGradeSubtitle();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
    toast(state.tzOnly ? '천자문에 나오는 글자만 보여 드려요.' : '전체 글자를 보여 드려요.');
  }

  function onReset() {
    var ok = window.confirm('모든 급수의 학습·받아쓰기·퀴즈 기록을 이 브라우저에서 지울까요?\n지운 기록은 되돌릴 수 없어요.');
    if (!ok) return;
    var keep = { activeGrade: state.activeGrade, activeMode: state.activeMode, tzOnly: state.tzOnly };
    state = defaultState();
    state.activeGrade = keep.activeGrade;
    state.activeMode = keep.activeMode;
    state.tzOnly = keep.tzOnly;
    saveState();

    write.char = null;
    write.index = 0;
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
    $('writePrev').addEventListener('click', function () { loadWriteChar(write.index - 1); });
    $('writeNext').addEventListener('click', function () { loadWriteChar(write.index + 1); });
    $('btnNextChar').addEventListener('click', function () { loadWriteChar(write.index + 1); });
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

  function init() {
    renderChrome();
    bindEvents();
    syncQuizTypeUI();
    if (state.activeMode === 'write') enterWrite();
    else if (state.activeMode === 'quiz') enterQuiz();
    else renderLearnGrid();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
