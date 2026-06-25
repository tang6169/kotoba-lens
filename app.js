const KEYS = {
  shared: "kotoba-shared-words-v2",
  progress: "kotoba-user-progress-v2",
  profile: "kotoba-local-profile-v2",
  legacy: "kotoba-lens-words-v1"
};

const sampleWords = [
  ["ヘルメット", "へるめっと", "头盔", 3],
  ["安全靴", "あんぜんぐつ", "安全鞋", 3],
  ["手袋", "てぶくろ", "手套", 3],
  ["安全帯", "あんぜんたい", "安全带", 3],
  ["機械", "きかい", "机械", 2],
  ["クレーン", "くれーん", "起重机", 2],
  ["足場", "あしば", "脚手架", 2],
  ["安全装置", "あんぜんそうち", "安全装置", 2],
  ["消火器", "しょうかき", "灭火器", 3],
  ["手洗い", "てあらい", "洗手", 1],
  ["うがい", "うがい", "漱口", 1],
  ["整理", "せいり", "整理", 2],
  ["整頓", "せいとん", "整顿", 2],
  ["清掃", "せいそう", "清扫", 1],
  ["清潔", "せいけつ", "清洁", 1]
].map(([japanese, reading, meaning, defaultPriority], index) => ({
  id: `sample-${index + 1}`,
  japanese, reading, meaning, defaultPriority,
  createdAt: Date.now() - index * 1000,
  updatedAt: Date.now()
}));

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const config = window.KOTOBA_CONFIG || {};

let sharedWords = [];
let progress = {};
let members = [];
let profile = loadJson(KEYS.profile, {
  id: crypto.randomUUID(),
  nickname: "学习者",
  email: "",
  cloudUserId: ""
});
let cloudClient = null;
let session = null;
let cloudConfigured = false;
let isAdmin = false;
let currentFilter = "all";
let selectedWordId = "";
let studyQueue = [];
let studyIndex = 0;
let meaningVisible = false;
let toastTimer;
let tokenizerPromise = null;
let photoImage = null;
let photoRotation = 0;
let cropRect = { x: .05, y: .05, width: .9, height: .9 };
let activeCropHandle = "";

function loadJson(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return value ?? structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function migrateAndLoad() {
  const savedShared = loadJson(KEYS.shared, null);
  const savedProgress = loadJson(KEYS.progress, null);
  if (Array.isArray(savedShared)) {
    sharedWords = savedShared;
    progress = savedProgress && typeof savedProgress === "object" ? savedProgress : {};
    return;
  }
  const legacy = loadJson(KEYS.legacy, null);
  if (Array.isArray(legacy) && legacy.length) {
    sharedWords = legacy.map(word => ({
      id: word.id || crypto.randomUUID(),
      japanese: word.japanese,
      reading: word.reading || "",
      meaning: word.meaning,
      defaultPriority: Number(word.priority) || 1,
      createdAt: word.createdAt || Date.now(),
      updatedAt: Date.now()
    }));
    progress = Object.fromEntries(legacy.map(word => [word.id, {
      priority: Number(word.priority) || 1,
      mastered: Boolean(word.mastered),
      reviews: Number(word.reviews) || 0,
      updatedAt: Date.now()
    }]));
  } else {
    sharedWords = structuredClone(sampleWords);
    progress = {};
  }
  saveLocal();
}

function saveLocal() {
  localStorage.setItem(KEYS.shared, JSON.stringify(sharedWords));
  localStorage.setItem(KEYS.progress, JSON.stringify(progress));
  localStorage.setItem(KEYS.profile, JSON.stringify(profile));
}

function mergedWord(word) {
  const personal = progress[word.id] || {};
  return {
    ...word,
    priority: Number(personal.priority ?? word.defaultPriority ?? 1),
    mastered: Boolean(personal.mastered),
    reviews: Number(personal.reviews) || 0
  };
}

function allWords() {
  return sharedWords.map(mergedWord);
}

function priorityLabel(priority) {
  return { 3: "最优先", 2: "重点", 1: "普通" }[priority] || "普通";
}

function katakanaToHiragana(value = "") {
  return value.replace(/[\u30a1-\u30f6]/g, char =>
    String.fromCharCode(char.charCodeAt(0) - 0x60)
  ).replace(/・/g, "");
}

function getTokenizer() {
  if (tokenizerPromise) return tokenizerPromise;
  tokenizerPromise = new Promise((resolve, reject) => {
    if (!window.kuromoji) return reject(new Error("日语词典组件未加载"));
    window.kuromoji.builder({
      dicPath: "https://cdn.jsdelivr.net/npm/kuromoji@0.1.2/dict/"
    }).build((error, tokenizer) => error ? reject(error) : resolve(tokenizer));
  });
  return tokenizerPromise;
}

async function generateReading(text) {
  const value = String(text || "").trim();
  if (!value) return "";
  const confirmed = sharedWords.find(word =>
    word.japanese === value && String(word.reading || "").trim()
  );
  if (confirmed) return confirmed.reading.trim();
  if (!/[\u3400-\u9fff]/.test(value)) return katakanaToHiragana(value);
  const tokenizer = await getTokenizer();
  return tokenizer.tokenize(value).map(token =>
    katakanaToHiragana(token.reading || token.pronunciation || token.surface_form)
  ).join("").replace(/\s+/g, "");
}

async function suggestReadingForForm() {
  const japanese = $("#japaneseInput").value.trim();
  if (!japanese) return showToast("请先填写日语单词");
  const button = $("#suggestReading");
  button.disabled = true;
  button.textContent = "生成中…";
  try {
    const reading = await generateReading(japanese);
    $("#readingInput").value = reading;
    showToast("已生成读法，请确认是否正确");
  } catch (error) {
    console.error(error);
    showToast("读法词典加载失败，请联网后重试");
  } finally {
    button.disabled = false;
    button.textContent = "自动生成";
  }
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  })[char]);
}

