const MANIFEST_URL = 'assets/kawaii-sushi-hexa/manifest.json?v=3';
const ASSET_VERSION = '20260806-2';
const LEGACY_STORAGE_KEY = 'hexa-skill-progress-v1';
const STORAGE_KEY = 'hexa-skill-progress-v2';
const state = { manifest: null, characters: [], currentId: null };
const $ = (selector) => document.querySelector(selector);
const BASIS_LABELS = { sole_true: 'ソルエルダ基準', sole_false: '欠片基準', chart: '海外チャート由来' };
const COST_TABLES = {
  // Each array is the cost for level n -> n + 1. Index 0 is the activation cost.
  origin: [[0,0],[1,30],[1,35],[1,40],[2,45],[2,50],[2,55],[3,60],[3,65],[10,200],[3,80],[3,90],[4,100],[4,110],[4,120],[4,130],[4,140],[4,150],[5,160],[15,350],[5,170],[5,180],[5,190],[5,200],[5,210],[6,220],[6,230],[6,240],[7,250],[20,500]],
  skill: [[5,100],[1,30],[1,35],[1,40],[2,45],[2,50],[2,55],[3,60],[3,65],[10,200],[3,80],[3,90],[4,100],[4,110],[4,120],[4,130],[4,140],[4,150],[5,160],[15,350],[5,170],[5,180],[5,190],[5,200],[5,210],[6,220],[6,230],[6,240],[7,250],[20,500]],
  mastery: [[3,50],[1,15],[1,18],[1,20],[1,23],[1,25],[1,28],[2,30],[2,33],[5,100],[2,40],[2,45],[2,50],[2,55],[2,60],[2,65],[2,70],[2,75],[3,80],[8,175],[3,85],[3,90],[3,95],[3,100],[3,105],[3,110],[3,115],[3,120],[4,125],[10,250]],
  boost: [[4,75],[1,23],[1,27],[1,30],[2,34],[2,38],[2,42],[3,45],[3,49],[8,150],[3,60],[3,68],[3,75],[3,83],[3,90],[3,98],[3,105],[3,113],[4,120],[12,263],[4,128],[4,135],[4,143],[4,150],[4,158],[5,165],[5,173],[5,180],[6,188],[15,375]],
  common: [[7,125],[2,38],[2,44],[2,50],[3,57],[3,63],[3,69],[5,75],[5,82],[14,300],[5,110],[5,124],[6,138],[6,152],[6,165],[6,179],[6,193],[6,207],[7,220],[17,525],[7,234],[7,248],[7,262],[7,275],[7,289],[9,303],[9,317],[9,330],[10,344],[20,750]],
};

document.addEventListener('DOMContentLoaded', initialize);

async function initialize() {
  bindEvents();
  try {
    const response = await fetch(MANIFEST_URL);
    if (!response.ok) throw new Error('職業データを読み込めませんでした。');
    state.manifest = await response.json();
    if (!state.manifest.legacyProgress) throw new Error('最新の強化順データを読み込めませんでした。');
    state.characters = loadCharacters();
    state.currentId = state.characters[0]?.id ?? null;
    render();
  } catch (error) {
    $('#loading').innerHTML = `<h2>読み込みに失敗しました</h2><p>${escapeHtml(error.message)}</p>`;
  }
}

function bindEvents() {
  $('#add-character').addEventListener('click', () => openDialog());
  $('#edit-character').addEventListener('click', () => openDialog(currentCharacter()));
  $('#cancel-dialog').addEventListener('click', () => $('#character-dialog').close());
  $('#character-form').addEventListener('submit', saveCharacter);
  $('#delete-character').addEventListener('click', deleteCharacter);
  $('#basis-switch').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-basis]');
    if (!button) return;
    const character = currentCharacter();
    if (!character || character.basis === button.dataset.basis) return;
    character.basis = button.dataset.basis;
    persist();
    render();
  });
  $('#toggle-completed').addEventListener('click', () => {
    const character = currentCharacter();
    if (!character) return;
    character.hideCompleted ||= {};
    character.hideCompleted[character.basis] = !character.hideCompleted[character.basis];
    persist();
    render();
  });
  $('#input-job').addEventListener('change', () => renderBasisOptions($('#input-job').value));
}

