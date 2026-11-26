// Экраны и взаимодействие со страницей.
// Логика теста лежит в quiz.js, хранение данных в storage.js.

let words = [];        // весь словарь
let settings = null;   // настройки теста
let session = null;    // текущий тест
let question = null;   // текущий вопрос: { word, type }
let answered = false;  // результат по текущему вопросу уже записан?
let revealed = false;  // правильный ответ уже показан?

const SPECIAL_CHARS = "äöüßÄÖÜ";

function $(id) {
  return document.getElementById(id);
}

// ---------- Экраны ----------

function showScreen(name) {
  cancelSpeech(); // при смене экрана озвучка прекращается
  document.querySelectorAll(".screen").forEach(el => {
    el.hidden = el.id !== "screen-" + name;
  });
  window.scrollTo(0, 0);
}

// ---------- Загрузка ----------

async function loadWords() {
  const response = await fetch("words.json");
  words = await response.json();
}

function getTopics() {
  const map = new Map();
  for (const w of words) {
    map.set(w.topic, (map.get(w.topic) || 0) + 1);
  }
  return [...map].map(([name, count]) => ({ name, count }));
}

function makeSettings() {
  const allTopics = getTopics().map(t => t.name);
  const defaults = { topics: allTopics, count: 25, type: "text-to-ru" };
  const saved = loadSettings();
  if (!saved) return defaults;

  const result = { ...defaults, ...saved };
  result.topics = result.topics.filter(t => allTopics.includes(t));
  if (result.topics.length === 0) result.topics = allTopics;
  if (!COUNT_OPTIONS.includes(result.count)) result.count = defaults.count;
  const typeOk = result.type === "mixed" || isTypeEnabled(result.type);
  if (!typeOk) result.type = defaults.type;
  return result;
}

// ---------- Настройка теста ----------

function makeOption(kind, name, value, text, checked, disabled) {
  const label = document.createElement("label");
  label.className = "option" + (disabled ? " disabled" : "");
  const input = document.createElement("input");
  input.type = kind;
  input.name = name;
  input.value = value;
  input.checked = checked;
  input.disabled = disabled;
  label.append(input, " " + text);
  return { label, input };
}

function renderSetup() {
  // темы
  const topicsBox = $("topics");
  topicsBox.replaceChildren();
  const sum = summarizeStats(loadStats(), words);
  const rows = getTopics().map((t, i) => {
    const st = sum.byTopic.get(t.name) || { right: 0, wrong: 0, touched: 0 };
    return { t, i, st, total: st.right + st.wrong };
  });
  // сначала темы с ответами: лучшие проценты сверху, худшие внизу; темы без ответов в конце
  rows.sort((a, b) => {
    if ((a.total > 0) !== (b.total > 0)) return a.total > 0 ? -1 : 1;
    if (a.total === 0) return a.i - b.i;
    return percent(b.st.right, b.total) - percent(a.st.right, a.total) || b.total - a.total;
  });
  for (const { t, st, total } of rows) {
    const label = document.createElement("label");
    label.className = "option topic";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.name = "topic";
    input.value = t.name;
    input.checked = settings.topics.includes(t.name);
    const name = document.createElement("span");
    name.className = "t-name";
    name.textContent = `${t.name} (${st.touched} из ${t.count})`;
    const stat = document.createElement("span");
    stat.className = "t-stat";
    stat.textContent = total === 0 ? "— из 0" : `${percent(st.right, total)}% из ${total}`;
    label.append(input, name, stat);
    input.addEventListener("change", onSetupChange);
    topicsBox.append(label);
  }
  $("topics-summary").textContent = sum.total === 0
    ? `Изучено 0 из ${words.length}, правильно — из 0`
    : `Изучено ${sum.touched} из ${words.length}, правильно ${percent(sum.right, sum.total)}% из ${sum.total}`;

  // количество слов
  const countBox = $("count-options");
  countBox.replaceChildren();
  for (const n of COUNT_OPTIONS) {
    const text = n === 0 ? "Без ограничения" : String(n);
    const { label, input } = makeOption("radio", "count", n, text, settings.count === n, false);
    input.addEventListener("change", onSetupChange);
    countBox.append(label);
  }

  // тип теста
  const typeBox = $("type-options");
  typeBox.replaceChildren();
  for (const key of Object.keys(QUESTION_TYPES)) {
    const t = QUESTION_TYPES[key];
    const enabled = isTypeEnabled(key);
    const text = enabled ? t.label : t.label + " (нужен немецкий голос в браузере)";
    const { label, input } = makeOption("radio", "type", key, text, settings.type === key, !enabled);
    input.addEventListener("change", onSetupChange);
    typeBox.append(label);
  }
  const mixed = makeOption("radio", "type", "mixed", "Смешанный (все типы вперемешку)",
    settings.type === "mixed", false);
  mixed.input.addEventListener("change", onSetupChange);
  typeBox.append(mixed.label);

  syncAllCheckbox();
  updateSetupInfo();
}

