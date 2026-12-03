/**
 * generator.js
 * 解説テキスト構造解析パーサー ＆ 丸暗記防止4択問題ジェネレーター
 */
(function (global) {
  'use strict';

  const STOP_SUBJECTS = new Set([
    'これ', 'それ', 'あれ', 'ここ', 'そこ', 'この記述', 'その記述', '本記述',
    '本問', '本選択肢', '選択肢', '各選択肢', '正解', '誤り', '不適切', '適切',
    '正しくは', 'したがって', 'なお', 'また', '一方', 'ただし', 'つまり', 'すなわち',
    'なぜなら', '理由', '対策', '特徴', '具体例', '例', '場合', '結果', '目的',
    '問題', '記述', '説明', '内容', 'ポイント', '注意点', 'メリット', 'デメリット',
    '上記', '下記', '次の記述', '以下の記述', '設問'
  ]);

  // 配列シャッフル（非破壊）
  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  // 正規表現エスケープ
  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 用語名の正規化キー（重複排除・比較用）
  function normalizeTermKey(term) {
    return (term || '')
      .trim()
      .replace(/^[「『【（(]+|[」』】）)]+$/g, '')
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  // 用語とその別名リストを取得（カッコ内略語も分解）
  function getTermVariants(term) {
    const variants = new Set();
    if (!term) return [];
    const clean = term.trim().replace(/^[「『]+|[」』]+$/g, '');
    variants.add(clean);

    // 例: RAG（検索拡張生成） -> "RAG", "検索拡張生成"
    const parenMatch = clean.match(/^(.+?)[（(](.+?)[）)]$/);
    if (parenMatch) {
      if (parenMatch[1].trim().length >= 2) variants.add(parenMatch[1].trim());
      if (parenMatch[2].trim().length >= 2) variants.add(parenMatch[2].trim());
    }

    // 内蔵辞書に一致があれば aliases も追加
    const dict = (global.IPassData && global.IPassData.TERM_DICTIONARY) || [];
    const normKey = normalizeTermKey(clean);
    for (const item of dict) {
      const itemKeys = [item.term, ...(item.aliases || [])].map(normalizeTermKey);
      if (itemKeys.includes(normKey)) {
        variants.add(item.term);
        (item.aliases || []).forEach(a => {
          if (a && a.length >= 2) variants.add(a);
        });
        const pm = item.term.match(/^(.+?)[（(](.+?)[）)]$/);
        if (pm) {
          if (pm[1].trim().length >= 2) variants.add(pm[1].trim());
          if (pm[2].trim().length >= 2) variants.add(pm[2].trim());
        }
      }
    }

    // 長い順にソートして部分置換崩れを防止
    return Array.from(variants).sort((a, b) => b.length - a.length);
  }

  // 主語として妥当な専門用語候補か判定
  function isValidTermCandidate(raw) {
    if (!raw) return false;
    const str = raw.trim().replace(/^[「『【]+|[」』】]+$/g, '').trim();
    if (str.length < 2 || str.length > 34) return false;
    if (STOP_SUBJECTS.has(str)) return false;

    // カッコ外の文節助詞・読点が含まれる場合は用語名ではなく文節とみなす
    const withoutParens = str.replace(/[（(][^）)]*[）)]/g, '');
    if (/[、。，．！？]/.test(withoutParens)) return false;
    if (/(?:が|を|に|で|へ|から|まで|より|も|や|とは|というのは|ため|ので|とき|場合|こと|もの)$/.test(withoutParens)) {
      return false;
    }
    if (/(?:する|した|して|される|された|できる|ない|ある|いる|なる|なった)/.test(withoutParens)) {
      return false;
    }
    // カッコ外に助詞「が・を・に・で・から」が入る長い句を除外
    if (/[がをにで]/.test(withoutParens) && withoutParens.length > 10) {
      return false;
    }
    return true;
  }

  // 説明文から主語の重複や文末表現を整え、選択肢として自然な文にする
  function cleanDescription(rawDesc, termToStrip) {
    if (!rawDesc) return '';
    let text = rawDesc.trim();

    // 先頭の「正しい。」「誤り。」等の残骸を除去
    text = text.replace(/^(?:正しい|適切|正解|誤り|不適切|不正解)(?:です|な記述です|な説明です)?[。．、\s]*/, '');

    // 先頭に「〇〇とは、」「〇〇は、」があれば除去
    if (termToStrip) {
      const variants = getTermVariants(termToStrip);
      for (const v of variants) {
        const prefixRe = new RegExp('^「?' + escapeRegExp(v) + '」?\\s*(?:とは|というのは|は)[、，\\s]*', 'i');
        text = text.replace(prefixRe, '');
      }
    }

    // 複数文ある場合、最初の定義文（1〜2文、最大130文字程度）に絞る
    const sentences = text.split(/[。．]+/).map(s => s.trim()).filter(Boolean);
    if (sentences.length > 0) {
      // 1文目が短すぎる場合のみ2文目を結合
      if (sentences[0].length < 22 && sentences.length >= 2) {
        text = sentences[0] + '。' + sentences[1];
      } else {
        text = sentences[0];
      }
    }

    // 末尾の冗長な述語を統一（体言止め風にして辞書補完選択肢と文体を揃える）
    text = text
      .replace(/のことです$/, 'こと')
      .replace(/ことです$/, 'こと')
      .replace(/のことを指します$/, 'こと')
      .replace(/のことをいいます$/, 'こと')
      .replace(/を指します$/, '')
      .replace(/をいいます$/, '')
      .replace(/を指す$/, '')
      .replace(/をいう$/, '')
      .replace(/になります$/, '')
      .replace(/のことです$/, 'こと')
      .replace(/です$/, '')
      .replace(/である$/, '')
      .trim();

    // ネタバレ防止：説明文中に元の用語名自体が残っていれば「この用語／この手法」等にマスク
    if (termToStrip) {
      text = maskTermInText(text, termToStrip, '該当するもの');
    }

    return text;
  }

  // 問題文や選択肢内に用語名が露出しないようマスクする
  function maskTermInText(text, term, replacement) {
    if (!text || !term) return text;
    let masked = text;
    const rep = replacement || '〇〇';
    const variants = getTermVariants(term);
    for (const v of variants) {
      if (v.length < 2) continue;
      // 英字のみ2〜4文字（AI, DX等）は英単語境界を考慮
      if (/^[A-Za-z0-9\-]+$/.test(v)) {
        const re = new RegExp('(?<![A-Za-z0-9])' + escapeRegExp(v) + '(?![A-Za-z0-9])', 'gi');
        masked = masked.replace(re, rep);
      } else {
        const re = new RegExp(escapeRegExp(v), 'g');
        masked = masked.replace(re, rep);
      }
    }
    return masked;
  }

  // 内蔵辞書から用語を検索
  function findInDictionary(term) {
    const dict = (global.IPassData && global.IPassData.TERM_DICTIONARY) || [];
    const key = normalizeTermKey(term);
    if (!key) return null;
    for (const entry of dict) {
      if (normalizeTermKey(entry.term) === key) return entry;
      if ((entry.aliases || []).some(a => normalizeTermKey(a) === key)) return entry;
    }
    return null;
  }

  /**
   * 解説テキストから2027年度分野と重要タグを自動推定する
   */
  function inferCategoryAndTags(rawText) {
    const text = (rawText || '').toLowerCase();
    const catScores = { business: 0, technology: 0, security_ethics: 0 };
    const tagScores = new Map();

    const rules = (global.IPassData && global.IPassData.KEYWORD_RULES) || [];
    for (const rule of rules) {
      for (const kw of rule.keywords) {
        if (text.includes(kw.toLowerCase())) {
          catScores[rule.category] = (catScores[rule.category] || 0) + 2;
          for (const t of rule.tags) {
            tagScores.set(t, (tagScores.get(t) || 0) + 2);
          }
        }
      }
    }

    const dict = (global.IPassData && global.IPassData.TERM_DICTIONARY) || [];
    for (const entry of dict) {
      const names = [entry.term, ...(entry.aliases || [])];
      if (names.some(n => n.length >= 2 && text.includes(n.toLowerCase()))) {
        catScores[entry.category] = (catScores[entry.category] || 0) + 3;
        for (const t of entry.tags || []) {
          tagScores.set(t, (tagScores.get(t) || 0) + 2);
        }
      }
    }

    // 最高スコアの分野を決定（同点時は security_ethics > technology > business の順で判定、全0なら technology）
    let bestCategory = 'technology';
    let maxScore = 0;
    for (const cat of ['security_ethics', 'technology', 'business']) {
      if (catScores[cat] > maxScore) {
        maxScore = catScores[cat];
        bestCategory = cat;
      }
    }

    // スコア上位のタグを最大3つ抽出
    const sortedTags = Array.from(tagScores.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(entry => entry[0]);

    if (sortedTags.length === 0) {
      if (bestCategory === 'business') sortedTags.push('DXマインド・変革');
      else if (bestCategory === 'security_ethics') sortedTags.push('情報セキュリティ対策');
      else sortedTags.push('DX・データマネジメント');
    }

    return { category: bestCategory, tags: sortedTags };
  }

  /**
   * 解説文の構造解析：用語＆説明ペア、選択肢ブロック、重要文を抽出する
   */
  function parseExplanation(rawText) {
    const normalized = (rawText || '').replace(/\r\n?/g, '\n').trim();
    const lines = normalized.split('\n').map(l => l.trim()).filter(Boolean);

    // 明示された正解記号（例：「正解：ウ」「解答 ア」）の検出
    let explicitCorrectSymbol = null;
    for (const line of lines) {
      const m = line.match(/^(?:正解|解答|答え)[：:\s　]*([アイウエA-D①②③④])[。．\s]*$/i);
      if (m) {
        explicitCorrectSymbol = m[1];
        break;
      }
    }

    // 1. 選択肢ブロック（ア/イ/ウ/エ 等）の抽出
    const choiceBlocks = [];
    const proseLines = [];
    const choiceStartRe = /^[・●■▪\-*\s]*([アイウエA-D①②③④])(?:\s*[：:．.、)\）]\s*|\s+)(.+)$/;

    for (const line of lines) {
      if (/^(?:正解|解答|答え)[：:\s　]*[アイウエA-D①②③④][。．\s]*$/i.test(line)) {
        continue;
      }
      if (/^【?解説】?$/.test(line)) {
        continue;
      }
      const m = line.match(choiceStartRe);
      if (m) {
        choiceBlocks.push({ symbol: m[1], rawBody: m[2].trim() });
      } else if (choiceBlocks.length > 0 && !/^[・●■▪\-*]/.test(line) && line.length < 120) {
        // 直前の選択肢ブロックの改行続きとみなす
        choiceBlocks[choiceBlocks.length - 1].rawBody += ' ' + line;
      } else {
        proseLines.push(line);
      }
    }

    const pairsMap = new Map(); // normalizedTerm -> { term, desc, wasOriginalCorrect, source }
    const statements = [];

    function addPair(term, rawDesc, wasOriginalCorrect, source) {
      const cleanTerm = (term || '').trim().replace(/^[「『【]+|[」』】]+$/g, '').trim();
      if (!isValidTermCandidate(cleanTerm)) return;

      let desc = cleanDescription(rawDesc, cleanTerm);
      if (!desc || desc.length < 8) {
        const dictHit = findInDictionary(cleanTerm);
        if (dictHit) desc = dictHit.desc;
      }
      if (!desc || desc.length < 8) return;

      const key = normalizeTermKey(cleanTerm);
      if (!pairsMap.has(key)) {
        pairsMap.set(key, {
          term: cleanTerm,
          desc,
          wasOriginalCorrect: Boolean(wasOriginalCorrect),
          source
        });
      } else {
        const existing = pairsMap.get(key);
        if (desc.length > existing.desc.length && existing.desc.length < 25) {
          existing.desc = desc;
        }
        if (wasOriginalCorrect) existing.wasOriginalCorrect = true;
      }
    }

    // 選択肢ブロック内の解析
    for (const block of choiceBlocks) {
      let body = block.rawBody;
      let isOrigCorrect = explicitCorrectSymbol ? block.symbol === explicitCorrectSymbol : false;

      if (/^(?:正しい|適切|正解|○|〇)(?:です|な記述です|な説明です)?[。．、\s]*/.test(body)) {
        isOrigCorrect = true;
        body = body.replace(/^(?:正しい|適切|正解|○|〇)(?:です|な記述です|な説明です)?[。．、\s]*/, '').trim();
      } else if (/^(?:誤り|不適切|不正解|×|✕)(?:です)?[。．、\s]*/.test(body)) {
        isOrigCorrect = false;
        body = body.replace(/^(?:誤り|不適切|不正解|×|✕)(?:です)?[。．、\s]*/, '').trim();
      }

      // パターンA: 「〇〇の説明です。〜」「〇〇に関する記述です。〜」
      const refMatch = body.match(
        /^「?([^「」。．、\n]{2,34}?)」?\s*(?:の説明|に関する記述|の記述|についての説明|についての記述|のこと|の意味|の特徴)(?:です|である|になります|を指します)?[。．、\s]*(.*)$/
      );
      if (refMatch && isValidTermCandidate(refMatch[1])) {
        addPair(refMatch[1], refMatch[2], isOrigCorrect, 'choice_ref');
        continue;
      }

      // パターンB: 「〇〇とは、〜」「〇〇は、〜」
      const defMatch = body.match(/^「?([^「」。．、\n]{2,34}?)」?\s*(?:とは|というのは|は)[、，\s]*(.+)$/);
      if (defMatch && isValidTermCandidate(defMatch[1])) {
        addPair(defMatch[1], defMatch[2], isOrigCorrect, 'choice_def');
        continue;
      }

      if (body.length >= 15) {
        statements.push({
          symbol: block.symbol,
          text: body,
          wasOriginalCorrect: isOrigCorrect
        });
      }
    }

    // 2. 地の文（および選択肢内の補足文）から定義文を抽出
    const allSentences = normalized
      .split(/[。．\n]+/)
      .map(s => s.trim())
      .filter(s => s.length >= 12);

    const connectorPrefixRe = /^(?:[・●■▪\-*\s]*|[アイウエA-D①②③④][：:．.、\s]*)*(?:正しい|適切|誤り|不適切)?[。．、\s]*(?:なお|また|一方|これに対し|ちなみに|ここで|特に|さらに)?[、，\s]*/;

    for (const rawSentence of allSentences) {
      const sentence = rawSentence.replace(connectorPrefixRe, '').trim();

      // (1) 「〇〇とは、〜」
      const m1 = sentence.match(/^「?([^「」。．、\n]{2,34}?)」?\s*(?:とは|というのは)[、，\s]*(.+)$/);
      if (m1 && isValidTermCandidate(m1[1])) {
        addPair(m1[1], m1[2], false, 'prose_towa');
        continue;
      }

      // (2) 「〇〇は、〜手法／技術／こと／現象 等」
      const m2 = sentence.match(
        /^「?([^「」。．、\n]{2,34}?)」?\s*は[、，\s]*(.+?(?:こと|もの|手法|技術|考え方|仕組み|現象|作業|プロセス|システム|データベース|データ基盤|情報|攻撃|攻撃手法|テスト|テスト手法|認証|方式|指標|戦略|モデル|契約|原則|概念|状態|サービス|活動|組織|体制|枠組み|アプローチ|マルウェア|問題)(?:です|である|を指します|を指す|をいいます|をいう)?)$/
      );
      if (m2 && isValidTermCandidate(m2[1])) {
        addPair(m2[1], m2[2], false, 'prose_ha');
        continue;
      }

      // (3) 用語：説明 形式
      const m3 = sentence.match(/^「?([^「」：:。．、\n]{2,30}?)」?\s*[：:]\s*(.+)$/);
      if (m3 && !/^[アイウエA-D①②③④1-4]$/.test(m3[1].trim()) && isValidTermCandidate(m3[1])) {
        addPair(m3[1], m3[2], false, 'prose_colon');
      }
    }

    // 3. 文中に登場する内蔵辞書キーワードの検出（連体修飾「〜するRAG（検索拡張生成）の導入」等も拾う）
    const dict = (global.IPassData && global.IPassData.TERM_DICTIONARY) || [];
    const mentionedDictEntries = [];
    const lowerText = normalized.toLowerCase();

    for (const entry of dict) {
      const names = [entry.term, ...(entry.aliases || [])];
      const matchedName = names.find(n => {
        if (!n || n.length < 2) return false;
        if (/^[A-Za-z0-9\-]+$/.test(n)) {
          const re = new RegExp('(?<![A-Za-z0-9])' + escapeRegExp(n) + '(?![A-Za-z0-9])', 'i');
          return re.test(normalized);
        }
        return lowerText.includes(n.toLowerCase());
      });
      if (matchedName) {
        mentionedDictEntries.push({ entry, matchedName });
        // まだ抽出ペアに無ければ、文中登場キーワードとして補完ペア候補に追加
        const key = normalizeTermKey(entry.term);
        const aliasHit = Array.from(pairsMap.keys()).some(k =>
          names.map(normalizeTermKey).includes(k)
        );
        if (!pairsMap.has(key) && !aliasHit) {
          pairsMap.set(key, {
            term: entry.term,
            desc: entry.desc,
            wasOriginalCorrect: false,
            source: 'dict_mention'
          });
        }
      }
    }

    return {
      pairs: Array.from(pairsMap.values()),
      statements,
      allSentences,
      mentionedDictEntries
    };
  }

  /**
   * 同じ分野・タグからダミー選択肢用の辞書エントリを取得する
   */
  function getDistractorPool(category, tags, excludeTerms) {
    const dict = (global.IPassData && global.IPassData.TERM_DICTIONARY) || [];
    const excludedKeys = new Set();
    for (const t of excludeTerms || []) {
      getTermVariants(t).forEach(v => excludedKeys.add(normalizeTermKey(v)));
    }

    const candidates = dict.filter(item => {
      const keys = [item.term, ...(item.aliases || [])].map(normalizeTermKey);
      return !keys.some(k => excludedKeys.has(k));
    });

    // 同タグ > 同分野 > 他分野 の優先度でスコア付けしつつランダム性を持たせる
    const scored = candidates.map(item => {
      let score = Math.random() * 1.5;
      if (item.category === category) score += 5;
      if ((item.tags || []).some(t => (tags || []).includes(t))) score += 4;
      return { item, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.map(s => ({
      term: s.item.term,
      desc: s.item.desc,
      wasOriginalCorrect: false,
      source: 'dict_fallback'
    }));
  }

  /**
   * 選択肢をシャッフルして { choices, answerIndex } を構築
   */
  function buildShuffledChoices(correctText, distractorTexts) {
    const uniqueDistractors = [];
    const seen = new Set([correctText.trim()]);
    for (const d of distractorTexts) {
      const trimmed = (d || '').trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        uniqueDistractors.push(trimmed);
      }
      if (uniqueDistractors.length === 3) break;
    }

    const tagged = [
      { text: correctText.trim(), isCorrect: true },
      ...uniqueDistractors.map(t => ({ text: t, isCorrect: false }))
    ];
    const shuffled = shuffleArray(tagged);
    return {
      choices: shuffled.map(x => x.text),
      answerIndex: shuffled.findIndex(x => x.isCorrect)
    };
  }

  /**
   * パターン1：【誤答選択肢の逆転出題（脇役用語スポットライト型）】
   * 元の解説で不正解側・補足側だった用語をあえて主役にして適切な説明を選ばせる
   */
  function createSpotlightQuestion(pairs, pool) {
    if (pairs.length === 0) return null;

    // 元の正解ではない用語（誤答選択肢の解説や補足用語）を最優先でターゲットにする
    const nonOriginal = pairs.filter(p => !p.wasOriginalCorrect && p.source !== 'dict_fallback');
    const target = nonOriginal.length > 0 ? nonOriginal[0] : pairs[0];

    const otherPairs = [
      ...pairs.filter(p => normalizeTermKey(p.term) !== normalizeTermKey(target.term)),
      ...pool
    ];

    // 他の選択肢の説明文にもターゲット用語が混ざらないようマスクし、重複を除外
    const distractorItems = [];
    const usedTerms = new Set([normalizeTermKey(target.term)]);
    for (const p of otherPairs) {
      const k = normalizeTermKey(p.term);
      if (usedTerms.has(k)) continue;
      usedTerms.add(k);
      distractorItems.push({
        term: p.term,
        desc: maskTermInText(p.desc, p.term, 'この対象')
      });
      if (distractorItems.length === 3) break;
    }

    if (distractorItems.length < 3) return null;

    const correctText = maskTermInText(target.desc, target.term, 'この対象');
    const { choices, answerIndex } = buildShuffledChoices(
      correctText,
      distractorItems.map(d => d.desc)
    );
    if (choices.length < 4) return null;

    const distractorNotes = distractorItems.map(
      d => `・「${d.term}」の説明：${d.desc.slice(0, 34)}${d.desc.length > 34 ? '…' : ''}`
    );

    return {
      patternType: 'spotlight',
      patternLabel: '逆手変換①：別選択肢の用語を主役化',
      question: `次のうち、「${target.term}」に関する記述として、最も適切なものはどれか。`,
      choices,
      answerIndex,
      generatedExplanation:
        `【解説のポイント】元の解説に登場した「${target.term}」に焦点を当て直した問題です。\n` +
        `・正解（「${target.term}」）：${correctText}\n` +
        distractorNotes.join('\n')
    };
  }

  /**
   * パターン2：【逆引き定義 → 用語当て型】
   * 説明文を問題文として提示し、該当する用語名を4択で選ばせる
   */
  function createReverseTermQuestion(pairs, pool) {
    if (pairs.length === 0) return null;

    // パターン1と別の用語があれば2番目以降を優先してバリエーションを広げる
    const nonOriginal = pairs.filter(p => !p.wasOriginalCorrect);
    let target = pairs[0];
    if (nonOriginal.length >= 2) {
      target = nonOriginal[1];
    } else if (pairs.length >= 2) {
      target = pairs[1];
    }

    const otherPairs = [
      ...pairs.filter(p => normalizeTermKey(p.term) !== normalizeTermKey(target.term)),
      ...pool
    ];

    const distractorPairs = [];
    const usedTerms = new Set([normalizeTermKey(target.term)]);
    for (const p of otherPairs) {
      const k = normalizeTermKey(p.term);
      if (usedTerms.has(k)) continue;
      usedTerms.add(k);
      distractorPairs.push(p);
      if (distractorPairs.length === 3) break;
    }

    if (distractorPairs.length < 3) return null;

    const maskedDesc = maskTermInText(target.desc, target.term, '〇〇');
    const { choices, answerIndex } = buildShuffledChoices(
      target.term,
      distractorPairs.map(d => d.term)
    );
    if (choices.length < 4) return null;

    const expLines = [
      `・「${target.term}」（正解）：${target.desc}`,
      ...distractorPairs.map(d => `・「${d.term}」：${d.desc}`)
    ];

    return {
      patternType: 'reverse_term',
      patternLabel: '逆手変換②：定義文から用語を逆引き',
      question: `次の記述に該当する用語として、最も適切なものはどれか。\n\n「${maskedDesc}」`,
      choices,
      answerIndex,
      generatedExplanation:
        `【解説のポイント】定義文から正確な用語名を導き出す逆引き問題です。\n` +
        expLines.join('\n')
    };
  }

  /**
   * パターン3：【ひっかけ誤文判定型（不適切な組み合わせを選ばせる）】
   * 3つは「用語＋正しい説明」のままにし、1つだけ別の用語の説明にすり替えて「不適切なもの」を問う
   */
  function createMismatchTrapQuestion(pairs, pool) {
    const combined = [];
    const seen = new Set();
    for (const p of [...pairs, ...pool]) {
      const k = normalizeTermKey(p.term);
      if (!seen.has(k) && p.desc && p.desc.length >= 10) {
        seen.add(k);
        combined.push(p);
      }
      if (combined.length >= 6) break;
    }

    if (combined.length < 5) return null;

    // 3つの正しいペア（解説由来を優先）＋ 1つの偽装対象用語 ＋ 1つのすり替え元説明
    const truePairs = [combined[0], combined[1], combined[2]];
    const fakeSubject = combined[3]; // 表示される用語名
    const swappedSource = combined[4]; // すり替えて使う別用語の説明

    const formatOption = (termName, descText) => {
      const cleaned = maskTermInText(descText, termName, 'それ').replace(/[。．]+$/, '');
      return `「${termName}」とは、${cleaned}である。`;
    };

    const wrongStatement = formatOption(
      fakeSubject.term,
      maskTermInText(swappedSource.desc, swappedSource.term, '対象')
    );
    const trueStatements = truePairs.map(p => formatOption(p.term, p.desc));

    const { choices, answerIndex } = buildShuffledChoices(wrongStatement, trueStatements);
    if (choices.length < 4) return null;

    return {
      patternType: 'mismatch_trap',
      patternLabel: '逆手変換③：すり替え誤文を見抜く（「不適切」選択）',
      question: '次の用語と説明の組合せのうち、記述として【不適切なもの】はどれか。',
      choices,
      answerIndex,
      generatedExplanation:
        `【解説のポイント】「適切なもの」ではなく【不適切なもの】を選ぶひっかけ対策問題です。\n` +
        `・不適切な記述（正解）：「${fakeSubject.term}」の選択肢（書かれている説明文は「${swappedSource.term}」に関するものです）。\n` +
        `・本来の「${fakeSubject.term}」：${fakeSubject.desc}\n` +
        `・その他の3つの選択肢は、それぞれの用語の正しい説明です。`
    };
  }

  /**
   * パターン4：【重要キーワード穴埋め型（[ a ]・[ b ] 組合せ または 単一空欄）】
   * 文章構造を活かし、文脈の中でキーワードを正しく当てはめられるかを問う
   */
  function createClozeQuestion(rawText, parsed, pool) {
    const normalized = (rawText || '')
      .replace(/\r\n?/g, '\n')
      .replace(/^(?:正解|解答|答え)[：:\s　]*[アイウエA-D①②③④][。．\s]*$/gim, '')
      .trim();

    // 解説文中に実際に登場する用語リストを収集（長い用語優先）
    const candidateTerms = [];
    const seenKeys = new Set();

    for (const p of parsed.pairs) {
      for (const v of getTermVariants(p.term)) {
        if (v.length >= 2 && normalized.includes(v) && !seenKeys.has(normalizeTermKey(v))) {
          seenKeys.add(normalizeTermKey(v));
          candidateTerms.push({ display: v, canonical: p.term, desc: p.desc });
          break;
        }
      }
    }

    for (const m of parsed.mentionedDictEntries) {
      if (!seenKeys.has(normalizeTermKey(m.matchedName))) {
        seenKeys.add(normalizeTermKey(m.matchedName));
        candidateTerms.push({
          display: m.matchedName,
          canonical: m.entry.term,
          desc: m.entry.desc
        });
      }
    }

    // カタカナ専門語（4文字以上）や英略語（3文字以上）も補助候補として抽出
    const extraMatches = normalized.match(/[ァ-ヶー]{4,18}|[A-Z]{3,10}/g) || [];
    for (const token of extraMatches) {
      if (!seenKeys.has(normalizeTermKey(token)) && isValidTermCandidate(token)) {
        seenKeys.add(normalizeTermKey(token));
        candidateTerms.push({ display: token, canonical: token, desc: '' });
      }
    }

    if (candidateTerms.length === 0) return null;

    // 選択肢記号や「正しい。」「誤り。」を除いたクリーンな文を作る
    const cleanSentences = normalized
      .split(/\n+/)
      .map(line =>
        line
          .replace(/^[・●■▪\-*\s]*[アイウエA-D①②③④](?:\s*[：:．.、)\）]\s*|\s+)/, '')
          .replace(/^(?:正しい|適切|正解|誤り|不適切|不正解)(?:です|な記述です|な説明です)?[。．、\s]*/, '')
          .trim()
      )
      .filter(line => line.length >= 20);

    const joinedCleanText = cleanSentences.join('\n');

    // 2語以上のキーワードが含まれる段落または連続文を探し、[ a ]・[ b ] 組合せ問題を作る
    if (candidateTerms.length >= 2 && joinedCleanText.length >= 25) {
      // 出現位置順に並べる
      const hitsInText = candidateTerms
        .map(ct => ({ ...ct, pos: joinedCleanText.indexOf(ct.display) }))
        .filter(ct => ct.pos >= 0)
        .sort((a, b) => a.pos - b.pos);

      // 重なり合わない2つの用語を選択
      let termA = null;
      let termB = null;
      for (let i = 0; i < hitsInText.length; i++) {
        for (let j = i + 1; j < hitsInText.length; j++) {
          const a = hitsInText[i];
          const b = hitsInText[j];
          if (
            b.pos >= a.pos + a.display.length + 3 &&
            b.pos - a.pos < 220 &&
            normalizeTermKey(a.canonical) !== normalizeTermKey(b.canonical)
          ) {
            termA = a;
            termB = b;
            break;
          }
        }
        if (termA && termB) break;
      }

      if (termA && termB) {
        // 該当箇所を含む文だけを抽出
        const targetSentences = joinedCleanText
          .split(/(?<=[。．])\s*|\n+/)
          .filter(s => s.includes(termA.display) || s.includes(termB.display))
          .slice(0, 2)
          .join(' ');

        if (targetSentences.includes(termA.display) && targetSentences.includes(termB.display)) {
          let clozePassage = targetSentences;
          clozePassage = maskTermInText(clozePassage, termA.canonical, '【　a　】');
          clozePassage = maskTermInText(clozePassage, termB.canonical, '【　b　】');
          // 万一 canonical マスクで display が残った場合も置換
          clozePassage = clozePassage
            .replace(new RegExp(escapeRegExp(termA.display), 'g'), '【　a　】')
            .replace(new RegExp(escapeRegExp(termB.display), 'g'), '【　b　】');

          // ダミー語句の選定（同テキスト内の他用語 or 同分野辞書）
          const otherTerms = [
            ...hitsInText
              .filter(
                h =>
                  normalizeTermKey(h.canonical) !== normalizeTermKey(termA.canonical) &&
                  normalizeTermKey(h.canonical) !== normalizeTermKey(termB.canonical)
              )
              .map(h => h.display),
            ...pool.map(p => p.term)
          ];

          const altA = otherTerms[0] || termB.display;
          const altB = otherTerms[1] || termA.display;

          const formatPair = (a, b) => `a：${a}　／　b：${b}`;
          const correctChoice = formatPair(termA.display, termB.display);
          const distractors = [
            formatPair(termA.display, altB),
            formatPair(altA, termB.display),
            formatPair(altA, altB)
          ];

          const { choices, answerIndex } = buildShuffledChoices(correctChoice, distractors);
          if (choices.length === 4) {
            return {
              patternType: 'cloze_pair',
              patternLabel: '逆手変換④：重要キーワード2箇所の組合せ穴埋め',
              question:
                `次の文章の空欄【　a　】・【　b　】に入れる語句の組合せとして、最も適切なものはどれか。\n\n` +
                `「${clozePassage}」`,
              choices,
              answerIndex,
              generatedExplanation:
                `【解説のポイント】解説文の文脈と用語のつながりを押さえる穴埋め問題です。\n` +
                `・空欄【 a 】：「${termA.display}」${termA.desc ? '（' + termA.desc + '）' : ''}\n` +
                `・空欄【 b 】：「${termB.display}」${termB.desc ? '（' + termB.desc + '）' : ''}`
            };
          }
        }
      }
    }

    // 単一空欄フォールバック
    const primary = candidateTerms[0];
    const targetSentence =
      cleanSentences.find(s => s.includes(primary.display)) || normalized.slice(0, 160);
    const clozeSingle = targetSentence.replace(
      new RegExp(escapeRegExp(primary.display), 'g'),
      '【　ａ　】'
    );
    const distractors = [
      ...candidateTerms.slice(1).map(c => c.display),
      ...pool.map(p => p.term)
    ];
    const { choices, answerIndex } = buildShuffledChoices(primary.display, distractors);
    if (choices.length < 4) return null;

    return {
      patternType: 'cloze_single',
      patternLabel: '逆手変換④：重要キーワード穴埋め',
      question: `次の文章の空欄【　ａ　】に入れる語句として、最も適切なものはどれか。\n\n「${clozeSingle}」`,
      choices,
      answerIndex,
      generatedExplanation:
        `【解説のポイント】空欄【 ａ 】には「${primary.display}」が入ります。\n` +
        (primary.desc ? `「${primary.canonical}」は、${primary.desc}を指します。` : '')
    };
  }

  /**
   * メインエントリ：解説テキストから複数パターンの4択問題候補を生成する
   */
  function generateFromExplanation(rawText) {
    const trimmed = (rawText || '').trim();
    if (trimmed.length < 15) {
      return {
        error: '解説文が短すぎます。過去問の解説文（目安：20文字以上）を貼り付けてください。',
        candidates: [],
        suggestedCategory: 'technology',
        suggestedTags: ['DX・データマネジメント'],
        extractedCount: 0
      };
    }

    const { category, tags } = inferCategoryAndTags(trimmed);
    const parsed = parseExplanation(trimmed);
    const pool = getDistractorPool(
      category,
      tags,
      parsed.pairs.map(p => p.term)
    );

    const candidates = [];

    const q1 = createSpotlightQuestion(parsed.pairs, pool);
    if (q1) candidates.push(q1);

    const q2 = createReverseTermQuestion(parsed.pairs, pool);
    if (q2) candidates.push(q2);

    const q3 = createMismatchTrapQuestion(parsed.pairs, pool);
    if (q3) candidates.push(q3);

    const q4 = createClozeQuestion(trimmed, parsed, pool);
    if (q4) candidates.push(q4);

    if (candidates.length === 0) {
      return {
        error: '解説文から問題を作成できるキーワードを抽出できませんでした。用語や説明が含まれる解説文をお試しください。',
        candidates: [],
        suggestedCategory: category,
        suggestedTags: tags,
        extractedCount: 0
      };
    }

    return {
      error: null,
      candidates,
      suggestedCategory: category,
      suggestedTags: tags,
      extractedCount: parsed.pairs.length,
      extractedTerms: parsed.pairs.map(p => p.term)
    };
  }

  global.QuestionGenerator = {
    generateFromExplanation,
    inferCategoryAndTags,
    parseExplanation
  };
})(window);
