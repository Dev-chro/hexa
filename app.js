const MANIFEST_URL = 'assets/kawaii-sushi-hexa/manifest.json';
const STORAGE_KEY = 'hexa-skill-progress-v1';
const state = { manifest: null, characters: [], currentId: null };
const $ = (selector) => document.querySelector(selector);
const BASIS_LABELS = { sole_true: 'ソルエルダ基準', sole_false: '欠片基準', chart: '海外チャート由来' };

document.addEventListener('DOMContentLoaded', initialize);

async function initialize() {
  bindEvents();
  try {
    const response = await fetch(MANIFEST_URL);
    if (!response.ok) throw new Error('職業データを読み込めませんでした。');
    state.manifest = await response.json();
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
  const completed = new Set(character.progress?.[basis] || []);
  $('#character-name').textContent = character.name;
  $('#job-name').textContent = job.name;
  $('#job-character-image').src = assetUrl(job.id, job.character);
  $('#job-character-image').alt = `${job.name}のキャラクター`;
  $('#basis-switch').innerHTML = Object.keys(job.bases).map((key) => `<button data-basis="${key}" class="${key === basis ? 'selected' : ''}">${BASIS_LABELS[key] || key}</button>`).join('');
  $('#progress-text').textContent = `${completed.size} / ${steps.length} 完了`;
  $('#progress-bar').style.width = `${steps.length ? completed.size / steps.length * 100 : 0}%`;

  const list = $('#step-list');
  list.innerHTML = '';
  steps.forEach((step) => {
    const done = completed.has(step.order);
    const item = document.createElement('li');
    item.className = `step ${done ? 'done' : ''}`;
    item.innerHTML = `<button class="icon-button" aria-pressed="${done}" title="${escapeHtml(step.skill)} Lv.${step.targetLevel}"><img loading="lazy" src="${assetUrl(job.id, step.icon)}" alt="${escapeHtml(step.skill)}"><span class="order">${step.order}</span><span class="level">Lv.${step.targetLevel}</span>${step.statSlot ? `<span class="roman">${step.statSlot}</span>` : ''}</button><p>${escapeHtml(step.skill)}</p>`;
    item.querySelector('button').addEventListener('click', () => toggleStep(character, step, !done));
    list.append(item);
  });
}

function toggleStep(character, step, completed) {
  const job = getJob(character.jobId);
  const steps = job.bases[character.basis] || [];
  const current = new Set(character.progress?.[character.basis] || []);
  const affected = completed
    ? steps.filter((item) => item.skill === step.skill && (item.statSlot || '') === (step.statSlot || '') && item.targetLevel <= step.targetLevel).map((item) => item.order)
    : [step.order];
  affected.forEach((order) => completed ? current.add(order) : current.delete(order));
  character.progress ||= {};
  character.progress[character.basis] = [...current];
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
    const character = { id: crypto.randomUUID(), ...input, progress: { sole_true: [], sole_false: [] } };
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

function assetUrl(jobId, path) { return `assets/kawaii-sushi-hexa/${jobId}/${String(path).replace(/^\.\//, '')}`; }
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
function loadCharacters() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; } catch { return []; } }
function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[character])); }
