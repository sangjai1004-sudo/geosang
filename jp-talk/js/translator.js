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
  var GOOGLE_TIMEOUT_MS = 5000;
  var GOOGLE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';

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
    // 가타카나 명사 뒤 조사 は (トイレは → トイレわ, カードは → カードわ) — 히라가나 변환 전에 처리
    s = s.replace(/([\u30A1-\u30F6ー])は/g, '$1わ');
    s = toHira(s);
    // は(조사) 발음 처리
    s = s.replace(/こんにちは/g, 'こんにちわ').replace(/こんばんは/g, 'こんばんわ');
    s = s.replace(/これは/g, 'これわ').replace(/それは/g, 'それわ').replace(/あれは/g, 'あれわ')
      .replace(/ここは/g, 'ここわ').replace(/そこは/g, 'そこわ').replace(/あそこは/g, 'あそこわ');
    // 가타카나 명사 뒤 조사 は는 이미 위에서 처리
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

  /* 인사·감탄사 위주의 가벼운 의도들 — 같은 문장에 더 구체적인 의도가 있으면 양보한다.
     (예: "すみません、トイレはどこですか？" → 'すみません(미안)'이 아니라 'トイレ(화장실)'로) */
  var SOFT_INTENT_IDS = {
    hello: 1, sorry: 1, thanks: 1, please: 1, noProblem: 1, welcome: 1, onceMore: 1, slowly: 1
  };

  /**
   * 일본어 → 한국어 내장 의도 매칭.
   * - 문장 안의 키 일치로 의도를 찾되, 문장 길이 대비 키가 차지하는 비율(커버리지)을 우선한다.
   * - 긴 문장 속 짧은 키(2~3글자) 하나가 전체를 덮어쓰지 않도록, 커버리지가
   *   25% 미만이면서 키가 2글자 이하인 일치는 버린다.
   */
  function matchIntent(text) {
    prepare();
    var n = normJa(text);
    if (!n) return null;
    var best = null;
    var bestSoft = true;
    var bestRatio = 0;
    var bestLen = 0;
    for (var i = 0; i < D.intents.length; i++) {
      var it = D.intents[i];
      var soft = !!SOFT_INTENT_IDS[it.id];
      for (var j = 0; j < it._normKeys.length; j++) {
        var k = it._normKeys[j];
        if (!k || k.length < 2) continue;
        if (n.indexOf(k) < 0) continue;
        var ratio = k.length / n.length;
        if (k.length <= 2 && ratio < 0.25) continue;
        var better = false;
        if (!best) better = true;
        else if (bestSoft && !soft) better = true;
        else if (bestSoft === soft) {
          if (ratio > bestRatio + 0.0001) better = true;
          else if (Math.abs(ratio - bestRatio) <= 0.0001 && k.length > bestLen) better = true;
        }
        if (better) {
          best = it;
          bestSoft = soft;
          bestRatio = ratio;
          bestLen = k.length;
        }
      }
    }
    return best;
  }

  /* 내장 문장 매칭에서 남아도 되는 군더더기(인사·어미·부사) — 이 글자만 남으면 내장 결과를 써도 된다 */
  var KO_LEFTOVER_OK = /^(요|욧|좀|조금|잠시만|잠깐만|여기|여기요|거기|저기|저기요|그거|이거|저거|빨리|잠깐|잠시|한번|부탁|부탁해요|부탁합니다|해요|해주세요|주세요|입니다|이에요|예요|그냥|혹시|실례지만)$/;
  var KO_STRICT_RATIO = 0.8;

  function koLeftover(n, k, idx) {
    return n.slice(0, idx) + n.slice(idx + k.length);
  }

  /**
   * 한국어 → 일본어 내장 매칭 (엄격).
   * 정규화한 문장과 키가 사실상 같은 문장(완전 일치)이거나, 문장 길이의 80% 이상을
   * 키가 덮거나(남는 글자가 군더더기뿐)일 때만 내장 결과를 쓴다.
   * 그 외(예: "안녕하세요 여기 화장실 어디예요?" 속 '안녕하세요')는 null을 돌려
   * 전체 문장을 온라인 번역으로 보내도록 한다.
   */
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
        if (!k || k.length < 2) continue;
        var idx = n.indexOf(k);
        if (idx < 0) continue;
        var ratio = k.length / n.length;
        var strict = (n === k) || (ratio >= KO_STRICT_RATIO);
        if (!strict) {
          var leftover = koLeftover(n, k, idx);
          if (k.length >= 3 && leftover && KO_LEFTOVER_OK.test(leftover)) strict = true;
        }
        if (!strict) continue;
        // 완전 일치를 최우선, 그다음 커버리지 비율 → 키 길이
        var score = (n === k ? 100 : 0) + ratio * 1000 + k.length;
        if (score > bestScore) {
          bestScore = score;
          best = m;
        }
      }
    }
    return best;
  }

  /**
   * 온라인 번역 실패(오프라인) 시 참고용으로만 쓰는 부분 일치 후보.
   * @returns {{entry:Object, key:string, ratio:number}|null}
   */
  function matchKoToJaPartial(text) {
    prepare();
    var n = normKo(text);
    if (!n) return null;
    var best = null;
    var bestKey = '';
    var bestScore = 0;
    var bestRatio = 0;
    for (var i = 0; i < D.koToJa.length; i++) {
      var m = D.koToJa[i];
      for (var j = 0; j < m._normKeys.length; j++) {
        var k = m._normKeys[j];
        if (!k || k.length < 2) continue;
        if (n.indexOf(k) < 0) continue;
        var ratio = k.length / n.length;
        var score = ratio * 1000 + k.length;
        if (score > bestScore) {
          bestScore = score;
          best = m;
          bestKey = k;
          bestRatio = ratio;
        }
      }
    }
    if (!best) return null;
    return { entry: best, key: bestKey, ratio: bestRatio };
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
      var qe = new Error('quota or invalid: ' + t.slice(0, 60));
      qe.code = 'QUOTA';
      throw qe;
    }
    return t;
  }

  function translateMyMemory(text, pair) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('empty'));
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(q) + '&langpair=' + pair;
    return fetchWithTimeout(url, MEMORY_TIMEOUT_MS).then(parseMyMemory);
  }

  /* ---------- Google Translate (gtx) — 1순위 온라인 엔진 ----------
     응답: [[["번역문","원문",...], ...], null, "ko", ...] */
  function parseGoogle(json) {
    if (!Array.isArray(json) || !Array.isArray(json[0])) throw new Error('bad google response');
    var out = '';
    for (var i = 0; i < json[0].length; i++) {
      var seg = json[0][i];
      if (seg && typeof seg[0] === 'string') out += seg[0];
    }
    out = out.replace(/\s+/g, ' ').trim();
    if (!out) throw new Error('empty google translation');
    return out;
  }

  function translateGoogle(text, sl, tl) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('empty'));
    var url = GOOGLE_ENDPOINT + '?client=gtx&sl=' + sl + '&tl=' + tl + '&dt=t&q=' + encodeURIComponent(q);
    return fetchWithTimeout(url, GOOGLE_TIMEOUT_MS).then(parseGoogle);
  }

  /** 1순위 Google(gtx) → 실패/차단/타임아웃 시 2순위 MyMemory 자동 폴백. 결과에 엔진 이름을 함께 돌려준다. */
  function translateWithFallback(text, sl, tl, pair) {
    var q = String(text || '').trim();
    if (!q) return Promise.reject(new Error('empty'));
    return translateGoogle(q, sl, tl).then(function (t) {
      return { text: t, engine: 'google' };
    }).catch(function () {
      return translateMyMemory(q, pair).then(function (t) {
        return { text: t, engine: 'mymemory' };
      });
    });
  }

  function translateJaToKo(text) {
    return translateWithFallback(text, 'ja', 'ko', 'ja|ko');
  }

  function translateKoToJa(text) {
    return translateWithFallback(text, 'ko', 'ja', 'ko|ja');
  }

  // 하위 호환: 번역문 문자열만 돌려주는 기존 API
  function translateJaToKoOnline(text) {
    return translateJaToKo(text).then(function (r) { return r.text; });
  }

  function translateKoToJaOnline(text) {
    return translateKoToJa(text).then(function (r) { return r.text; });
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
    matchKoToJaPartial: matchKoToJaPartial,
    translateJaToKo: translateJaToKo,
    translateKoToJa: translateKoToJa,
    translateJaToKoOnline: translateJaToKoOnline,
    translateKoToJaOnline: translateKoToJaOnline,
    translateGoogle: translateGoogle,
    MEMORY_TIMEOUT_MS: MEMORY_TIMEOUT_MS,
    GOOGLE_TIMEOUT_MS: GOOGLE_TIMEOUT_MS
  };
})();