function render() {
  $('#loading').hidden = true;
  renderCharacterList();
  const character = currentCharacter();
  $('#empty-state').hidden = Boolean(character);
  $('#tracker').hidden = !character;
  if (character) renderTracker(character);
}

function renderCharacterList() {
  const list = $('#character-list');
  list.innerHTML = '';
  state.characters.forEach((character) => {
    const job = getJob(character.jobId);
    const button = document.createElement('button');
    button.className = `character-card ${character.id === state.currentId ? 'active' : ''}`;
    button.innerHTML = `<strong>${escapeHtml(character.name)}</strong><span>${escapeHtml(job?.name ?? '')}</span>`;
    button.addEventListener('click', () => { state.currentId = character.id; render(); });
    list.append(button);
  });
}

function renderTracker(character) {
  const job = getJob(character.jobId);
  const basis = resolveBasis(job, character.basis);
  if (character.basis !== basis) { character.basis = basis; persist(); }
  const steps = job.bases[basis] || [];
  const levels = getCoreLevels(character, basis);
  const completed = new Set(steps.filter((step) => step.targetLevel <= (levels[coreKey(step)] || 0)).map((step) => step.order));
  const visibleSteps = steps.filter((step) => !isHiddenLinkedCoreStep(step));
  const hideCompleted = Boolean(character.hideCompleted?.[basis]);
  const displaySteps = hideCompleted ? visibleSteps.filter((step) => !completed.has(step.order)) : visibleSteps;
  $('#character-name').textContent = character.name;
  $('#job-name').textContent = job.name;
  $('#job-character-image').src = assetUrl(job.id, job.character);
  $('#job-character-image').alt = `${job.name}のキャラクター`;
  $('#basis-switch').innerHTML = Object.keys(job.bases).map((key) => `<button data-basis="${key}" class="${key === basis ? 'selected' : ''}">${BASIS_LABELS[key] || key}</button>`).join('');
  const visibleCompleted = visibleSteps.filter((step) => completed.has(step.order));
  $('#progress-text').textContent = `${visibleCompleted.length} / ${visibleSteps.length} 完了`;
  $('#progress-bar').style.width = `${visibleSteps.length ? visibleCompleted.length / visibleSteps.length * 100 : 0}%`;
  renderMaterialSummary(visibleSteps, steps, completed, levels);
  const toggleCompleted = $('#toggle-completed');
  toggleCompleted.textContent = hideCompleted ? '完了済みを表示' : '完了済みを非表示';
  toggleCompleted.setAttribute('aria-pressed', String(hideCompleted));

  const list = $('#step-list');
  list.innerHTML = '';
  displaySteps.forEach((step) => {
    const done = completed.has(step.order);
    const skillName = displaySkillName(step);
    const item = document.createElement('li');
    item.className = `step ${done ? 'done' : ''}`;
    item.innerHTML = `<button class="icon-button" aria-pressed="${done}" title="${escapeHtml(skillName)} Lv.${step.targetLevel}"><img loading="lazy" src="${assetUrl(job.id, step.icon)}" alt="${escapeHtml(skillName)}"><span class="order">${step.order}</span><span class="level">Lv.${step.targetLevel}</span>${step.statSlot ? `<span class="roman">${step.statSlot}</span>` : ''}</button><p>${escapeHtml(skillName)}</p>`;
    item.querySelector('button').addEventListener('click', () => toggleStep(character, step, !done));
    list.append(item);
  });
}