function syncAllCheckbox() {
  const boxes = [...document.querySelectorAll("#topics input")];
  const checked = boxes.filter(b => b.checked).length;
  const all = $("all-topics");
  all.checked = checked === boxes.length;
  all.indeterminate = checked > 0 && checked < boxes.length;
}

// Прочитать выбранные значения из формы
function readSetupForm() {
  const topics = [...document.querySelectorAll("#topics input:checked")].map(i => i.value);
  const count = Number(document.querySelector("#count-options input:checked").value);
  const type = document.querySelector("#type-options input:checked").value;
  return { topics, count, type };
}

function updateSetupInfo() {
  const form = readSetupForm();
  const available = words.filter(w => form.topics.includes(w.topic)).length;
  const inTest = form.count > 0 ? Math.min(form.count, available) : available;
  if (available === 0) {
    $("setup-info").textContent = "Выберите хотя бы одну тему.";
  } else if (form.count === 0) {
    $("setup-info").textContent = `Слов в выбранных темах: ${available}. Тест идёт, пока вы не нажмёте «Закончить».`;
  } else {
    $("setup-info").textContent = `Слов в выбранных темах: ${available}. В тесте будет: ${inTest}.`;
  }
  $("btn-start").disabled = available === 0;
}

function onSetupChange() {
  syncAllCheckbox();
  updateSetupInfo();
}

function onAllTopicsChange() {
  const checked = $("all-topics").checked;
  document.querySelectorAll("#topics input").forEach(b => { b.checked = checked; });
  $("all-topics").indeterminate = false;
  updateSetupInfo();
}

// ---------- Тест ----------

function startQuiz() {
  settings = readSetupForm();
  saveSettings(settings);
  session = createSession(words, settings);
  showScreen("quiz");
  showQuestion();
}

function showQuestion() {
  cancelSpeech(); // не договаривать слово или пример от прошлого вопроса
  question = nextQuestion(session);
  if (!question) {
    finishQuiz();
    return;
  }
  answered = false;
  revealed = false;

  const { word, type } = question;
  const toDe = QUESTION_TYPES[type].answerLang === "de";
  const isAudio = type.startsWith("audio");
  const selfCheck = isSelfCheck(type);

  $("progress").textContent = session.settings.count > 0
    ? `Слово ${session.position} из ${session.queue.length}`
    : `Слово ${session.position}`;
  $("topic").textContent = word.topic;
  $("prompt").textContent = isAudio ? "🎧 Послушайте слово" : (toDe ? word.ru : word.de);

  let hint = "";
  if (toDe && word.pos === "сущ.") {
    const hasArticle = /^(der|die|das) /.test(word.de_accept[0]);
    hint = hasArticle
      ? "Существительное: с артиклем и с большой буквы"
      : "Существительное: с большой буквы";
  } else if (selfCheck) {
    hint = "Вспомните перевод и нажмите «Я знаю»";
  }
  $("hint").textContent = hint;

  $("result").textContent = "";
  $("result").className = "";
  $("extra").textContent = "";
  $("example").textContent = "";
  $("reveal").hidden = true;
  $("self-buttons").hidden = false;

  // поле ввода нужно только там, где ответ набирается
  const input = $("answer");
  input.value = "";
  input.readOnly = false;
  input.className = "";
  input.hidden = selfCheck;
  input.placeholder = toDe ? "Ответ по-немецки" : "Перевод по-русски";
  if (!selfCheck) input.focus();

  $("chars").hidden = !toDe;
  $("action").hidden = false;
  $("btn-skip").hidden = false;
  $("action").textContent = selfCheck ? "Я знаю" : "Проверить";

  updateAudioRow();
  // слово звучит сразу: в аудио-вопросах и когда оно показано на экране (DE → РУС)
  if (isAudio || type === "text-to-ru") speakWord(word);
}

// Кнопки озвучки: показываем, когда есть голос и немецкое слово либо видно, либо уже раскрыто
function updateAudioRow() {
  const type = question.type;
  const germanVisible = type === "text-to-ru" || type.startsWith("audio");
  $("audio-row").hidden = !(hasGermanVoice() && (germanVisible || revealed));
  $("btn-play-example").hidden = !revealed;
}

