/* ==========================================================================
   JP Talk — 번역 · 발음 변환 엔진
   - 내장 의도 매칭 (0ms, 오프라인)
   - 가나 → 한글 발음 변환기 (장음·촉음·요음·외래어 처리)
   - 한자 → 가나 읽기 사전 (여행 어휘)
   - MyMemory 무료 번역 폴백 (타임아웃 6초)
   ========================================================================== */
(function () {
  'use strict';

  var D = window.JPT_DATA;
  var MEMORY_TIMEOUT_MS = 6000;

  /* ---------- 공통 정규화 ---------- */
  function toHira(str) {
    return String(str).replace(/[\u30A1-\u30F6]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x60);
    });
  }

  function normJa(str) {
    var s = String(str == null ? '' : str);
    try { s = s.normalize('NFKC'); } catch (e) {}
    s = toHira(s).toLowerCase();
    s = s.replace(/[\s\u3000・、。，．,.!?！？「」『』（）()\[\]【】〜~ー\-–—:：;；'"“”‘’]/g, '');
    return s;
  }

  function normKo(str) {
    var s = String(str == null ? '' : str);
    try { s = s.normalize('NFKC'); } catch (e) {}
    s = s.toLowerCase();
    s = s.replace(/[\s\u3000.,!?！？~…·'"“”‘’()\[\]{}<>《》「」、。:：;；\-–—]/g, '');
    return s;
  }

  /* ---------- 가나 → 한글 ---------- */
  // 히라가나 단음 → 한글 음절 (장음 ー, 촉음 っ, 발음 ん 은 별도 처리)
  var KANA = {
    'あ': '아', 'い': '이', 'う': '우', 'え': '에', 'お': '오',
    'か': '카', 'き': '키', 'く': '쿠', 'け': '케', 'こ': '코',
    'が': '가', 'ぎ': '기', 'ぐ': '구', 'げ': '게', 'ご': '고',
    'さ': '사', 'し': '시', 'す': '스', 'せ': '세', 'そ': '소',
    'ざ': '자', 'じ': '지', 'ず': '즈', 'ぜ': '제', 'ぞ': '조',
    'た': '타', 'ち': '치', 'つ': '쓰', 'て': '테', 'と': '토',
    'だ': '다', 'ぢ': '지', 'づ': '즈', 'で': '데', 'ど': '도',
    'な': '나', 'に': '니', 'ぬ': '누', 'ね': '네', 'の': '노',
    'は': '하', 'ひ': '히', 'ふ': '후', 'へ': '헤', 'ほ': '호',
    'ば': '바', 'び': '비', 'ぶ': '부', 'べ': '베', 'ぼ': '보',
    'ぱ': '파', 'ぴ': '피', 'ぷ': '푸', 'ぺ': '페', 'ぽ': '포',
    'ま': '마', 'み': '미', 'む': '무', 'め': '메', 'も': '모',
    'や': '야', 'ゆ': '유', 'よ': '요',
    'ら': '라', 'り': '리', 'る': '루', 'れ': '레', 'ろ': '로',
    'わ': '와', 'ゐ': '이', 'ゑ': '에', 'を': '오', 'ゔ': '부',
    'ゎ': '와', 'ゕ': '카', 'ゖ': '케'
  };

  var COMBO = {
    'きゃ': '캬', 'きゅ': '큐', 'きょ': '쿄', 'きぇ': '키에',
    'しゃ': '샤', 'しゅ': '슈', 'しょ': '쇼', 'しぇ': '셰',
    'ちゃ': '차', 'ちゅ': '추', 'ちょ': '초', 'ちぇ': '체',
    'にゃ': '냐', 'にゅ': '뉴', 'にょ': '뇨',
    'ひゃ': '햐', 'ひゅ': '휴', 'ひょ': '효',
    'みゃ': '먀', 'みゅ': '뮤', 'みょ': '묘',
    'りゃ': '랴', 'りゅ': '류', 'りょ': '료',
    'ぎゃ': '갸', 'ぎゅ': '규', 'ぎょ': '교',
    'じゃ': '자', 'じゅ': '주', 'じょ': '조', 'じぇ': '제',
    'びゃ': '뱌', 'びゅ': '뷰', 'びょ': '뵤',
    'ぴゃ': '퍄', 'ぴゅ': '퓨', 'ぴょ': '표',
    'ふぁ': '파', 'ふぃ': '피', 'ふぇ': '페', 'ふぉ': '포', 'ふゅ': '퓨',
    'てぃ': '티', 'でぃ': '디', 'てゅ': '튜', 'でゅ': '듀', 'とぅ': '투', 'どぅ': '두',
    'うぃ': '위', 'うぇ': '웨', 'うぉ': '워',
    'つぁ': '차', 'つぃ': '치', 'つぇ': '체', 'つぉ': '초',
    'ゔぁ': '바', 'ゔぃ': '비', 'ゔぇ': '베', 'ゔぉ': '보', 'ゔゅ': '뷰',
    'くぁ': '콰', 'ぐぁ': '과', 'くぃ': '퀴', 'ぐぃ': '귀', 'くぇ': '퀘', 'ぐぇ': '궤', 'くぉ': '쿼', 'ぐぉ': '꽈',
    'いぇ': '예', 'うゅ': '유'
  };

  var HANGUL_BASE = 0xAC00;
  var JONG = { '': 0, 'ㄱ': 1, 'ㄴ': 4, 'ㄷ': 7, 'ㄹ': 8, 'ㅁ': 16, 'ㅂ': 17, 'ㅅ': 19, 'ㅇ': 21 };

  function isHangulSyllable(ch) {
    if (!ch) return false;
    var c = ch.charCodeAt(0);
    return c >= 0xAC00 && c <= 0xD7A3;
  }

  function addCoda(out, coda) {
    for (var i = out.length - 1; i >= 0; i--) {
      var ch = out[i];
      if (isHangulSyllable(ch)) {
        var idx = ch.charCodeAt(0) - HANGUL_BASE;
        var finalIdx = idx % 28;
        if (finalIdx === 0) {
          out[i] = String.fromCharCode(ch.charCodeAt(0) + coda);
        }
        return;
      }
      if (/[0-9A-Za-z가-힣]/.test(ch)) return;
      // 구두점 등은 건너뛰고 앞 음절에 받침을 붙인다
      if (i === 0) break;
    }
    // 앞에 음절이 없으면 자모 단독 출력
    if (coda === JONG['ㄴ']) out.push('ㄴ');
    else if (coda === JONG['ㅅ']) out.push('ㅅ');
  }

  function convertToken(tok) {
    var out = [];
    var i = 0;
    while (i < tok.length) {
      var ch = tok[i];

      // 한글(오버라이드로 치환된 것)은 그대로 통과
      if (isHangulSyllable(ch)) { out.push(ch); i++; continue; }

      // 가타카나 ッ 센티널(§): 한국어 표기에서는 대개 받침 없이 생략
      if (ch === '§') { i++; continue; }

      // 장음 ー: 생략
      if (ch === 'ー' || ch === '〜' || ch === '~' || ch === '・') { i++; continue; }

      // 촉음 っ: 앞 음절에 ㅅ 받침
      if (ch === 'っ') { addCoda(out, JONG['ㅅ']); i++; continue; }

      // 발음 ん: 앞 음절에 ㄴ 받침
      if (ch === 'ん') { addCoda(out, JONG['ㄴ']); i++; continue; }

      // 요음·외래어 조합
      if (i + 1 < tok.length) {
        var pair = tok.slice(i, i + 2);
        if (COMBO[pair]) { out.push(COMBO[pair]); i += 2; continue; }
      }

      if (KANA[ch]) { out.push(KANA[ch]); i++; continue; }

      // 숫자·영문·구두점 등
      out.push(ch);
      i++;
    }
    return out.join('');
  }

  function kanaToHangul(kana) {
    if (!kana) return '';
    var s = String(kana);
    // 가타카나 ッ는 센티널로 바꿔 보존 (생략 처리)
    s = s.replace(/ッ/g, '§');
    s = toHira(s);
    // は(조사) 발음 처리
    s = s.replace(/こんにちは/g, 'こんにちわ').replace(/こんばんは/g, 'こんばんわ');
    s = s.replace(/では/g, 'でわ').replace(/には/g, 'にわ').replace(/とは/g, 'とわ').replace(/のは/g, 'のわ');
    s = s.replace(/へは/g, 'えわ').replace(/へも/g, 'えも');
    // 외래어 오버라이드 (긴 것부터)
    for (var i = 0; i < D.kanaOverrides.length; i++) {
      var pair = D.kanaOverrides[i];
      if (s.indexOf(pair[0]) >= 0) s = s.split(pair[0]).join(pair[1]);
    }
    var tokens = s.split(/[\s\u3000]+/);
    var outTokens = [];
    for (var t = 0; t < tokens.length; t++) {
      var tok = tokens[t];
      if (!tok) continue;
      // 조사 は 단독 토큰 → わ
      tok = tok.replace(/^は([、。？！?!,.])?$/, 'わ$1');
      // 어말 조사 は → わ (예: これは → 코레와, お会計は → 오카이케이와)
      tok = tok.replace(/は([、。？！?!,.])?$/, 'わ$1');
      // 어말 조사 へ → え (예: どこへ → 도코에, こちらへ → 코치라에)
      tok = tok.replace(/へ([、。？！?!,.])?$/, 'え$1');
      // 장음 축약: おう/おお → お, ゅう/ょう/よう → ゅ/ょ/よ, 오행+う(こう·そう·どう 등) → 장음, うう → う
      tok = tok.replace(/ょう/g, 'ょ').replace(/ゅう/g, 'ゅ').replace(/よう/g, 'よ')
        .replace(/おう/g, 'お').replace(/おお/g, 'お')
        .replace(/([こそとのほもよろごぞどぼぽ])う/g, '$1')
        .replace(/うう/g, 'う');
      outTokens.push(convertToken(tok));
    }
    return outTokens.join(' ')
      .replace(/。/g, '. ').replace(/、/g, ', ')
      .replace(/\s+([,.?!])/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }

  /* ---------- 한자 → 가나 읽기 ---------- */
  function isKanji(ch) {
    var c = ch.charCodeAt(0);
    return (c >= 0x4E00 && c <= 0x9FFF) || (c >= 0x3400 && c <= 0x4DBF) || ch === '々';
  }

  function containsKanji(str) {
    for (var i = 0; i < str.length; i++) if (isKanji(str[i])) return true;
    return false;
  }

  var kanjiMaxLen = 0;
  (function () {
    for (var k in D.kanjiWords) {
      if (Object.prototype.hasOwnProperty.call(D.kanjiWords, k) && k.length > kanjiMaxLen) kanjiMaxLen = k.length;
    }
    if (kanjiMaxLen < 2) kanjiMaxLen = 2;
  })();

  /**
   * 일본어 문장을 읽는 법(가나)과 한국어 발음으로 변환.
   * @returns {{kana:string, pron:string, unmapped:string[], approx:boolean}}
   */
  function readJapanese(text) {
    var src = String(text == null ? '' : text);
    if (!containsKanji(src)) {
      return { kana: src, pron: kanaToHangul(src), unmapped: [], approx: false, hasKanji: false };
    }
    var parts = [];
    var kanaBuf = '';
    var unmapped = [];
    var usedSingle = false;
    function flushKana() {
      if (!kanaBuf) return;
      var prev = parts.length ? parts[parts.length - 1] : '';
      var prevIsWord = !!prev && /[\u3041-\u3096\u30A1-\u30F6\u4E00-\u9FFF]/.test(prev.charAt(prev.length - 1));
      if (prevIsWord && kanaBuf.charAt(0) === 'は') { parts.push('わ'); kanaBuf = kanaBuf.slice(1); }
      else if (prevIsWord && kanaBuf.charAt(0) === 'へ') { parts.push('え'); kanaBuf = kanaBuf.slice(1); }
      if (kanaBuf) parts.push(kanaBuf);
      kanaBuf = '';
    }
    var i = 0;
    while (i < src.length) {
      // 사전 최장 일치 (한자를 포함하는 항목만)
      var matched = false;
      var maxLen = Math.min(kanjiMaxLen, src.length - i);
      for (var len = maxLen; len >= 1; len--) {
        var sub = src.slice(i, i + len);
        if (containsKanji(sub) && Object.prototype.hasOwnProperty.call(D.kanjiWords, sub)) {
          flushKana();
          parts.push(D.kanjiWords[sub]);
          i += len;
          matched = true;
          break;
        }
      }
      if (matched) continue;
      var ch = src[i];
      if (isKanji(ch)) {
        flushKana();
        if (Object.prototype.hasOwnProperty.call(D.kanjiChars, ch)) {
          parts.push(D.kanjiChars[ch]);
          usedSingle = true;
        } else {
          parts.push(ch);
          unmapped.push(ch);
        }
        i++;
      } else if (/\s/.test(ch)) {
        flushKana();
        i++;
      } else {
        kanaBuf += ch;
        i++;
      }
    }
    flushKana();
    var outKana = parts.join(' ');
    return {
      kana: outKana,
      pron: kanaToHangul(outKana),
      unmapped: unmapped,
      approx: usedSingle || unmapped.length > 0,
      hasKanji: true
    };
  }

  /* ---------- 내장 의도 매칭 ---------- */
  var prepared = false;
  function prepare() {
    if (prepared) return;
    prepared = true;
    var i, j;
    for (i = 0; i < D.intents.length; i++) {
      var it = D.intents[i];
      it._normKeys = it.keys.map(normJa).filter(function (k) { return k.length > 0; });
      for (j = 0; j < it.replies.length; j++) {
        var r = it.replies[j];
        r.pron = kanaToHangul(r.kana);
      }
    }
    for (i = 0; i < D.fallbackReplies.length; i++) {
      D.fallbackReplies[i].pron = kanaToHangul(D.fallbackReplies[i].kana);
    }
    for (i = 0; i < D.phraseCategories.length; i++) {
      var cat = D.phraseCategories[i];
      for (j = 0; j < cat.items.length; j++) {
        var p = cat.items[j];
        p.pron = kanaToHangul(p.kana);
      }
    }
    for (i = 0; i < D.koToJa.length; i++) {
      var m = D.koToJa[i];
      m._normKeys = m.keys.map(normKo).filter(function (k) { return k.length > 0; });
      m.pron = kanaToHangul(m.kana);
      m._normJa = normJa(m.ja);
    }
  }

  function matchIntent(text) {
    prepare();
    var n = normJa(text);
    if (!n) return null;
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < D.intents.length; i++) {
      var it = D.intents[i];
      for (var j = 0; j < it._normKeys.length; j++) {
        var k = it._normKeys[j];
        if (k && n.indexOf(k) >= 0 && k.length > bestScore) {
          bestScore = k.length;
          best = it;
        }
      }
    }
    if (best && bestScore >= 2) return best;
    return null;
  }

  function matchKoToJa(text) {
    prepare();
    var n = normKo(text);
    if (!n) return null;
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < D.koToJa.length; i++) {
      var m = D.koToJa[i];
      for (var j = 0; j < m._normKeys.length; j++) {
        var k = m._normKeys[j];
        if (k && n.indexOf(k) >= 0 && k.length > bestScore) {
          bestScore = k.length;
          best = m;
        }
      }
    }
    if (best && bestScore >= 2) return best;
    return null;
  }

  /* ---------- MyMemory 무료 번역 (6초 타임아웃) ---------- */
  function decodeEntities(s) {
    return String(s)
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  }

  function fetchWithTimeout(url, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var ctrl = null;
      try {
        if (typeof AbortController !== 'undefined') ctrl = new AbortController();
      } catch (e) { ctrl = null; }
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        var err = new Error('timeout');
        err.code = 'TIMEOUT';
        reject(err);
      }, ms);
      var opts = { method: 'GET', headers: { 'Accept': 'application/json' } };
      if (ctrl) opts.signal = ctrl.signal;
      fetch(url, opts).then(function (res) {
        if (!res || !res.ok) {
          var e2 = new Error('http ' + (res ? res.status : '?'));
          e2.code = 'HTTP';
          throw e2;
        }
        return res.json();
      }).then(function (json) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(json);
      }).catch(function (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(e);
      });
    });
  }

  function parseMyMemory(json) {
    if (!json || !json.responseData) throw new Error('bad response');
    var status = json.responseStatus;
    if (status !== undefined && status !== null && String(status) !== '200' && parseInt(status, 10) !== 200) {
      throw new Error('status ' + status);
    }
    var t = json.responseData.translatedText;
    if (!t || typeof t !== 'string') throw new Error('empty translation');
    t = decodeEntities(t).trim();
    if (!t) throw new Error('empty translation');
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|PLEASE SELECT TWO DISTINCT/i.test(t)) {
      throw new Error('quota or invalid: ' + t.slice(0, 60));
    }
    return t;
  }

  function translateJaToKoOnline(text) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('empty'));
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=ja|ko';
    return fetchWithTimeout(url, MEMORY_TIMEOUT_MS).then(parseMyMemory);
  }

  function translateKoToJaOnline(text) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('empty'));
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=ko|ja';
    return fetchWithTimeout(url, MEMORY_TIMEOUT_MS).then(parseMyMemory);
  }

  prepare();

  window.JPT = {
    prepare: prepare,
    normJa: normJa,
    normKo: normKo,
    toHira: toHira,
    kanaToHangul: kanaToHangul,
    readJapanese: readJapanese,
    matchIntent: matchIntent,
    matchKoToJa: matchKoToJa,
    translateJaToKoOnline: translateJaToKoOnline,
    translateKoToJaOnline: translateKoToJaOnline,
    MEMORY_TIMEOUT_MS: MEMORY_TIMEOUT_MS
  };
})();