function renderMaterialSummary(visibleSteps, allSteps, completed, levels) {
  const totals = calculateRemainingMaterials(allSteps, levels);
  const next = visibleSteps.find((step) => !completed.has(step.order));
  const nextCost = next ? calculateStepCost(next, levels) : null;
  const nextText = !next ? 'この強化順は完了です' : nextCost
    ? `${escapeHtml(next.skill)} Lv.${next.targetLevel}まで　ソルエルダ ${nextCost.erda} ／ 欠片 ${nextCost.fragments}`
    : `${escapeHtml(next.skill)} Lv.${next.targetLevel}まで　HEXAステータスは対象外`;
  $('#material-summary').innerHTML = `
    <article><span>次の推奨強化</span><strong>${nextText}</strong></article>
    <article><span>強化順の残必要量</span><strong>ソルエルダ ${totals.erda.toLocaleString()} ／ 欠片 ${totals.fragments.toLocaleString()}</strong><small>HEXAステータス分は含みません</small></article>`;
}

function calculateRemainingMaterials(steps, levels) {
  const cores = new Map();
  steps.filter((step) => step.skill !== 'HEXAステータス').forEach((step) => {
    const key = coreKey(step);
    const type = inferCoreType(step);
    const core = cores.get(key) || { type, current: Math.max(type === 'origin' ? 1 : 0, levels[key] || 0), target: 0 };
    core.target = Math.max(core.target, Number(step.targetLevel));
    cores.set(key, core);
  });
  return [...cores.values()].reduce((total, core) => addCost(total, rangeCost(core.type, core.current, core.target)), { erda: 0, fragments: 0 });
}

function calculateStepCost(step, levels) {
  if (step.skill === 'HEXAステータス') return null;
  const type = inferCoreType(step);
  const key = coreKey(step);
  const current = Math.max(type === 'origin' ? 1 : 0, levels[key] || 0);
  return rangeCost(type, current, Number(step.targetLevel));
}

function inferCoreType(step) {
  if (step.skill === 'ソル・ヘカテ' || step.skill === 'ソル・ヤヌス') return 'common';
  const source = String(step.sourceIcon || '');
  if (/\/500001\d{3}\.png$/i.test(source)) return 'common';
  if (/41500\.(png|webp)$/i.test(source)) return 'origin';
  if (/415\d+\.(png|webp)$/i.test(source)) return 'skill';
  if (/\/4000\d+\.(png|webp)$/i.test(source)) return 'boost';
  return 'mastery';
}

function rangeCost(type, fromLevel, toLevel) {
  const table = COST_TABLES[type];
  if (!table || toLevel <= fromLevel) return { erda: 0, fragments: 0 };
  return table.slice(fromLevel, toLevel).reduce((total, [erda, fragments]) => ({ erda: total.erda + erda, fragments: total.fragments + fragments }), { erda: 0, fragments: 0 });
}

function addCost(left, right) { return { erda: left.erda + right.erda, fragments: left.fragments + right.fragments }; }

function coreKey(step) {
  const source = String(step.sourceIcon || '');
  // ハヤトは各連携スキルの表示用アイコンが別でも、ゲーム内では1つのHEXA片コアになる。
  if (/4114100[01]\.(png|webp)$/i.test(source)) return 'hayato:kasumi-zanei';
  if (/4114100[45]\.(png|webp)$/i.test(source)) return 'hayato:mikazuki-chinmoku';
  return `${source || `${step.skill}:${step.icon}`}:${step.statSlot || ''}`;
}

function isHiddenLinkedCoreStep(step) {
  return /4114100[15]\.(png|webp)$/i.test(String(step.sourceIcon || ''));
}

function displaySkillName(step) {
  const source = String(step.sourceIcon || '');
  if (/41141000\.(png|webp)$/i.test(source)) return '[迅速] 霞斬り・陸／残影斬り・陸';
  if (/41141004\.(png|webp)$/i.test(source)) return '[迅速] 三日月斬り・陸／沈黙ノ軌跡・陸';
  return step.skill;
}

function getCoreLevels(character, basis) {
  return character.coreLevels?.[character.jobId]?.[basis] || {};
}