function playWord(rate) {
  speakWord(question.word, rate);
  if (!revealed && !isSelfCheck(question.type)) $("answer").focus();
}

// Записать результат ответа в статистику и в счётчики теста
function registerResult(ok) {
  const { word, type } = question;
  recordAnswer(word.id, type, ok);
  if (ok) {
    session.right += 1;
  } else {
    session.wrong += 1;
    if (!session.mistakes.includes(word)) session.mistakes.push(word);
  }
}

// Дополнительные строки под ответом: слово и множественное число, пример
function detailLines(word, type) {
  const extra = [];
  if (type.startsWith("audio")) extra.push(`${word.de} — ${word.ru}`);
  if (word.pos === "сущ.") {
    if (word.plural) extra.push("Мн. число: die " + word.plural);
    else if (word.plural_only) extra.push("Только во мн. числе");
    else extra.push("Мн. число: нет");
  }
  return {
    extra: extra.join(" · "),
    example: word.example_de + " — " + word.example_ru
  };
}

// ---- Типы с набором ответа: «Проверить»

function checkAnswer() {
  const { word, type } = question;
  const toDe = QUESTION_TYPES[type].answerLang === "de";
  const text = $("answer").value;
  if (text.trim() === "") return;

  const ok = toDe ? isCorrectDe(text, word) : isCorrectRu(text, word);
  showFeedback(ok, false);
}

// Кнопка «Не знаю»: засчитывается как ошибка, сразу показываем правильный ответ
function skipAnswer() {
  if (answered) return;
  showFeedback(false, true);
}

function showFeedback(ok, skipped) {
  const { word, type } = question;
  const toDe = QUESTION_TYPES[type].answerLang === "de";
  registerResult(ok);

  const correct = toDe ? word.de : word.ru;
  if (ok) {
    $("result").textContent = "Верно!";
  } else if (skipped) {
    $("result").textContent = "Правильно: " + correct;
  } else {
    $("result").textContent = "Неверно. Правильно: " + correct;
  }
  $("result").className = ok ? "ok" : "bad";

  // тот же цвет и шрифт на самом поле ответа
  const input = $("answer");
  input.className = skipped ? "" : (ok ? "ok" : "bad");
  input.readOnly = true;
  // при верном ответе по-русски дописываем в поле полный перевод (все варианты)
  if (ok && !toDe && !input.hidden) input.value = word.ru;

  const d = detailLines(word, type);
  $("extra").textContent = d.extra;
  $("example").textContent = d.example;

  answered = true;
  revealed = true;
  updateAudioRow();
  $("chars").hidden = true;
  $("btn-skip").hidden = true;
  $("action").textContent = isLastQuestion(session) ? "Результаты" : "Дальше";
  $("action").focus();

  // автоматическая озвучка
  if (type === "text-to-de") speakLater(word.de_accept[0]);                    // слово (при любом исходе)
  if (isSelfCheck(type) && !ok) speakLater(word.example_de);                   // пример
}

// ---- Типы с самопроверкой: «Я знаю» → ответ → «Правильно» / «Неправильно»

function revealAnswer() {
  const { word, type } = question;
  const d = detailLines(word, type);
  $("reveal-answer").textContent = word.ru;
  $("reveal-extra").textContent = d.extra;
  $("reveal-example").textContent = d.example;
  $("reveal").hidden = false;
  $("action").hidden = true;
  $("btn-skip").hidden = true;
  revealed = true;
  updateAudioRow();
}

// Пользователь сам решает, вспомнил ли он слово; после выбора сразу идём дальше
function chooseSelfCheck(ok) {
  if (answered || !revealed) return;
  registerResult(ok);
  answered = true;

  if (ok) {
    if (isLastQuestion(session)) {
      finishQuiz();
    } else {
      showQuestion();
    }
    return;
  }

  // «Неправильно»: остаёмся на экране, озвучиваем пример и ждём «Дальше»
  $("self-buttons").hidden = true;
  $("action").hidden = false;
  $("action").textContent = isLastQuestion(session) ? "Результаты" : "Дальше";
  $("action").focus();
  speakLater(question.word.example_de);
}

function onQuizSubmit(event) {
  event.preventDefault(); // не перезагружать страницу
  if (answered) {
    if (isLastQuestion(session)) {
      finishQuiz();
    } else {
      showQuestion();
    }
  } else if (isSelfCheck(question.type)) {
    if (!revealed) revealAnswer();
  } else {
    checkAnswer();
  }
}