function sortedWords(list = allWords()) {
  return [...list].sort((a, b) =>
    Number(a.mastered) - Number(b.mastered) ||
    Number(b.priority) - Number(a.priority) ||
    Number(b.updatedAt || b.createdAt) - Number(a.updatedAt || a.createdAt)
  );
}

function wordRow(word) {
  return `<article class="word-row" data-id="${escapeHtml(word.id)}">
    <span class="priority-bar priority-${word.priority}"></span>
    <div><p class="word-reading">${escapeHtml(word.reading || "　")}</p><h4 class="word-japanese">${escapeHtml(word.japanese)}</h4></div>
    <div class="word-meaning">${escapeHtml(word.meaning)}
      <small class="word-status">${word.mastered ? "✓ 已掌握" : `我的：${priorityLabel(word.priority)}`}</small>
    </div>
  </article>`;
}

function renderAccount() {
  const name = profile.nickname || "学习者";
  const initial = name.slice(0, 1);
  $("#displayName").textContent = name;
  $("#profileAvatar").textContent = initial;
  $("#dialogAvatar").textContent = initial;
  $("#dialogName").textContent = name;
  $("#nameInput").value = name;
  $("#accountMode").textContent = session ? "云同步已开启 · 个人进度受保护" : "游客模式 · 进度保存在本机";
  $("#dialogMode").textContent = session ? "已登录 · 云端同步" : "游客 · 本机保存";
  $("#syncDot").classList.toggle("online", Boolean(session));
  $("#signedOutPanel").classList.toggle("hidden", Boolean(session));
  $("#signedInPanel").classList.toggle("hidden", !session);
  $("#userEmail").textContent = session?.user?.email || "";
  $("#cloudDescription").textContent = cloudConfigured
    ? "登录后可在不同设备同步个人进度，并自动接收管理员更新的公共词库。"
    : "云端尚未配置。当前可供多人分别使用，但每个人的数据只保存在自己的手机。";
  $("#sendLoginLink").disabled = !cloudConfigured;
  $$(".admin-only").forEach(element => element.classList.toggle("hidden", !isAdmin));
}

function renderStats() {
  const words = allWords();
  $("#totalCount").textContent = words.length;
  $("#urgentCount").textContent = words.filter(word => word.priority === 3 && !word.mastered).length;
  $("#masteredCount").textContent = words.filter(word => word.mastered).length;
  $("#todayCount").textContent = Math.min(10, words.filter(word => !word.mastered).length);
}

function renderFocus() {
  const focus = sortedWords().filter(word => !word.mastered).slice(0, 4);
  $("#focusList").innerHTML = focus.length
    ? focus.map(wordRow).join("")
    : `<div class="empty-state"><span>✓</span><h3>重点词已全部掌握</h3></div>`;
}

function renderWords() {
  const term = $("#searchInput")?.value.trim().toLowerCase() || "";
  let filtered = allWords().filter(word =>
    [word.japanese, word.reading, word.meaning].some(value => String(value || "").toLowerCase().includes(term))
  );
  if (currentFilter === "mastered") filtered = filtered.filter(word => word.mastered);
  if (/^[123]$/.test(currentFilter)) filtered = filtered.filter(word => String(word.priority) === currentFilter && !word.mastered);
  filtered = sortedWords(filtered);
  $("#wordList").innerHTML = filtered.map(wordRow).join("");
  $("#emptyState").classList.toggle("hidden", filtered.length > 0);
}

