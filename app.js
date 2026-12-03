/**
 * app.js
 * iパス 逆手作問スタジオ メインアプリケーション制御
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'ipass_2027_study_app_v1';
  const THEME_KEY = 'ipass_2027_theme';
  const CHOICE_LABELS = ['ア', 'イ', 'ウ', 'エ'];

  // アプリ状態
  let state = {
    version: 1,
    updatedAt: null,
    customTags: [],
    questions: []
  };

  // 問題作成タブの一時状態
  let draftState = {
    sourceExplanation: '',
    selectedCategory: 'technology',
    selectedTags: ['DX・データマネジメント'],
    candidates: []
  };

  // 演習セッション状態
  let quizSession = {
    active: false,
    answeredCurrent: false,
    queue: [], // { questionObj, shuffledChoices: [{ text, origIndex }], correctShuffledIndex }
    currentIndex: 0,
    results: [] // { questionId, isCorrect }
  };

  // ==================== ユーティリティ ====================
  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function generateId() {
    return 'q_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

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

  function formatDateTime(iso) {
    if (!iso) return '未保存';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '不明';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function showToast(message, type) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type || 'success'}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3200);
  }

  function getCategoryMeta(catId) {
    return (
      window.IPassData.CATEGORIES.find(c => c.id === catId) ||
      window.IPassData.CATEGORIES[1]
    );
  }

  function getAllAvailableTags() {
    const presetNames = window.IPassData.PRESET_TAGS.map(t => t.id);
    const merged = new Set([...presetNames, ...(state.customTags || [])]);
    for (const q of state.questions) {
      (q.tags || []).forEach(t => merged.add(t));
    }
    return Array.from(merged);
  }

  // 問題の正答統計・弱点判定
  function getQuestionStats(q) {
    const history = Array.isArray(q.history) ? q.history : [];
    const attempts = history.length;
    const correctCount = history.filter(h => h.correct).length;
    const accuracy = attempts > 0 ? Math.round((correctCount / attempts) * 100) : null;
    const lastAttempt = attempts > 0 ? history[attempts - 1] : null;
    const isWeak =
      attempts > 0 && (!lastAttempt.correct || correctCount / attempts <= 0.6);
    const isMastered = attempts >= 2 && correctCount / attempts >= 0.8 && lastAttempt.correct;

    return { attempts, correctCount, accuracy, lastAttempt, isWeak, isMastered };
  }

  // ==================== ストレージ読み書き ====================
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.questions)) {
          state = {
            version: 1,
            updatedAt: parsed.updatedAt || null,
            customTags: Array.isArray(parsed.customTags) ? parsed.customTags : [],
            questions: parsed.questions
          };
        }
      }
    } catch (err) {
      console.error('localStorage load failed:', err);
    }

    // テーマ復元
    try {
      const savedTheme = localStorage.getItem(THEME_KEY);
      if (savedTheme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
    } catch (_) {
      // ignore
    }
  }

  function saveState() {
    state.updatedAt = new Date().toISOString();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      showToast('ブラウザ保存容量の上限に達した可能性があります。JSON書き出しを実行してください。', 'error');
      console.error('localStorage save failed:', err);
    }
    refreshGlobalCounters();
  }

  function refreshGlobalCounters() {
    const total = state.questions.length;
    const weakCount = state.questions.filter(q => getQuestionStats(q).isWeak).length;

    document.getElementById('header-total-count').textContent = String(total);
    document.getElementById('header-weak-count').textContent = String(weakCount);

    // データ管理タブの数値も同期
    document.getElementById('data-question-count').textContent = String(total);
    document.getElementById('data-last-saved').textContent = formatDateTime(state.updatedAt);
    try {
      const raw = localStorage.getItem(STORAGE_KEY) || '';
      const kb = (new Blob([raw]).size / 1024).toFixed(1);
      document.getElementById('data-storage-size').textContent = `${kb} KB`;
    } catch (_) {
      document.getElementById('data-storage-size').textContent = '-';
    }

    populateFilterDropdowns();
  }

  // ==================== タブ切り替え ====================
  function switchTab(tabId) {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === `panel-${tabId}`);
    });

    if (tabId === 'quiz') {
      refreshQuizSetupView();
    } else if (tabId === 'list') {
      renderAnalyticsAndList();
    } else if (tabId === 'data') {
      refreshGlobalCounters();
    }
  }

  // ==================== タブ1：問題作成 ====================
  function initCreateTab() {
    // お試し解説チップの生成
    const sampleContainer = document.getElementById('sample-buttons');
    sampleContainer.innerHTML = '';
    window.IPassData.SAMPLE_EXPLANATIONS.forEach((sample, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-chip';
      btn.textContent = sample.title;
      btn.addEventListener('click', () => {
        document.getElementById('explanation-input').value = sample.text;
        handleGenerateFromInput();
        showToast(`「${sample.title}」から逆手問題を生成しました`);
      });
      if (idx < 4) sampleContainer.appendChild(btn);
    });

    document.getElementById('btn-generate').addEventListener('click', handleGenerateFromInput);
    document.getElementById('btn-manual-create').addEventListener('click', handleManualCreate);
    document.getElementById('btn-clear-input').addEventListener('click', () => {
      document.getElementById('explanation-input').value = '';
      document.getElementById('generated-section').classList.add('hidden');
    });

    document.getElementById('btn-add-custom-tag').addEventListener('click', addCustomTagFromInput);
    document.getElementById('custom-tag-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addCustomTagFromInput();
      }
    });

    document.getElementById('btn-save-selected').addEventListener('click', saveCheckedCandidates);
  }

  function renderCreateTaxonomyControls() {
    // 分野ラジオカード
    const catGroup = document.getElementById('create-category-group');
    catGroup.innerHTML = '';
    window.IPassData.CATEGORIES.forEach(cat => {
      const label = document.createElement('label');
      const isSelected = draftState.selectedCategory === cat.id;
      label.className = `cat-option ${isSelected ? 'selected' : ''}`;
      label.innerHTML = `
        <input type="radio" name="create-cat" value="${escapeHtml(cat.id)}" ${isSelected ? 'checked' : ''}>
        <div>
          <span class="cat-option-title">${escapeHtml(cat.label)}</span>
          <span class="cat-option-desc">${escapeHtml(cat.description)}</span>
        </div>
      `;
      label.querySelector('input').addEventListener('change', () => {
        draftState.selectedCategory = cat.id;
        renderCreateTaxonomyControls();
      });
      catGroup.appendChild(label);
    });

    // 重要タグトグル
    const tagGroup = document.getElementById('create-tags-group');
    tagGroup.innerHTML = '';
    const prioritySet = new Set(
      window.IPassData.PRESET_TAGS.filter(t => t.priority).map(t => t.id)
    );
    getAllAvailableTags().forEach(tagName => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = draftState.selectedTags.includes(tagName);
      const isPriority = prioritySet.has(tagName);
      btn.className = `tag-toggle ${isPriority ? 'priority' : ''} ${isSelected ? 'selected' : ''}`;
      btn.textContent = `${isPriority ? '★ ' : ''}${tagName}`;
      btn.addEventListener('click', () => {
        if (draftState.selectedTags.includes(tagName)) {
          draftState.selectedTags = draftState.selectedTags.filter(t => t !== tagName);
        } else {
          draftState.selectedTags.push(tagName);
        }
        renderCreateTaxonomyControls();
      });
      tagGroup.appendChild(btn);
    });
  }

  function addCustomTagFromInput() {
    const input = document.getElementById('custom-tag-input');
    const val = (input.value || '').trim();
    if (!val) return;
    if (!getAllAvailableTags().includes(val)) {
      state.customTags.push(val);
      saveState();
    }
    if (!draftState.selectedTags.includes(val)) {
      draftState.selectedTags.push(val);
    }
    input.value = '';
    renderCreateTaxonomyControls();
    showToast(`タグ「${val}」を追加しました`);
  }

  function handleGenerateFromInput() {
    const rawText = document.getElementById('explanation-input').value;
    const result = window.QuestionGenerator.generateFromExplanation(rawText);

    if (result.error) {
      showToast(result.error, 'error');
      return;
    }

    draftState.sourceExplanation = rawText.trim();
    draftState.selectedCategory = result.suggestedCategory;
    draftState.selectedTags = result.suggestedTags.slice();
    draftState.candidates = result.candidates.map((c, idx) => ({
      ...c,
      checked: idx === 0 // 1問目を初期チェック状態にする（複数チェックも自由）
    }));

    const banner = document.getElementById('extraction-banner');
    const termPreview = (result.extractedTerms || []).slice(0, 6).join('、');
    banner.innerHTML =
      `✅ 解説文から <strong>${result.extractedCount}個</strong> の用語・定義を解析し、` +
      `丸暗記を防ぐ <strong>${result.candidates.length}パターン</strong> の4択問題を生成しました。` +
      (termPreview ? `<br><span class="text-muted">検出キーワード：${escapeHtml(termPreview)}</span>` : '');

    renderCreateTaxonomyControls();
    renderCandidateCards();

    const section = document.getElementById('generated-section');
    section.classList.remove('hidden');
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleManualCreate() {
    const rawText = document.getElementById('explanation-input').value.trim();
    draftState.sourceExplanation = rawText || '（手動作成された問題）';
    draftState.candidates = [
      {
        patternType: 'manual',
        patternLabel: '手動作成フォーム',
        question: '',
        choices: ['', '', '', ''],
        answerIndex: 0,
        generatedExplanation: '',
        checked: true
      }
    ];
    document.getElementById('extraction-banner').innerHTML =
      '✏️ 空の作問フォームを用意しました。問題文・選択肢・正解を入力して保存してください。';
    renderCreateTaxonomyControls();
    renderCandidateCards();
    const section = document.getElementById('generated-section');
    section.classList.remove('hidden');
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderCandidateCards() {
    const container = document.getElementById('candidates-container');
    container.innerHTML = '';

    draftState.candidates.forEach((cand, cIdx) => {
      const card = document.createElement('div');
      card.className = `candidate-card ${cand.checked ? 'checked' : ''}`;
      card.dataset.index = String(cIdx);

      const choicesHtml = [0, 1, 2, 3]
        .map(optIdx => {
          const isAns = cand.answerIndex === optIdx;
          return `
            <div class="choice-edit-row ${isAns ? 'is-answer' : ''}" data-opt-row="${optIdx}">
              <label class="choice-radio-label">
                <input
                  type="radio"
                  name="cand-ans-${cIdx}"
                  value="${optIdx}"
                  ${isAns ? 'checked' : ''}
                >
                ${CHOICE_LABELS[optIdx]}${isAns ? ' (正)' : ''}
              </label>
              <input
                type="text"
                class="input-sm cand-choice-input"
                data-opt-idx="${optIdx}"
                value="${escapeHtml(cand.choices[optIdx] || '')}"
                placeholder="選択肢${CHOICE_LABELS[optIdx]}を入力"
              >
            </div>
          `;
        })
        .join('');

      card.innerHTML = `
        <div class="candidate-top">
          <label class="candidate-check-label">
            <input type="checkbox" class="cand-check" ${cand.checked ? 'checked' : ''}>
            候補 ${cIdx + 1} を保存対象にする
          </label>
          <span class="pattern-badge">${escapeHtml(cand.patternLabel)}</span>
        </div>

        <div class="form-group">
          <label class="form-label">問題文（直接編集できます）</label>
          <textarea class="textarea-md cand-question-input" rows="3" placeholder="問題文を入力">${escapeHtml(cand.question)}</textarea>
        </div>

        <div class="form-group">
          <label class="form-label">4択の選択肢（ラジオボタンで正解を指定）</label>
          <div class="candidate-choices-grid">${choicesHtml}</div>
        </div>

        <div class="form-group">
          <label class="form-label">この問題の解説ポイント</label>
          <textarea class="textarea-md cand-exp-input" rows="3" placeholder="解答後に表示する解説メモ">${escapeHtml(cand.generatedExplanation || '')}</textarea>
        </div>

        <div class="action-row" style="justify-content: flex-end; margin-top: 8px;">
          <button type="button" class="btn btn-sm btn-outline btn-save-single">
            📥 この1問だけ保存
          </button>
        </div>
      `;

      // イベント同期
      const checkEl = card.querySelector('.cand-check');
      checkEl.addEventListener('change', () => {
        cand.checked = checkEl.checked;
        card.classList.toggle('checked', cand.checked);
      });

      const qInput = card.querySelector('.cand-question-input');
      qInput.addEventListener('input', () => {
        cand.question = qInput.value;
      });

      const expInput = card.querySelector('.cand-exp-input');
      expInput.addEventListener('input', () => {
        cand.generatedExplanation = expInput.value;
      });

      card.querySelectorAll('.cand-choice-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = Number(inp.dataset.optIdx);
          cand.choices[idx] = inp.value;
        });
      });

      card.querySelectorAll(`input[name="cand-ans-${cIdx}"]`).forEach(radio => {
        radio.addEventListener('change', () => {
          cand.answerIndex = Number(radio.value);
          renderCandidateCards();
        });
      });

      card.querySelector('.btn-save-single').addEventListener('click', () => {
        saveSpecificCandidates([cand]);
      });

      container.appendChild(card);
    });
  }

  function validateCandidate(cand) {
    if (!cand.question || !cand.question.trim()) {
      return '問題文が空の候補があります。';
    }
    const filledChoices = (cand.choices || []).map(c => (c || '').trim());
    if (filledChoices.length !== 4 || filledChoices.some(c => !c)) {
      return '4つの選択肢をすべて入力してください。';
    }
    return null;
  }

  function saveSpecificCandidates(candsToSave) {
    if (!candsToSave || candsToSave.length === 0) {
      showToast('保存する問題候補にチェックを入れてください。', 'error');
      return;
    }

    for (const c of candsToSave) {
      const err = validateCandidate(c);
      if (err) {
        showToast(err, 'error');
        return;
      }
    }

    const now = new Date().toISOString();
    let addedCount = 0;

    for (const c of candsToSave) {
      const newQuestion = {
        id: generateId(),
        category: draftState.selectedCategory,
        tags: draftState.selectedTags.slice(),
        patternLabel: c.patternLabel || 'カスタム問題',
        question: c.question.trim(),
        choices: c.choices.map(ch => ch.trim()),
        answerIndex: Number(c.answerIndex) || 0,
        generatedExplanation: (c.generatedExplanation || '').trim(),
        sourceExplanation: draftState.sourceExplanation || '',
        createdAt: now,
        history: []
      };
      state.questions.unshift(newQuestion);
      addedCount++;
    }

    saveState();
    showToast(`${addedCount}問を問題バンクに保存しました！`);
  }

  function saveCheckedCandidates() {
    const checked = draftState.candidates.filter(c => c.checked);
    saveSpecificCandidates(checked);
  }

  // ==================== 共通ドロップダウン更新 ====================
  function populateFilterDropdowns() {
    const catSelectIds = ['quiz-filter-category', 'list-filter-category', 'edit-q-category'];
    catSelectIds.forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value;
      const isEdit = id === 'edit-q-category';
      sel.innerHTML = isEdit ? '' : '<option value="all">すべての分野</option>';
      window.IPassData.CATEGORIES.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.label;
        sel.appendChild(opt);
      });
      if (Array.from(sel.options).some(o => o.value === prev)) {
        sel.value = prev;
      }
    });

    const tagSelectIds = ['quiz-filter-tag', 'list-filter-tag'];
    const allTags = getAllAvailableTags();
    tagSelectIds.forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = '<option value="all">すべてのタグ</option>';
      allTags.forEach(tag => {
        const opt = document.createElement('option');
        opt.value = tag;
        opt.textContent = tag;
        sel.appendChild(opt);
      });
      if (Array.from(sel.options).some(o => o.value === prev)) {
        sel.value = prev;
      }
    });
  }

  // ==================== タブ2：演習・弱点復習 ====================
  function initQuizTab() {
    document.querySelectorAll('input[name="quiz-mode"]').forEach(radio => {
      radio.addEventListener('change', () => {
        document.querySelectorAll('#quiz-mode-group .mode-card').forEach(card => {
          card.classList.toggle('active', card.querySelector('input').checked);
        });
        updateQuizMatchingCount();
      });
    });

    document.getElementById('quiz-filter-category').addEventListener('change', updateQuizMatchingCount);
    document.getElementById('quiz-filter-tag').addEventListener('change', updateQuizMatchingCount);

    document.getElementById('btn-start-quiz').addEventListener('click', () => startQuizSession());
    document.getElementById('btn-quit-quiz').addEventListener('click', () => {
      quizSession.active = false;
      refreshQuizSetupView();
    });
    document.getElementById('btn-next-question').addEventListener('click', advanceQuizQuestion);
    document.getElementById('btn-back-to-setup').addEventListener('click', refreshQuizSetupView);

    document.getElementById('btn-retry-wrong').addEventListener('click', () => {
      const wrongIds = quizSession.results.filter(r => !r.isCorrect).map(r => r.questionId);
      const wrongQuestions = state.questions.filter(q => wrongIds.includes(q.id));
      if (wrongQuestions.length > 0) {
        startQuizSession(wrongQuestions);
      }
    });

    document.getElementById('btn-goto-create').addEventListener('click', () => switchTab('create'));
    document.getElementById('btn-load-starter').addEventListener('click', () => {
      addSampleQuestionPack();
      refreshQuizSetupView();
    });

    // キーボードショートカット（1〜4で選択、Enterで次へ）
    document.addEventListener('keydown', e => {
      if (!quizSession.active) return;
      const activeTag = document.activeElement && document.activeElement.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;
      if (!document.getElementById('panel-quiz').classList.contains('active')) return;

      if (!quizSession.answeredCurrent && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        handleAnswerChoice(Number(e.key) - 1);
      } else if (quizSession.answeredCurrent && e.key === 'Enter') {
        e.preventDefault();
        advanceQuizQuestion();
      }
    });
  }

  function getFilteredQuizPool() {
    const modeEl = document.querySelector('input[name="quiz-mode"]:checked');
    const mode = modeEl ? modeEl.value : 'random';
    const catFilter = document.getElementById('quiz-filter-category').value;
    const tagFilter = document.getElementById('quiz-filter-tag').value;

    return state.questions.filter(q => {
      if (catFilter !== 'all' && q.category !== catFilter) return false;
      if (tagFilter !== 'all' && !(q.tags || []).includes(tagFilter)) return false;

      const stats = getQuestionStats(q);
      if (mode === 'weak') return stats.isWeak;
      if (mode === 'unanswered') return stats.attempts === 0;
      return true;
    });
  }

  function updateQuizMatchingCount() {
    const pool = getFilteredQuizPool();
    document.getElementById('quiz-matching-count').textContent = String(pool.length);
    document.getElementById('btn-start-quiz').disabled = pool.length === 0;
  }

  function refreshQuizSetupView() {
    quizSession.active = false;
    document.getElementById('quiz-setup-view').classList.remove('hidden');
    document.getElementById('quiz-play-view').classList.add('hidden');
    document.getElementById('quiz-result-view').classList.add('hidden');

    const hasQuestions = state.questions.length > 0;
    document.getElementById('quiz-empty-notice').classList.toggle('hidden', hasQuestions);
    document.getElementById('quiz-config-body').classList.toggle('hidden', !hasQuestions);

    if (hasQuestions) {
      updateQuizMatchingCount();
    }
  }

  function startQuizSession(explicitQuestions) {
    let pool = explicitQuestions ? explicitQuestions.slice() : getFilteredQuizPool();
    if (pool.length === 0) {
      showToast('条件に一致する問題がありません。', 'error');
      return;
    }

    pool = shuffleArray(pool);
    if (!explicitQuestions) {
      const countVal = document.getElementById('quiz-count-select').value;
      if (countVal !== 'all') {
        pool = pool.slice(0, Number(countVal));
      }
    }

    quizSession = {
      active: true,
      answeredCurrent: false,
      currentIndex: 0,
      results: [],
      queue: pool.map(q => {
        const indexedChoices = q.choices.map((text, origIndex) => ({ text, origIndex }));
        const shuffled = shuffleArray(indexedChoices);
        const correctShuffledIndex = shuffled.findIndex(c => c.origIndex === q.answerIndex);
        return {
          questionObj: q,
          shuffledChoices: shuffled,
          correctShuffledIndex
        };
      })
    };

    document.getElementById('quiz-setup-view').classList.add('hidden');
    document.getElementById('quiz-result-view').classList.add('hidden');
    document.getElementById('quiz-play-view').classList.remove('hidden');

    renderCurrentQuizQuestion();
  }

  function renderCurrentQuizQuestion() {
    quizSession.answeredCurrent = false;
    const total = quizSession.queue.length;
    const idx = quizSession.currentIndex;
    const currentItem = quizSession.queue[idx];
    const q = currentItem.questionObj;
    const stats = getQuestionStats(q);
    const catMeta = getCategoryMeta(q.category);

    document.getElementById('quiz-progress-label').textContent = `第 ${idx + 1} / ${total} 問`;
    const correctSoFar = quizSession.results.filter(r => r.isCorrect).length;
    document.getElementById('quiz-live-score').textContent = `正解 ${correctSoFar}`;
    document.getElementById('quiz-progress-bar').style.width = `${Math.round((idx / total) * 100)}%`;

    // バッジ表示
    const badgesEl = document.getElementById('quiz-question-badges');
    badgesEl.innerHTML =
      `<span class="cat-badge ${catMeta.badgeClass}">${escapeHtml(catMeta.label)}</span>` +
      (q.tags || []).map(t => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join('');

    // 過去履歴ピル
    const histPill = document.getElementById('quiz-question-history-pill');
    if (stats.attempts === 0) {
      histPill.textContent = '🆕 初挑戦';
    } else {
      const recentMarks = q.history
        .slice(-5)
        .map(h => (h.correct ? '○' : '×'))
        .join('→');
      histPill.textContent = `過去履歴: ${recentMarks}（正答率 ${stats.accuracy}%）`;
    }

    document.getElementById('quiz-question-text').textContent = q.question;

    // 4択ボタン描画
    const choicesList = document.getElementById('quiz-choices-list');
    choicesList.innerHTML = '';
    currentItem.shuffledChoices.forEach((choice, sIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-choice-btn';
      btn.innerHTML = `
        <span class="choice-symbol">${CHOICE_LABELS[sIdx]}</span>
        <span>${escapeHtml(choice.text)}</span>
      `;
      btn.addEventListener('click', () => handleAnswerChoice(sIdx));
      choicesList.appendChild(btn);
    });

    document.getElementById('quiz-feedback-panel').classList.add('hidden');
  }

  function handleAnswerChoice(selectedShuffledIdx) {
    if (quizSession.answeredCurrent) return;
    quizSession.answeredCurrent = true;

    const currentItem = quizSession.queue[quizSession.currentIndex];
    const q = currentItem.questionObj;
    const isCorrect = selectedShuffledIdx === currentItem.correctShuffledIndex;

    // 選択肢ボタンのハイライトと無効化
    const buttons = document.querySelectorAll('#quiz-choices-list .quiz-choice-btn');
    buttons.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === currentItem.correctShuffledIndex) {
        btn.classList.add('correct');
      } else if (idx === selectedShuffledIdx && !isCorrect) {
        btn.classList.add('wrong');
      }
    });

    // 学習履歴へ記録して即保存
    if (!Array.isArray(q.history)) q.history = [];
    q.history.push({
      timestamp: new Date().toISOString(),
      correct: isCorrect
    });
    quizSession.results.push({
      questionId: q.id,
      isCorrect
    });
    saveState();

    // スコア更新
    const correctSoFar = quizSession.results.filter(r => r.isCorrect).length;
    document.getElementById('quiz-live-score').textContent = `正解 ${correctSoFar}`;

    // 解説＆正誤履歴フィードバックの表示
    const verdict = document.getElementById('quiz-verdict-banner');
    verdict.className = `verdict-banner ${isCorrect ? 'is-correct' : 'is-wrong'}`;
    verdict.textContent = isCorrect
      ? `⭕ 正解です！（正解：${CHOICE_LABELS[currentItem.correctShuffledIndex]}）`
      : `❌ 不正解… 正解は「${CHOICE_LABELS[currentItem.correctShuffledIndex]}」です`;

    // 注意：保存時の解説は作成時のア〜エ記号を含む場合があるため、現在の正解選択肢も明示
    const correctChoiceText = currentItem.shuffledChoices[currentItem.correctShuffledIndex].text;
    const genExpText = q.generatedExplanation
      ? `【正解の記述】${correctChoiceText}\n\n${q.generatedExplanation}`
      : `【正解の記述】${correctChoiceText}`;

    document.getElementById('quiz-gen-explanation').textContent = genExpText;
    document.getElementById('quiz-orig-explanation').textContent =
      q.sourceExplanation || '（元の解説文の記録はありません）';

    // 正誤履歴ドット表示
    const updatedStats = getQuestionStats(q);
    const histRow = document.getElementById('quiz-history-log');
    const dotsHtml = q.history
      .slice(-10)
      .map(
        h => `<span class="hist-dot ${h.correct ? 'ok' : 'ng'}">${h.correct ? '○' : '×'}</span>`
      )
      .join('');
    histRow.innerHTML =
      `${dotsHtml} <span style="margin-left:8px;">通算：<strong>${updatedStats.attempts}回中 ${updatedStats.correctCount}回正解（${updatedStats.accuracy}%）</strong></span>`;

    const nextBtn = document.getElementById('btn-next-question');
    nextBtn.textContent =
      quizSession.currentIndex + 1 < quizSession.queue.length
        ? '次の問題へ →'
        : '演習結果を見る →';

    const feedbackPanel = document.getElementById('quiz-feedback-panel');
    feedbackPanel.classList.remove('hidden');
    feedbackPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function advanceQuizQuestion() {
    if (quizSession.currentIndex + 1 < quizSession.queue.length) {
      quizSession.currentIndex++;
      renderCurrentQuizQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      renderQuizResultSummary();
    }
  }

  function renderQuizResultSummary() {
    quizSession.active = false;
    document.getElementById('quiz-progress-bar').style.width = '100%';
    document.getElementById('quiz-play-view').classList.add('hidden');
    document.getElementById('quiz-result-view').classList.remove('hidden');

    const total = quizSession.results.length;
    const correct = quizSession.results.filter(r => r.isCorrect).length;
    const rate = total > 0 ? Math.round((correct / total) * 100) : 0;

    document.getElementById('result-rate-number').textContent = `${rate}%`;
    document.getElementById('result-score-detail').textContent = `${total}問中 ${correct}問正解`;

    const reviewList = document.getElementById('result-review-list');
    reviewList.innerHTML = '';
    quizSession.results.forEach((res, idx) => {
      const q = state.questions.find(item => item.id === res.questionId);
      if (!q) return;
      const catMeta = getCategoryMeta(q.category);
      const row = document.createElement('div');
      row.className = 'result-item';
      const snippet = q.question.replace(/\s+/g, ' ').slice(0, 58);
      row.innerHTML = `
        <span class="hist-dot ${res.isCorrect ? 'ok' : 'ng'}">${res.isCorrect ? '○' : '×'}</span>
        <span class="cat-badge ${catMeta.badgeClass}">${escapeHtml(catMeta.label)}</span>
        <span>問${idx + 1}：${escapeHtml(snippet)}${q.question.length > 58 ? '…' : ''}</span>
      `;
      reviewList.appendChild(row);
    });

    const wrongCount = total - correct;
    const retryBtn = document.getElementById('btn-retry-wrong');
    retryBtn.classList.toggle('hidden', wrongCount === 0);
    if (wrongCount > 0) {
      retryBtn.textContent = `🔥 今回間違えた ${wrongCount} 問だけ再挑戦`;
    }
  }

  // ==================== タブ3：問題一覧・分析 ====================
  function initListTab() {
    ['list-search-input', 'list-filter-category', 'list-filter-tag', 'list-filter-status'].forEach(
      id => {
        const el = document.getElementById(id);
        el.addEventListener('input', renderSavedQuestionsList);
        el.addEventListener('change', renderSavedQuestionsList);
      }
    );

    // 編集モーダルイベント
    document.getElementById('btn-close-modal').addEventListener('click', closeEditModal);
    document.getElementById('btn-cancel-edit').addEventListener('click', closeEditModal);
    document.getElementById('btn-save-edit').addEventListener('click', saveEditedQuestion);
    document.getElementById('edit-modal').addEventListener('click', e => {
      if (e.target.id === 'edit-modal') closeEditModal();
    });
  }

  function renderAnalyticsAndList() {
    const totalQ = state.questions.length;
    let totalAttempts = 0;
    let totalCorrect = 0;
    let weakCount = 0;

    state.questions.forEach(q => {
      const s = getQuestionStats(q);
      totalAttempts += s.attempts;
      totalCorrect += s.correctCount;
      if (s.isWeak) weakCount++;
    });

    document.getElementById('stat-total-questions').textContent = String(totalQ);
    document.getElementById('stat-total-attempts').textContent = String(totalAttempts);
    document.getElementById('stat-overall-accuracy').textContent =
      totalAttempts > 0 ? `${Math.round((totalCorrect / totalAttempts) * 100)}%` : '-';
    document.getElementById('stat-weak-questions').textContent = String(weakCount);

    // 3分野別習熟度バー
    const masteryContainer = document.getElementById('category-mastery-bars');
    masteryContainer.innerHTML = '';
    window.IPassData.CATEGORIES.forEach(cat => {
      const catQuestions = state.questions.filter(q => q.category === cat.id);
      let cAttempts = 0;
      let cCorrect = 0;
      catQuestions.forEach(q => {
        const s = getQuestionStats(q);
        cAttempts += s.attempts;
        cCorrect += s.correctCount;
      });
      const rate = cAttempts > 0 ? Math.round((cCorrect / cAttempts) * 100) : 0;

      const row = document.createElement('div');
      row.className = 'mastery-row';
      row.innerHTML = `
        <div><span class="cat-badge ${cat.badgeClass}">${escapeHtml(cat.label)}</span></div>
        <div class="mastery-bar-bg">
          <div class="mastery-bar-fill ${cat.id}" style="width: ${rate}%"></div>
        </div>
        <div class="mastery-meta">
          ${catQuestions.length}問 ／ ${cAttempts > 0 ? `正答率 ${rate}%` : '未解答'}
        </div>
      `;
      masteryContainer.appendChild(row);
    });

    renderSavedQuestionsList();
  }

  function renderSavedQuestionsList() {
    const container = document.getElementById('saved-questions-list');
    const query = (document.getElementById('list-search-input').value || '').trim().toLowerCase();
    const catFilter = document.getElementById('list-filter-category').value;
    const tagFilter = document.getElementById('list-filter-tag').value;
    const statusFilter = document.getElementById('list-filter-status').value;

    const filtered = state.questions.filter(q => {
      if (catFilter !== 'all' && q.category !== catFilter) return false;
      if (tagFilter !== 'all' && !(q.tags || []).includes(tagFilter)) return false;

      const s = getQuestionStats(q);
      if (statusFilter === 'weak' && !s.isWeak) return false;
      if (statusFilter === 'unanswered' && s.attempts > 0) return false;
      if (statusFilter === 'mastered' && !s.isMastered) return false;

      if (query) {
        const haystack = [
          q.question,
          ...(q.choices || []),
          q.generatedExplanation || '',
          q.sourceExplanation || '',
          ...(q.tags || [])
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });

    document.getElementById('filtered-list-count').textContent = `${filtered.length}件表示`;

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p class="empty-title">該当する問題がありません</p>
          <p class="empty-desc">検索条件を変更するか、「問題作成」タブから新しい問題を登録してください。</p>
        </div>
      `;
      return;
    }

    container.innerHTML = '';
    filtered.forEach(q => {
      const catMeta = getCategoryMeta(q.category);
      const stats = getQuestionStats(q);
      const card = document.createElement('div');
      card.className = 'q-item-card';

      const choicesLis = (q.choices || [])
        .map(
          (c, idx) =>
            `<li class="${idx === q.answerIndex ? 'is-correct' : ''}">${CHOICE_LABELS[idx]}：${escapeHtml(c)}</li>`
        )
        .join('');

      const historyDots =
        stats.attempts === 0
          ? '<span class="text-muted">未解答</span>'
          : q.history
              .slice(-6)
              .map(
                h =>
                  `<span class="hist-dot ${h.correct ? 'ok' : 'ng'}">${h.correct ? '○' : '×'}</span>`
              )
              .join('') +
            ` <span class="text-muted">(${stats.correctCount}/${stats.attempts} 正答率${stats.accuracy}%)</span>`;

      card.innerHTML = `
        <div class="q-item-top">
          <div class="badge-group">
            <span class="cat-badge ${catMeta.badgeClass}">${escapeHtml(catMeta.label)}</span>
            ${(q.tags || []).map(t => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join('')}
            ${stats.isWeak ? '<span class="cat-badge cat-security">🔥 要復習</span>' : ''}
          </div>
          <span class="text-muted">${formatDateTime(q.createdAt)}</span>
        </div>

        <div class="q-item-question">${escapeHtml(q.question)}</div>
        <ul class="q-item-choices">${choicesLis}</ul>

        <details class="q-details-toggle">
          <summary>解説と出典テキストを表示</summary>
          <div class="q-details-body"><strong>【問題解説】</strong>\n${escapeHtml(q.generatedExplanation || 'なし')}\n\n<strong>【元の解説文】</strong>\n${escapeHtml(q.sourceExplanation || 'なし')}</div>
        </details>

        <div class="q-item-footer">
          <div class="history-log-row">${historyDots}</div>
          <div class="action-row" style="margin-top: 0;">
            <button type="button" class="btn btn-sm btn-outline btn-edit-q">編集</button>
            <button type="button" class="btn btn-sm btn-ghost btn-reset-q-hist">履歴リセット</button>
            <button type="button" class="btn btn-sm btn-ghost btn-delete-q" style="color: var(--danger);">削除</button>
          </div>
        </div>
      `;

      card.querySelector('.btn-edit-q').addEventListener('click', () => openEditModal(q.id));
      card.querySelector('.btn-reset-q-hist').addEventListener('click', () => {
        q.history = [];
        saveState();
        renderAnalyticsAndList();
        showToast('この問題の正誤履歴をリセットしました');
      });
      card.querySelector('.btn-delete-q').addEventListener('click', () => {
        if (window.confirm('この問題を削除してもよろしいですか？')) {
          state.questions = state.questions.filter(item => item.id !== q.id);
          saveState();
          renderAnalyticsAndList();
          showToast('問題を削除しました');
        }
      });

      container.appendChild(card);
    });
  }

  // ==================== 問題編集モーダル ====================
  let editingSelectedTags = [];

  function openEditModal(questionId) {
    const q = state.questions.find(item => item.id === questionId);
    if (!q) return;

    populateFilterDropdowns();
    document.getElementById('edit-q-id').value = q.id;
    document.getElementById('edit-q-category').value = q.category;
    document.getElementById('edit-q-text').value = q.question;
    document.getElementById('edit-q-gen-exp').value = q.generatedExplanation || '';
    document.getElementById('edit-q-orig-exp').value = q.sourceExplanation || '';

    editingSelectedTags = (q.tags || []).slice();
    renderEditModalTags();

    const choicesStack = document.getElementById('edit-q-choices');
    choicesStack.innerHTML = '';
    [0, 1, 2, 3].forEach(idx => {
      const row = document.createElement('div');
      row.className = 'choice-edit-row';
      row.innerHTML = `
        <label class="choice-radio-label">
          <input type="radio" name="edit-q-ans" value="${idx}" ${q.answerIndex === idx ? 'checked' : ''}>
          ${CHOICE_LABELS[idx]}
        </label>
        <input type="text" class="input-sm edit-choice-input" value="${escapeHtml(q.choices[idx] || '')}">
      `;
      choicesStack.appendChild(row);
    });

    document.getElementById('edit-modal').classList.remove('hidden');
  }

  function renderEditModalTags() {
    const container = document.getElementById('edit-q-tags');
    container.innerHTML = '';
    getAllAvailableTags().forEach(tag => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const selected = editingSelectedTags.includes(tag);
      btn.className = `tag-toggle ${selected ? 'selected' : ''}`;
      btn.textContent = tag;
      btn.addEventListener('click', () => {
        if (editingSelectedTags.includes(tag)) {
          editingSelectedTags = editingSelectedTags.filter(t => t !== tag);
        } else {
          editingSelectedTags.push(tag);
        }
        renderEditModalTags();
      });
      container.appendChild(btn);
    });
  }

  function closeEditModal() {
    document.getElementById('edit-modal').classList.add('hidden');
  }

  function saveEditedQuestion() {
    const id = document.getElementById('edit-q-id').value;
    const q = state.questions.find(item => item.id === id);
    if (!q) return;

    const newText = document.getElementById('edit-q-text').value.trim();
    const newChoices = Array.from(
      document.querySelectorAll('#edit-q-choices .edit-choice-input')
    ).map(el => el.value.trim());
    const ansEl = document.querySelector('input[name="edit-q-ans"]:checked');
    const newAnsIdx = ansEl ? Number(ansEl.value) : 0;

    if (!newText || newChoices.some(c => !c)) {
      showToast('問題文と4つの選択肢をすべて入力してください。', 'error');
      return;
    }

    q.category = document.getElementById('edit-q-category').value;
    q.tags = editingSelectedTags.slice();
    q.question = newText;
    q.choices = newChoices;
    q.answerIndex = newAnsIdx;
    q.generatedExplanation = document.getElementById('edit-q-gen-exp').value.trim();
    q.sourceExplanation = document.getElementById('edit-q-orig-exp').value.trim();

    saveState();
    closeEditModal();
    renderAnalyticsAndList();
    showToast('問題の変更を保存しました');
  }

  // ==================== タブ4：データ保存・JSON入出力・サンプル投入 ====================
  function initDataTab() {
    document.getElementById('btn-export-json').addEventListener('click', exportBackupJson);
    document.getElementById('btn-import-json').addEventListener('click', importBackupJson);

    document.getElementById('btn-add-sample-pack').addEventListener('click', addSampleQuestionPack);

    document.getElementById('btn-reset-all-history').addEventListener('click', () => {
      if (state.questions.length === 0) return;
      if (window.confirm('登録済みの問題は残したまま、すべての正誤履歴をリセットしますか？')) {
        state.questions.forEach(q => {
          q.history = [];
        });
        saveState();
        showToast('すべての正誤履歴をリセットしました');
      }
    });

    document.getElementById('btn-clear-all-data').addEventListener('click', () => {
      if (
        window.confirm(
          '【注意】保存されているすべての問題と学習履歴を完全に削除します。よろしいですか？'
        )
      ) {
        state = {
          version: 1,
          updatedAt: null,
          customTags: [],
          questions: []
        };
        saveState();
        showToast('全データを初期化しました');
      }
    });
  }

  function exportBackupJson() {
    const payload = {
      appName: 'ipass-2027-study-app',
      version: 1,
      exportedAt: new Date().toISOString(),
      customTags: state.customTags,
      questions: state.questions
    };

    const jsonStr = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const fileName = `ipass-2027-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;

    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    showToast(`JSONファイル（${fileName}）を書き出しました`);
  }

  function importBackupJson() {
    const fileInput = document.getElementById('input-import-file');
    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      showToast('読み込むJSONファイルを選択してください。', 'error');
      return;
    }

    const modeEl = document.querySelector('input[name="import-mode"]:checked');
    const mode = modeEl ? modeEl.value : 'merge';

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const incomingQuestions = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.questions)
          ? parsed.questions
          : null;

        if (!incomingQuestions) {
          showToast('有効な問題データが見つかりませんでした。', 'error');
          return;
        }

        // 基本バリデーション＆正規化
        const validQuestions = incomingQuestions
          .filter(
            q =>
              q &&
              typeof q.question === 'string' &&
              Array.isArray(q.choices) &&
              q.choices.length === 4
          )
          .map(q => ({
            id: q.id || generateId(),
            category: ['business', 'technology', 'security_ethics'].includes(q.category)
              ? q.category
              : 'technology',
            tags: Array.isArray(q.tags) ? q.tags : [],
            patternLabel: q.patternLabel || 'インポート問題',
            question: q.question,
            choices: q.choices.slice(0, 4).map(String),
            answerIndex:
              Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex <= 3
                ? q.answerIndex
                : 0,
            generatedExplanation: q.generatedExplanation || '',
            sourceExplanation: q.sourceExplanation || '',
            createdAt: q.createdAt || new Date().toISOString(),
            history: Array.isArray(q.history) ? q.history : []
          }));

        const incomingTags = Array.isArray(parsed.customTags) ? parsed.customTags : [];

        if (mode === 'overwrite') {
          state.questions = validQuestions;
          state.customTags = incomingTags;
        } else {
          // マージ：ID一致は上書き更新、新規IDは追加
          const existingMap = new Map(state.questions.map(q => [q.id, q]));
          validQuestions.forEach(q => {
            existingMap.set(q.id, q);
          });
          state.questions = Array.from(existingMap.values());
          state.customTags = Array.from(new Set([...state.customTags, ...incomingTags]));
        }

        saveState();
        fileInput.value = '';
        showToast(`${validQuestions.length}件の問題データを読み込みました！`);
      } catch (err) {
        console.error(err);
        showToast('JSONファイルの解析に失敗しました。ファイル形式を確認してください。', 'error');
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  // 2027年度新制度を体験できる初期サンプル問題セット（6問）
  function addSampleQuestionPack() {
    const starterPack = [
      {
        id: 'starter_2027_biz_1',
        category: 'business',
        tags: ['DX・データマネジメント', 'DXマインド・変革'],
        patternLabel: 'サンプル：別選択肢の用語を主役化',
        question: '次のうち、「アンラーニング（学習棄却）」に関する記述として、最も適切なものはどれか。',
        choices: [
          '環境変化に適応するため、これまで培った既存の知識や固定観念を意識的に手放し、新しい価値観や手法を取り入れること',
          '紙の書類やアナログの物理データをデジタルデータに変換し、特定の作業を電子化すること',
          '新しい技術やアイデアの実現可能性を、本格導入の前に小規模な試行によって検証すること',
          '顧客に価値を提供できる最小限の機能だけを実装した製品を早期に市場投入し、反応を見て改善すること'
        ],
        answerIndex: 0,
        generatedExplanation:
          'DX推進で求められるマインド・スタンスの重要用語です。他の選択肢はそれぞれ「デジタイゼーション」「PoC（概念実証）」「MVP」の説明です。',
        sourceExplanation:
          'DXで求められる変革マインドとして、リスキリング（新しいスキルの学び直し）と並び、過去の成功体験や固定観念を手放すアンラーニング（学習棄却）が重視されています。'
      },
      {
        id: 'starter_2027_biz_2',
        category: 'business',
        tags: ['DXマインド・変革', '開発・プロジェクト管理'],
        patternLabel: 'サンプル：定義文から用語を逆引き',
        question:
          '次の記述に該当する用語として、最も適切なものはどれか。\n\n「デジタル技術を活用して個別の業務プロセス全体を効率化・自動化し、付加価値を高めること」',
        choices: [
          'デジタイゼーション',
          'デジタライゼーション',
          'DX（デジタルトランスフォーメーション）',
          'オープンイノベーション'
        ],
        answerIndex: 1,
        generatedExplanation:
          'アナログ情報の電子化が「デジタイゼーション」、個別業務プロセスのデジタル化が「デジタライゼーション」、ビジネスモデルや企業文化までの変革が「DX」です。',
        sourceExplanation:
          '経済産業省のDXレポート等では、デジタイゼーション・デジタライゼーション・DXの3段階を明確に区別しています。'
      },
      {
        id: 'starter_2027_tech_1',
        category: 'technology',
        tags: ['DX・データマネジメント', 'データ品質・基盤'],
        patternLabel: 'サンプル：すり替え誤文を見抜く',
        question: '次のデータマネジメント関連用語と説明の組合せのうち、記述として【不適切なもの】はどれか。',
        choices: [
          '「データクレンジング」とは、データの重複や誤記、表記ゆれなどを検出し、修正・統一してデータ品質を高める作業である。',
          '「メタデータ」とは、データの作成日時・作成者・項目定義など、データそのものについて説明する属性データのことである。',
          '「データレイク」とは、基幹系データを特定の部門向けに集計・加工して切り出した小規模データベースのことである。',
          '「データガバナンス」とは、組織全体でデータを適切に管理・利活用するための方針や権限・責任体制を定めて統制することである。'
        ],
        answerIndex: 2,
        generatedExplanation:
          '「特定の部門や目的向けに切り出したデータベース」は「データマート」の説明です。「データレイク」は構造化・非構造化データを未加工の生のまま一元格納するデータ基盤を指します。',
        sourceExplanation:
          '2027年度新制度のテクノロジ分野では、AI利活用の土台となるデータマネジメント（データ品質・メタデータ・データ基盤の使い分け）が重視されます。'
      },
      {
        id: 'starter_2027_tech_2',
        category: 'technology',
        tags: ['AI利活用・倫理', '生成AI・ガバナンス'],
        patternLabel: 'サンプル：重要キーワード2箇所の組合せ穴埋め',
        question:
          '次の文章の空欄【　a　】・【　b　】に入れる語句の組合せとして、最も適切なものはどれか。\n\n「大規模言語モデルが事実に基づかない誤情報を出力する【　a　】への対策として、社内文書など信頼できる外部データベースを検索して回答生成に反映させる【　b　】の導入が有効である。」',
        choices: [
          'a：ハルシネーション　／　b：RAG（検索拡張生成）',
          'a：ハルシネーション　／　b：ディープフェイク',
          'a：プロンプトインジェクション　／　b：RAG（検索拡張生成）',
          'a：プロンプトインジェクション　／　b：ディープフェイク'
        ],
        answerIndex: 0,
        generatedExplanation:
          '生成AIがもっともらしい嘘を出力する現象を「ハルシネーション」と呼び、外部の信頼できる知識源を検索して根拠を与える「RAG（検索拡張生成）」が代表的な技術対策です。',
        sourceExplanation:
          '生成AIの仕組みと限界（ハルシネーション）および実務導入時の技術的アプローチ（RAG、ファインチューニング）の対比は頻出テーマです。'
      },
      {
        id: 'starter_2027_sec_1',
        category: 'security_ethics',
        tags: ['AI利活用・倫理', '生成AI・ガバナンス'],
        patternLabel: 'サンプル：別選択肢の用語を主役化',
        question: '次のうち、「アルゴリズムバイアス」に関する記述として、最も適切なものはどれか。',
        choices: [
          '学習データの偏りや設計上の要因により、AIの予測・判断結果が特定の属性に対して不公平な偏りを持ってしまう問題',
          'AIによる自動判断のプロセスに人間の確認・監督を組み込み、安全性や倫理性を担保する仕組み',
          '悪意のある指示文を入力して生成AIの制限を回避させ、機密情報の漏洩や意図しない動作を引き起こす攻撃',
          'AIがなぜその判断に至ったかの根拠や推論過程を、人間が理解できる形で提示する技術'
        ],
        answerIndex: 0,
        generatedExplanation:
          '他の選択肢はそれぞれ「Human-in-the-Loop」「プロンプトインジェクション」「説明可能なAI（XAI）」に関する記述です。',
        sourceExplanation:
          '2027年度新制度の「セキュリティ・倫理」分野では、AI倫理（公平性・透明性・アカウンタビリティ・アルゴリズムバイアス対策）が重点化されています。'
      },
      {
        id: 'starter_2027_sec_2',
        category: 'security_ethics',
        tags: ['法務・コンプライアンス', 'DX・データマネジメント'],
        patternLabel: 'サンプル：定義文から用語を逆引き',
        question:
          '次の記述に該当する個人情報保護法上の区分として、最も適切なものはどれか。\n\n「氏名等を削除・置換して他の情報と照合しない限り特定の個人を識別できないように加工した情報であり、事業者内部での統計・AI分析などの利活用を目的として設けられたもの」',
        choices: ['仮名加工情報', '匿名加工情報', '要配慮個人情報', '営業秘密'],
        answerIndex: 0,
        generatedExplanation:
          '内部分析目的でのデータ利活用を促進するのが「仮名加工情報」、復元不能に加工し一定の公表義務のもと本人同意なしで第三者提供も可能なのが「匿名加工情報」です。',
        sourceExplanation:
          'データ利活用とプライバシー保護の両立において、「仮名加工情報」と「匿名加工情報」の要件・第三者提供可否の違いは最重要ポイントです。'
      }
    ];

    const existingIds = new Set(state.questions.map(q => q.id));
    let added = 0;
    const now = new Date().toISOString();

    starterPack.forEach(item => {
      if (!existingIds.has(item.id)) {
        state.questions.push({
          ...item,
          createdAt: now,
          history: []
        });
        added++;
      }
    });

    if (added === 0) {
      showToast('サンプル問題（6問）はすでにすべて登録されています。');
    } else {
      saveState();
      showToast(`2027年度新制度対応のサンプル問題を ${added} 問追加しました！`);
    }
  }

  // ==================== 初期化 ====================
  function initApp() {
    loadState();

    // タブイベント登録
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // ダークモード切替
    document.getElementById('btn-theme-toggle').addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (isDark) {
        document.documentElement.removeAttribute('data-theme');
        try {
          localStorage.setItem(THEME_KEY, 'light');
        } catch (_) {}
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
        try {
          localStorage.setItem(THEME_KEY, 'dark');
        } catch (_) {}
      }
    });

    initCreateTab();
    initQuizTab();
    initListTab();
    initDataTab();

    renderCreateTaxonomyControls();
    refreshGlobalCounters();
  }

  document.addEventListener('DOMContentLoaded', initApp);
})();