function migrateProgress(characters, legacyProgress) {
  return characters.map(({ progress, ...character }) => {
    const bases = {};
    for (const [basis, orders] of Object.entries(progress || {})) {
      const levels = bases[basis] = {};
      const legacySteps = legacyProgress[character.jobId]?.[basis];
      for (const order of orders) {
        const previous = legacySteps?.[order];
        if (!previous) continue;
        const [sourceIcon, statSlot, level] = previous;
        const key = coreKey({ sourceIcon, statSlot });
        levels[key] = Math.max(levels[key] || 0, level);
      }
    }
    return { ...character, coreLevels: { [character.jobId]: bases } };
  });
}

function toggleStep(character, step, completed) {
  const job = getJob(character.jobId);
  const steps = job.bases[character.basis] || [];
  const key = coreKey(step);
  const levels = getCoreLevels(character, character.basis);
  levels[key] = completed ? step.targetLevel : Math.max(0, ...steps
    .filter((item) => coreKey(item) === key && item.targetLevel < step.targetLevel)
    .map((item) => item.targetLevel));
  character.coreLevels ||= {};
  character.coreLevels[character.jobId] ||= {};
  character.coreLevels[character.jobId][character.basis] = levels;
  persist();
  render();
}

function openDialog(character) {
  $('#dialog-title').textContent = character ? 'キャラクター編集' : 'キャラクター追加';
  $('#editing-id').value = character?.id || '';
  $('#input-name').value = character?.name || '';
  $('#input-job').innerHTML = state.manifest.jobs.map((job) => `<option value="${job.id}">${escapeHtml(job.name)}</option>`).join('');
  $('#input-job').value = character?.jobId || state.manifest.jobs[0].id;
  renderBasisOptions($('#input-job').value, character?.basis);
  $('#delete-character').hidden = !character;
  $('#character-dialog').showModal();
}

function saveCharacter(event) {
  event.preventDefault();
  const id = $('#editing-id').value;
  const input = { name: $('#input-name').value.trim(), jobId: $('#input-job').value, basis: $('#input-basis').value };
  if (!input.name) return;
  if (id) Object.assign(state.characters.find((character) => character.id === id), input);
  else {
    const character = { id: crypto.randomUUID(), ...input, coreLevels: {} };
    state.characters.push(character);
    state.currentId = character.id;
  }
  persist();
  $('#character-dialog').close();
  render();
}

function deleteCharacter() {
  const character = currentCharacter();
  if (!character || !confirm(`「${character.name}」とその進捗を削除しますか？`)) return;
  state.characters = state.characters.filter((item) => item.id !== character.id);
  state.currentId = state.characters[0]?.id ?? null;
  persist();
  $('#character-dialog').close();
  render();
}

function assetUrl(jobId, path) { return `assets/kawaii-sushi-hexa/${jobId}/${String(path).replace(/^\.\//, '')}?v=${ASSET_VERSION}`; }
function getJob(id) { return state.manifest.jobs.find((job) => job.id === id); }
function resolveBasis(job, preferred) { return job.bases[preferred] ? preferred : (job.bases.chart ? 'chart' : Object.keys(job.bases)[0]); }
function renderBasisOptions(jobId, selected) {
  const job = getJob(jobId);
  const basis = resolveBasis(job, selected);
  $('#input-basis').innerHTML = Object.keys(job.bases).map((key) => `<option value="${key}">${BASIS_LABELS[key] || key}</option>`).join('');
  $('#input-basis').value = basis;
}
function currentCharacter() { return state.characters.find((character) => character.id === state.currentId); }
function persist() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.characters)); }
function loadCharacters() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved !== null) return JSON.parse(saved);
  const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
  if (legacy === null) return [];
  const migrated = migrateProgress(JSON.parse(legacy) || [], state.manifest.legacyProgress);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(migrated));
  return migrated;
}
function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[character])); }