function renderMembers() {
  const list = members.length ? members : [{
    id: profile.cloudUserId || profile.id,
    nickname: profile.nickname,
    masteredCount: allWords().filter(word => word.mastered).length,
    lastSeen: Date.now()
  }];
  $("#memberCount").textContent = list.length;
  $("#memberList").innerHTML = list.map(member => `
    <article class="member-row">
      <span>${escapeHtml((member.nickname || "学习者").slice(0, 1))}</span>
      <div><strong>${escapeHtml(member.nickname || "学习者")}</strong><small>已掌握 ${Number(member.masteredCount) || 0} 个词</small></div>
      <i>${member.id === (profile.cloudUserId || profile.id) ? "我" : "共学"}</i>
    </article>`).join("");
}

function renderAll() {
  renderAccount();
  renderStats();
  renderFocus();
  renderWords();
  renderMembers();
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function navigate(name) {
  $$(".screen").forEach(screen => screen.classList.remove("active"));
  $(`#${name}Screen`).classList.add("active");
  $$(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.nav === name));
  if (name === "study") startStudy();
  if (name === "words") renderWords();
  if (name === "members") renderMembers();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openProgressDialog(word) {
  if (!word) return;
  selectedWordId = word.id;
  $("#progressReading").textContent = word.reading || "　";
  $("#progressJapanese").textContent = word.japanese;
  $("#progressMeaning").textContent = word.meaning;
  $(`input[name="personalPriority"][value="${word.priority}"]`).checked = true;
  $("#masteredInput").checked = word.mastered;
  $("#progressDialog").showModal();
}

async function savePersonalProgress() {
  if (!selectedWordId) return;
  progress[selectedWordId] = {
    ...(progress[selectedWordId] || {}),
    priority: Number($('input[name="personalPriority"]:checked').value),
    mastered: $("#masteredInput").checked,
    updatedAt: Date.now()
  };
  saveLocal();
  renderAll();
  $("#progressDialog").close();
  await pushProgress(selectedWordId);
  showToast("个人学习设置已保存");
}

function openWordDialog(word = null) {
  if (!isAdmin) return showToast("只有管理员可以修改公共词库");
  $("#wordDialogTitle").textContent = word ? "编辑公共单词" : "添加公共单词";
  $("#wordId").value = word?.id || "";
  $("#japaneseInput").value = word?.japanese || "";
  $("#readingInput").value = word?.reading || "";
  $("#meaningInput").value = word?.meaning || "";
  $(`input[name="priority"][value="${word?.defaultPriority || 3}"]`).checked = true;
  $("#deleteWord").classList.toggle("hidden", !word);
  $("#wordDialog").showModal();
}

async function submitWord(event) {
  event.preventDefault();
  if (!isAdmin) return;
  const id = $("#wordId").value;
  let reading = $("#readingInput").value.trim();
  if (!reading && $("#japaneseInput").value.trim()) {
    try {
      reading = await generateReading($("#japaneseInput").value.trim());
      $("#readingInput").value = reading;
    } catch {
      showToast("读法未能自动生成，请稍后手动补充");
    }
  }
  const payload = {
    japanese: $("#japaneseInput").value.trim(),
    reading,
    meaning: $("#meaningInput").value.trim(),
    defaultPriority: Number($('input[name="priority"]:checked').value),
    updatedAt: Date.now()
  };
  if (!payload.japanese || !payload.meaning) return;
  let word;
  if (id) {
    sharedWords = sharedWords.map(item => item.id === id ? { ...item, ...payload } : item);
    word = sharedWords.find(item => item.id === id);
  } else {
    word = { ...payload, id: crypto.randomUUID(), createdAt: Date.now() };
    sharedWords.push(word);
  }
  saveLocal();
  renderAll();
  $("#wordDialog").close();
  await pushSharedWord(word);
  showToast(id ? "公共单词已更新" : "已加入公共词库");
}

async function deleteCurrentWord() {
  const id = $("#wordId").value;
  if (!id || !isAdmin) return;
  sharedWords = sharedWords.filter(word => word.id !== id);
  delete progress[id];
  saveLocal();
  renderAll();
  $("#wordDialog").close();
  if (session && cloudClient) {
    const { error } = await cloudClient.from("shared_words").delete().eq("id", id);
    if (error) showToast("本机已删除，云端删除失败");
  }
}

function startStudy(force = false) {
  if (!studyQueue.length || force) {
    studyQueue = sortedWords().filter(word => !word.mastered);
    studyIndex = 0;
  }
  renderStudyCard();
}

function renderStudyCard() {
  const word = studyQueue[studyIndex];
  $("#studyArea").classList.toggle("hidden", !word);
  $("#studyEmpty").classList.toggle("hidden", Boolean(word));
  $("#studyProgress").textContent = word ? `${studyIndex + 1} / ${studyQueue.length}` : `${studyQueue.length} / ${studyQueue.length}`;
  if (!word) return;
  meaningVisible = false;
  $("#studyReading").textContent = word.reading || "　";
  $("#studyJapanese").textContent = word.japanese;
  $("#studyMeaning").textContent = word.meaning;
  $("#studyMeaning").classList.add("hidden");
  $("#tapHint").textContent = "轻点卡片查看中文";
  $("#studyPriority").textContent = priorityLabel(word.priority);
}

function revealMeaning() {
  if (!studyQueue[studyIndex]) return;
  meaningVisible = !meaningVisible;
  $("#studyMeaning").classList.toggle("hidden", !meaningVisible);
  $("#tapHint").textContent = meaningVisible ? "轻点卡片隐藏中文" : "轻点卡片查看中文";
}

async function rateStudy(result) {
  const current = studyQueue[studyIndex];
  if (!current) return;
  const old = progress[current.id] || {};
  const reviews = Number(old.reviews) || 0;
  progress[current.id] = result === "know"
    ? { ...old, priority: current.priority, reviews: reviews + 1, mastered: reviews + 1 >= 2, updatedAt: Date.now() }
    : { ...old, priority: Math.min(3, current.priority + 1), reviews, mastered: false, updatedAt: Date.now() };
  if (result === "retry") studyQueue.push({ ...current, priority: progress[current.id].priority });
  studyIndex += 1;
  saveLocal();
  renderAll();
  renderStudyCard();
  await pushProgress(current.id);
}

function speak(word) {
  if (!word || !("speechSynthesis" in window)) return showToast("当前浏览器不支持朗读");
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(word.japanese);
  utterance.lang = "ja-JP";
  utterance.rate = .8;
  speechSynthesis.speak(utterance);
}

function openScan() {
  if (!isAdmin) return showToast("只有管理员可以向公共词库添加单词");
  $("#scanUpload").classList.remove("hidden");
  $("#scanProcessing").classList.add("hidden");
  $("#scanResults").classList.add("hidden");
  $("#photoInput").value = "";
  $("#scanDialog").showModal();
}

function resultRow(japanese = "", meaning = "", reading = "") {
  return `<div class="result-row">
    <input class="result-japanese" value="${escapeHtml(japanese)}" placeholder="日语">
    <input class="result-reading" value="${escapeHtml(reading)}" placeholder="自动读法">
    <input class="result-meaning" value="${escapeHtml(meaning)}" placeholder="中文">
    <button class="remove-row" type="button" aria-label="删除此行">×</button>
  </div>`;
}

async function setResultRows(rows) {
  $("#resultTable").innerHTML = rows.map(row => resultRow(row.japanese, row.meaning, row.reading || "")).join("");
  $("#resultCount").textContent = rows.length;
  $("#scanUpload").classList.add("hidden");
  $("#scanProcessing").classList.add("hidden");
  $("#scanResults").classList.remove("hidden");
  await fillMissingReadings();
}

function updateResultCount() {
  $("#resultCount").textContent = $$(".result-row").length;
}

async function recognizePhoto(file) {
  $("#scanUpload").classList.add("hidden");
  $("#scanProcessing").classList.remove("hidden");
  if (!window.Tesseract) {
    $("#scanProcessing").classList.add("hidden");
    $("#scanUpload").classList.remove("hidden");
    return showToast("OCR 组件未加载，请联网后重试");
  }
  try {
    const result = await Tesseract.recognize(file, "jpn+chi_sim", {
      logger: event => {
        if (typeof event.progress === "number") $("#ocrProgress").value = event.progress;
        if (event.status) $("#ocrStatus").textContent = event.status === "recognizing text" ? "正在读取文字" : "正在准备识别";
      }
    });
    const rows = parseOcrText(result.data.text);
    await setResultRows(rows.length ? rows : [{ japanese: "", meaning: "", reading: "" }]);
  } catch {
    $("#scanProcessing").classList.add("hidden");
    $("#scanUpload").classList.remove("hidden");
    showToast("识别失败，请换一张更清晰的照片");
  }
}

async function fillMissingReadings() {
  const rows = $$(".result-row");
  if (!rows.length) return;
  $("#ocrStatus").textContent = "正在自动生成日语读法";
  try {
    await getTokenizer();
    for (const row of rows) {
      const japaneseInput = row.querySelector(".result-japanese");
      const readingInput = row.querySelector(".result-reading");
      if (!readingInput.value.trim() && japaneseInput.value.trim()) {
        readingInput.value = await generateReading(japaneseInput.value);
      }
    }
    showToast("已自动生成读法，请逐行校对");
  } catch (error) {
    console.error(error);
    showToast("照片文字已识别；读法词典加载失败，可手动填写");
  }
}

function parseOcrText(text) {
  const lines = text.split(/\r?\n/).map(line => line.replace(/[↵↩|｜]/g, " ").trim()).filter(line => line.length > 1);
  const rows = [];
  for (const line of lines) {
    const columns = line.split(/\s{2,}|\t|[：:]/).map(item => item.trim()).filter(Boolean);
    if (columns.length >= 2) rows.push({ japanese: columns[0], meaning: columns.slice(1).join(" ") });
  }
  return rows.filter(row => /[\u3040-\u30ff\u3400-\u9fff]/.test(row.japanese)).slice(0, 50);
}

async function importScanResults() {
  const rows = $$(".result-row").map(row => ({
    japanese: row.querySelector(".result-japanese").value.trim(),
    reading: row.querySelector(".result-reading").value.trim(),
    meaning: row.querySelector(".result-meaning").value.trim()
  })).filter(row => row.japanese && row.meaning);
  const existing = new Set(sharedWords.map(word => `${word.japanese}|${word.meaning}`));
  const added = rows.filter(row => !existing.has(`${row.japanese}|${row.meaning}`)).map((row, index) => ({
    ...row, defaultPriority: 3, id: crypto.randomUUID(),
    createdAt: Date.now() + index, updatedAt: Date.now() + index
  }));
  if (!added.length) return showToast("没有可加入的新单词");
  sharedWords.push(...added);
  saveLocal();
  renderAll();
  $("#scanDialog").close();
  if (session && cloudClient) {
    const payload = added.map(toCloudWord);
    const { error } = await cloudClient.from("shared_words").upsert(payload);
    if (error) showToast("已保存在本机，云端写入失败");
  }
  navigate("words");
  showToast(`已加入 ${added.length} 个公共单词`);
}

function openPhotoEditor(file) {
  const reader = new FileReader();
  reader.onload = () => {
    const image = new Image();
    image.onload = () => {
      photoImage = image;
      photoRotation = 0;
      cropRect = { x: .05, y: .05, width: .9, height: .9 };
      $("#brightnessRange").value = "100";
      $("#contrastRange").value = "100";
      $("#grayscaleInput").checked = false;
      updateFilterLabels();
      renderPhotoCanvas();
      $("#scanDialog").close();
      $("#photoEditorDialog").showModal();
    };
    image.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function renderPhotoCanvas() {
  if (!photoImage) return;
  const canvas = $("#photoCanvas");
  const rotated = Math.abs(photoRotation % 180) === 90;
  const sourceWidth = rotated ? photoImage.height : photoImage.width;
  const sourceHeight = rotated ? photoImage.width : photoImage.height;
  const scale = Math.min(1, 1400 / Math.max(sourceWidth, sourceHeight));
  canvas.width = Math.round(sourceWidth * scale);
  canvas.height = Math.round(sourceHeight * scale);
  const context = canvas.getContext("2d");
  context.save();
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.filter = `brightness(${$("#brightnessRange").value}%) contrast(${$("#contrastRange").value}%) grayscale(${$("#grayscaleInput").checked ? 100 : 0}%)`;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate(photoRotation * Math.PI / 180);
  const drawWidth = photoImage.width * scale;
  const drawHeight = photoImage.height * scale;
  context.drawImage(photoImage, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();
  requestAnimationFrame(updateCropOverlay);
}

function updateCropOverlay() {
  const canvas = $("#photoCanvas");
  const overlay = $("#cropOverlay");
  const stageRect = $("#editorStage").getBoundingClientRect();
  const canvasRect = canvas.getBoundingClientRect();
  overlay.style.left = `${canvasRect.left - stageRect.left + cropRect.x * canvasRect.width}px`;
  overlay.style.top = `${canvasRect.top - stageRect.top + cropRect.y * canvasRect.height}px`;
  overlay.style.width = `${cropRect.width * canvasRect.width}px`;
  overlay.style.height = `${cropRect.height * canvasRect.height}px`;
}

function beginCropDrag(event) {
  activeCropHandle = event.target.dataset.handle || "";
  event.target.setPointerCapture?.(event.pointerId);
}

function moveCropHandle(event) {
  if (!activeCropHandle) return;
  const canvasRect = $("#photoCanvas").getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (event.clientX - canvasRect.left) / canvasRect.width));
  const y = Math.max(0, Math.min(1, (event.clientY - canvasRect.top) / canvasRect.height));
  const min = .08;
  const right = cropRect.x + cropRect.width;
  const bottom = cropRect.y + cropRect.height;
  if (activeCropHandle.includes("w")) {
    cropRect.x = Math.min(x, right - min);
    cropRect.width = right - cropRect.x;
  }
  if (activeCropHandle.includes("e")) cropRect.width = Math.max(min, x - cropRect.x);
  if (activeCropHandle.includes("n")) {
    cropRect.y = Math.min(y, bottom - min);
    cropRect.height = bottom - cropRect.y;
  }
  if (activeCropHandle.includes("s")) cropRect.height = Math.max(min, y - cropRect.y);
  cropRect.width = Math.min(cropRect.width, 1 - cropRect.x);
  cropRect.height = Math.min(cropRect.height, 1 - cropRect.y);
  updateCropOverlay();
}

function endCropDrag() {
  activeCropHandle = "";
}

function updateFilterLabels() {
  $("#brightnessValue").textContent = `${$("#brightnessRange").value}%`;
  $("#contrastValue").textContent = `${$("#contrastRange").value}%`;
}

function rotatePhoto(delta) {
  photoRotation = (photoRotation + delta + 360) % 360;
  cropRect = { x: .05, y: .05, width: .9, height: .9 };
  renderPhotoCanvas();
}

function resetPhotoEditor() {
  photoRotation = 0;
  cropRect = { x: .05, y: .05, width: .9, height: .9 };
  $("#brightnessRange").value = "100";
  $("#contrastRange").value = "100";
  $("#grayscaleInput").checked = false;
  updateFilterLabels();
  renderPhotoCanvas();
}

async function confirmPhotoEdit() {
  const source = $("#photoCanvas");
  const sx = Math.round(cropRect.x * source.width);
  const sy = Math.round(cropRect.y * source.height);
  const sw = Math.max(1, Math.round(cropRect.width * source.width));
  const sh = Math.max(1, Math.round(cropRect.height * source.height));
  const output = document.createElement("canvas");
  output.width = sw;
  output.height = sh;
  output.getContext("2d").drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  const blob = await new Promise(resolve => output.toBlob(resolve, "image/jpeg", .92));
  $("#photoEditorDialog").close();
  $("#scanDialog").showModal();
  await recognizePhoto(blob);
}

function exportData() {
  const payload = { version: 2, profile, sharedWords, progress, exportedAt: new Date().toISOString() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `kotoba-${profile.nickname}-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

async function importDataFile(file) {
  try {
    const imported = JSON.parse(await file.text());
    if (Array.isArray(imported)) {
      sharedWords = imported.map(word => ({
        id: word.id || crypto.randomUUID(), japanese: word.japanese, reading: word.reading || "",
        meaning: word.meaning, defaultPriority: Number(word.priority) || 1,
        createdAt: word.createdAt || Date.now(), updatedAt: Date.now()
      }));
      progress = Object.fromEntries(imported.map(word => [word.id, {
        priority: Number(word.priority) || 1, mastered: Boolean(word.mastered),
        reviews: Number(word.reviews) || 0, updatedAt: Date.now()
      }]));
    } else {
      if (!Array.isArray(imported.sharedWords) || typeof imported.progress !== "object") throw new Error();
      sharedWords = imported.sharedWords;
      progress = imported.progress;
      if (imported.profile?.nickname) profile.nickname = imported.profile.nickname;
    }
    saveLocal();
    renderAll();
    $("#profileDialog").close();
    showToast("个人备份已导入");
  } catch {
    showToast("无法读取这个备份文件");
  }
}

function cloudReady() {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
}

function toCloudWord(word) {
  return {
    id: word.id,
    japanese: word.japanese,
    reading: word.reading || "",
    meaning: word.meaning,
    default_priority: Number(word.defaultPriority) || 1,
    created_at: new Date(word.createdAt || Date.now()).toISOString(),
    updated_at: new Date(word.updatedAt || Date.now()).toISOString()
  };
}

function fromCloudWord(word) {
  return {
    id: word.id,
    japanese: word.japanese,
    reading: word.reading || "",
    meaning: word.meaning,
    defaultPriority: Number(word.default_priority) || 1,
    createdAt: new Date(word.created_at).getTime(),
    updatedAt: new Date(word.updated_at).getTime()
  };
}

async function initializeCloud() {
  cloudConfigured = cloudReady();
  if (!cloudConfigured) {
    isAdmin = true;
    renderAll();
    return;
  }
  cloudClient = window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey);
  const { data } = await cloudClient.auth.getSession();
  session = data.session;
  applySession();
  cloudClient.auth.onAuthStateChange((_event, nextSession) => {
    session = nextSession;
    applySession();
    if (session) syncFromCloud(false);
  });
  await syncFromCloud(false);
}

function applySession() {
  const email = session?.user?.email?.toLowerCase() || "";
  isAdmin = Array.isArray(config.adminEmails) && config.adminEmails.map(item => item.toLowerCase()).includes(email);
  if (session) {
    profile.email = email;
    profile.cloudUserId = session.user.id;
  }
  saveLocal();
  renderAll();
}

async function sendLoginLink() {
  if (!cloudClient) return showToast("云同步尚未配置");
  const email = $("#emailInput").value.trim();
  if (!email) return showToast("请输入邮箱");
  const { error } = await cloudClient.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: `${location.origin}${location.pathname}` }
  });
  showToast(error ? `发送失败：${error.message}` : "登录链接已发送，请查看邮箱");
}

async function syncFromCloud(showMessage = true) {
  if (!cloudClient) return showMessage && showToast("当前使用本机模式");
  $("#syncDot").classList.add("working");
  try {
    const { data: cloudWords, error: wordsError } = await cloudClient.from("shared_words").select("*").order("created_at");
    if (wordsError) throw wordsError;
    if (cloudWords?.length) sharedWords = cloudWords.map(fromCloudWord);
    if (session) {
      const userId = session.user.id;
      const [{ data: cloudProgress, error: progressError }, { data: cloudProfile }] = await Promise.all([
        cloudClient.from("user_progress").select("*").eq("user_id", userId),
        cloudClient.from("profiles").select("*").eq("id", userId).maybeSingle()
      ]);
      if (progressError) throw progressError;
      if (cloudProgress) {
        for (const item of cloudProgress) {
          const local = progress[item.word_id];
          const cloudTime = new Date(item.updated_at).getTime();
          if (!local || cloudTime >= Number(local.updatedAt || 0)) {
            progress[item.word_id] = {
              priority: Number(item.priority), mastered: Boolean(item.mastered),
              reviews: Number(item.reviews) || 0, updatedAt: cloudTime
            };
          } else {
            await pushProgress(item.word_id);
          }
        }
      }
      if (cloudProfile?.nickname) profile.nickname = cloudProfile.nickname;
      await updateCloudProfile();
    }
    const { data: cloudMembers } = await cloudClient.from("profiles").select("id,nickname,mastered_count,last_seen").order("last_seen", { ascending: false }).limit(50);
    members = (cloudMembers || []).map(item => ({
      id: item.id, nickname: item.nickname, masteredCount: item.mastered_count, lastSeen: item.last_seen
    }));
    saveLocal();
    renderAll();
    if (showMessage) showToast("同步完成");
  } catch (error) {
    console.error(error);
    if (showMessage) showToast("暂时无法连接云端，已继续使用本机数据");
  } finally {
    $("#syncDot").classList.remove("working");
  }
}

async function updateCloudProfile() {
  if (!session || !cloudClient) return;
  const masteredCount = allWords().filter(word => word.mastered).length;
  await cloudClient.from("profiles").upsert({
    id: session.user.id,
    nickname: profile.nickname || "学习者",
    mastered_count: masteredCount,
    last_seen: new Date().toISOString()
  });
}

async function pushProgress(wordId) {
  if (!session || !cloudClient || !progress[wordId]) return;
  const item = progress[wordId];
  const { error } = await cloudClient.from("user_progress").upsert({
    user_id: session.user.id,
    word_id: wordId,
    priority: Number(item.priority) || 1,
    mastered: Boolean(item.mastered),
    reviews: Number(item.reviews) || 0,
    updated_at: new Date(item.updatedAt || Date.now()).toISOString()
  });
  if (!error) await updateCloudProfile();
}

async function pushSharedWord(word) {
  if (!session || !cloudClient || !isAdmin) return;
  const { error } = await cloudClient.from("shared_words").upsert(toCloudWord(word));
  if (error) showToast("已保存在本机，云端更新失败");
}

function bindEvents() {
  $$("[data-nav]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.nav)));
  $$('[data-action="add"]').forEach(button => button.addEventListener("click", () => openWordDialog()));
  $$('[data-action="scan"]').forEach(button => button.addEventListener("click", openScan));
  $$('[data-action="study"]').forEach(button => button.addEventListener("click", () => navigate("study")));
  $$("[data-close]").forEach(button => button.addEventListener("click", () => $(`#${button.dataset.close}`).close()));
  $("#profileButton").addEventListener("click", () => $("#profileDialog").showModal());
  $("#saveName").addEventListener("click", async () => {
    profile.nickname = $("#nameInput").value.trim() || "学习者";
    saveLocal();
    renderAll();
    await updateCloudProfile();
    showToast("昵称已保存");
  });
  $("#syncNowButton").addEventListener("click", () => syncFromCloud(true));
  $("#sendLoginLink").addEventListener("click", sendLoginLink);
  $("#signOutButton").addEventListener("click", async () => {
    await cloudClient?.auth.signOut();
    session = null;
    profile.cloudUserId = "";
    profile.email = "";
    isAdmin = !cloudConfigured;
    saveLocal();
    renderAll();
  });
  $("#wordForm").addEventListener("submit", submitWord);
  $("#suggestReading").addEventListener("click", suggestReadingForForm);
  $("#deleteWord").addEventListener("click", deleteCurrentWord);
  $("#saveProgress").addEventListener("click", savePersonalProgress);
  $("#editSharedWord").addEventListener("click", () => {
    const word = sharedWords.find(item => item.id === selectedWordId);
    $("#progressDialog").close();
    openWordDialog(word);
  });
  $("#searchInput").addEventListener("input", renderWords);
  $("#filterRow").addEventListener("click", event => {
    const chip = event.target.closest("[data-filter]");
    if (!chip) return;
    currentFilter = chip.dataset.filter;
    $$(".chip").forEach(item => item.classList.toggle("active", item === chip));
    renderWords();
  });
  document.addEventListener("click", event => {
    const row = event.target.closest(".word-row");
    if (row) openProgressDialog(allWords().find(word => word.id === row.dataset.id));
  });
  $("#flashcard").addEventListener("click", revealMeaning);
  $("#studySpeak").addEventListener("click", event => {
    event.stopPropagation();
    speak(studyQueue[studyIndex]);
  });
  $$(".study-button").forEach(button => button.addEventListener("click", () => rateStudy(button.dataset.result)));
  $("#restartStudy").addEventListener("click", () => startStudy(true));
  $("#photoInput").addEventListener("change", event => {
    const [file] = event.target.files;
    if (file) openPhotoEditor(file);
  });
  $("#loadSample").addEventListener("click", () => setResultRows(sampleWords.map(({ japanese, meaning, reading }) => ({ japanese, meaning, reading }))));
  $("#addResultRow").addEventListener("click", () => {
    $("#resultTable").insertAdjacentHTML("beforeend", resultRow());
    updateResultCount();
  });
  $("#resultTable").addEventListener("click", event => {
    if (!event.target.closest(".remove-row")) return;
    event.target.closest(".result-row").remove();
    updateResultCount();
  });
  $("#resultTable").addEventListener("change", async event => {
    if (!event.target.classList.contains("result-japanese")) return;
    const row = event.target.closest(".result-row");
    const readingInput = row.querySelector(".result-reading");
    if (!readingInput.value.trim()) {
      try {
        readingInput.value = await generateReading(event.target.value);
      } catch {}
    }
  });
  $("#importResults").addEventListener("click", importScanResults);
  $("#rotateLeft").addEventListener("click", () => rotatePhoto(-90));
  $("#rotateRight").addEventListener("click", () => rotatePhoto(90));
  $("#resetPhoto").addEventListener("click", resetPhotoEditor);
  $("#brightnessRange").addEventListener("input", () => { updateFilterLabels(); renderPhotoCanvas(); });
  $("#contrastRange").addEventListener("input", () => { updateFilterLabels(); renderPhotoCanvas(); });
  $("#grayscaleInput").addEventListener("change", renderPhotoCanvas);
  $("#confirmPhotoEdit").addEventListener("click", confirmPhotoEdit);
  $("#cancelPhotoEdit").addEventListener("click", () => {
    $("#photoEditorDialog").close();
    $("#scanDialog").showModal();
  });
  $$(".crop-handle").forEach(handle => handle.addEventListener("pointerdown", beginCropDrag));
  window.addEventListener("pointermove", moveCropHandle);
  window.addEventListener("pointerup", endCropDrag);
  window.addEventListener("resize", updateCropOverlay);
  $("#exportData").addEventListener("click", exportData);
  $("#importData").addEventListener("change", event => {
    const [file] = event.target.files;
    if (file) importDataFile(file);
  });
}

async function boot() {
  migrateAndLoad();
  bindEvents();
  renderAll();
  await initializeCloud();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  }
}

boot();