// Вставить немецкую букву в позицию курсора
function insertChar(ch) {
  const input = $("answer");
  if (input.readOnly) return;
  input.setRangeText(ch, input.selectionStart, input.selectionEnd, "end");
  input.focus();
}

// ---------- Итоги ----------

function finishQuiz() {
  const total = session.right + session.wrong;
  if (total === 0) {
    $("result-summary").textContent = "Вы не ответили ни на один вопрос.";
  } else {
    const percent = Math.round(session.right / total * 100);
    $("result-summary").textContent =
      `Верно: ${session.right} из ${total} (${percent}%).`;
  }

  const list = $("mistakes");
  list.replaceChildren();
  for (const w of session.mistakes) {
    const li = document.createElement("li");
    li.textContent = `${w.de} — ${w.ru}`;
    list.append(li);
  }
  $("mistakes-box").hidden = session.mistakes.length === 0;
  showScreen("result");
  startMistakesAudio();
}

// Список ошибок озвучивается по очереди, текущее слово подсвечивается
let mistakesPlaying = false;

function resetMistakesHighlight() {
  document.querySelectorAll("#mistakes li").forEach(li => li.classList.remove("speaking"));
}

function startMistakesAudio() {
  const button = $("btn-mistakes-audio");
  button.hidden = !hasGermanVoice() || session.mistakes.length === 0;
  mistakesPlaying = false;
  if (button.hidden) return;

  const items = [...$("mistakes").children];
  mistakesPlaying = true;
  button.textContent = "⏹ Остановить";
  speakQueue(session.mistakes.map(w => w.de_accept[0]), {
    onStart: i => items.forEach((li, k) => li.classList.toggle("speaking", k === i)),
    onDone: () => {
      resetMistakesHighlight();
      button.textContent = "🔊 Озвучить ещё раз";
      mistakesPlaying = false;
    }
  });
}

function toggleMistakesAudio() {
  if (mistakesPlaying) {
    cancelSpeech();
    resetMistakesHighlight();
    $("btn-mistakes-audio").textContent = "🔊 Озвучить ещё раз";
    mistakesPlaying = false;
  } else {
    startMistakesAudio();
  }
}

// ---------- Статистика ----------

function percent(right, total) {
  return total === 0 ? 0 : Math.round(right / total * 100);
}

// Сортировка: сначала больший процент верных, при равенстве больше ответов
function sortByPercent(rows) {
  return [...rows].sort((a, b) =>
    b.right / b.total - a.right / a.total || b.total - a.total
  );
}

function addItem(list, text) {
  const li = document.createElement("li");
  li.textContent = text;
  list.append(li);
}

function renderStats() {
  const s = summarizeStats(loadStats(), words);
  $("data-message").textContent = "";

  const summary = $("stats-summary");
  summary.replaceChildren();

  if (s.total === 0) {
    $("stats-empty").textContent = "Пока нет данных. Пройдите хотя бы один тест.";
    $("stats-empty").hidden = false;
    $("stats-details").hidden = true;
    return;
  }
  $("stats-empty").hidden = true;
  $("stats-details").hidden = false;

  addItem(summary, `Всего ответов: ${s.total}`);
  addItem(summary, `Верных: ${s.right} (${percent(s.right, s.total)}%)`);
  addItem(summary, `Слов затронуто: ${s.touched} из ${words.length}`);

  // по типам тестов: от большего процента верных к меньшему
  const types = $("stats-types");
  types.replaceChildren();
  const typeRows = Object.keys(s.byType).map(type => {
    const t = s.byType[type];
    return {
      label: QUESTION_TYPES[type] ? QUESTION_TYPES[type].label : type,
      right: t.right,
      total: t.right + t.wrong
    };
  });
  for (const r of sortByPercent(typeRows)) {
    addItem(types, `${r.label}: ${percent(r.right, r.total)}% верных (${r.total} ответов)`);
  }

  // по темам: от большего процента верных к меньшему
  const topics = $("stats-topics");
  topics.replaceChildren();
  const topicRows = [];
  for (const t of getTopics()) {
    const d = s.byTopic.get(t.name);
    if (d) topicRows.push({ label: t.name, right: d.right, total: d.right + d.wrong });
  }
  for (const r of sortByPercent(topicRows)) {
    addItem(topics, `${r.label}: ${percent(r.right, r.total)}% верных (${r.total} ответов)`);
  }

  // трудные слова
  const hard = $("stats-hard");
  hard.replaceChildren();
  const LIMIT = 30;
  if (s.hard.length === 0) {
    $("hard-note").textContent =
      "Пока таких нет. Трудным считается слово, на которое было не меньше " +
      `${HARD_MIN_ATTEMPTS} ответов и не меньше ${Math.round(HARD_MIN_ERROR_RATE * 100)}% из них неверные.`;
  } else {
    $("hard-note").textContent =
      `Всего: ${s.hard.length}` + (s.hard.length > LIMIT ? `, показаны первые ${LIMIT}.` : ".") +
      " Самые трудные сверху.";
    for (const h of s.hard.slice(0, LIMIT)) {
      const total = h.right + h.wrong;
      addItem(hard, `${h.word.de} — ${h.word.ru} (ошибок ${h.wrong} из ${total})`);
    }
  }
}

// ---------- Экспорт, импорт, сброс ----------

function exportStats() {
  const data = JSON.stringify(loadStats(), null, 2);
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "german-stats-" + new Date().toISOString().slice(0, 10) + ".json";
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  $("data-message").textContent = "Файл со статистикой сохранён.";
}

async function importStats(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!isValidStats(data)) throw new Error("bad format");
    if (!confirm("Текущая статистика будет заменена данными из файла. Продолжить?")) return;
    replaceStats(data);
    renderStats();
    $("data-message").textContent = "Статистика загружена из файла.";
  } catch (e) {
    $("data-message").textContent = "Не удалось прочитать файл: это не файл статистики.";
  }
}

function resetStats() {
  if (!confirm("Удалить всю статистику? Это нельзя отменить. Перед сбросом можно сделать экспорт.")) return;
  clearStats();
  renderStats();
  $("data-message").textContent = "Статистика сброшена.";
}

// ---------- Запуск ----------

function buildSpecialChars() {
  const box = $("chars");
  for (const ch of SPECIAL_CHARS) {
    const b = document.createElement("button");
    b.type = "button"; // не отправляет форму
    b.textContent = ch;
    b.addEventListener("click", () => insertChar(ch));
    box.append(b);
  }
}

function updateSpeechStatus() {
  if (!speechSupported()) {
    $("speech-status").textContent = "Озвучка: этот браузер не поддерживает синтез речи.";
  } else if (hasGermanVoice()) {
    $("speech-status").textContent = "Озвучка: " + germanVoiceName();
  } else {
    $("speech-status").textContent = "Озвучка: немецкий голос не найден, аудио-режимы недоступны.";
  }
}

async function start() {
  buildSpecialChars();

  $("btn-play").addEventListener("click", () => playWord(0.9));
  $("btn-play-slow").addEventListener("click", () => playWord(0.55));
  $("btn-play-example").addEventListener("click", () => speak(question.word.example_de, 0.9));

  // кнопки (работают сразу, но неактивные до загрузки словаря)
  $("btn-study").addEventListener("click", () => { renderSetup(); showScreen("setup"); });
  $("btn-stats").addEventListener("click", () => { renderStats(); showScreen("stats"); });
  $("btn-setup-back").addEventListener("click", () => showScreen("menu"));
  $("btn-start").addEventListener("click", startQuiz);
  $("btn-finish").addEventListener("click", finishQuiz);
  $("btn-skip").addEventListener("click", skipAnswer);
  $("btn-mistakes-audio").addEventListener("click", toggleMistakesAudio);
  $("btn-right").addEventListener("click", () => chooseSelfCheck(true));
  $("btn-wrong").addEventListener("click", () => chooseSelfCheck(false));
  $("quiz").addEventListener("submit", onQuizSubmit);
  $("all-topics").addEventListener("change", onAllTopicsChange);
  $("btn-again").addEventListener("click", () => {
    session = createSession(words, settings);
    showScreen("quiz");
    showQuestion();
  });
  $("btn-result-menu").addEventListener("click", () => showScreen("menu"));
  $("btn-stats-back").addEventListener("click", () => showScreen("menu"));
  $("btn-export").addEventListener("click", exportStats);
  $("btn-reset").addEventListener("click", resetStats);
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", event => {
    const file = event.target.files[0];
    event.target.value = ""; // чтобы можно было выбрать тот же файл ещё раз
    if (file) importStats(file);
  });

  try {
    await Promise.all([loadWords(), initSpeech(updateSpeechStatus)]);
    updateSpeechStatus();
  } catch (e) {
    $("load-status").textContent =
      "Не удалось загрузить words.json. Откройте сайт через Live Server или по адресу GitHub Pages.";
    return;
  }

  settings = makeSettings();
  $("load-status").textContent = "";
  $("btn-study").disabled = false;
  $("btn-stats").disabled = false;
}

start();
