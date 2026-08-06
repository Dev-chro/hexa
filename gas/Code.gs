/**
 * HEXA Skill Progress Tracker
 *
 * Required Script Properties:
 * - HEXA_MANIFEST_FILE_ID: the Drive file ID of manifest.json
 * - HEXA_ASSET_FOLDER_ID: the Drive folder ID containing the job subfolders
 *
 * The app creates and owns its progress spreadsheet automatically.
 */

const APP = {
  CHARACTERS_SHEET: 'Characters',
  PROGRESS_SHEET: 'Progress',
  SPREADSHEET_PROPERTY: 'HEXA_PROGRESS_SPREADSHEET_ID',
  MANIFEST_PROPERTY: 'HEXA_MANIFEST_FILE_ID',
  ASSET_FOLDER_PROPERTY: 'HEXA_ASSET_FOLDER_ID',
};

function doGet() {
  return HtmlService.createTemplateFromFile('Index')
    .evaluate()
    .setTitle('HEXAスキル進捗管理')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

function getBootstrapData() {
  const manifest = getManifest_();
  return {
    jobs: manifest.jobs.map((job) => ({ id: job.id, name: job.name })),
    characters: listCharacters_(),
  };
}

/** Run this once from the Apps Script editor to check the two Script Properties. */
function validateConfiguration() {
  const manifestFile = DriveApp.getFileById(getRequiredProperty_(APP.MANIFEST_PROPERTY));
  const assetFolder = DriveApp.getFolderById(getRequiredProperty_(APP.ASSET_FOLDER_PROPERTY));
  const text = manifestFile.getBlob().getDataAsString('UTF-8').trim();
  if (!text.startsWith('{')) {
    throw new Error(`HEXA_MANIFEST_FILE_ID must point to the uploaded manifest.json file. Current file: ${manifestFile.getName()} (${manifestFile.getMimeType()}).`);
  }
  const manifest = parseManifest_(text, manifestFile.getName());
  return {
    manifestFile: manifestFile.getName(),
    assetFolder: assetFolder.getName(),
    jobCount: manifest.jobs.length,
  };
}

function getCharacterView(characterId) {
  const character = getCharacter_(characterId);
  const manifest = getManifest_();
  const job = manifest.jobs.find((item) => item.id === character.jobId);
  if (!job) throw new Error('選択した職業のデータが見つかりません。');

  const basis = character.basis || 'sole_true';
  const steps = (job.bases[basis] || []).map((step) => ({
    order: step.order,
    skill: step.skill,
    targetLevel: step.targetLevel,
    statSlot: step.statSlot || '',
    icon: toDataUrl_(job.id, step.icon),
  }));

  return {
    character,
    job: { id: job.id, name: job.name, characterImage: toDataUrl_(job.id, job.character) },
    basis,
    steps,
    completedOrders: getCompletedOrders_(characterId, basis),
  };
}

function createCharacter(input) {
  const name = String(input && input.name || '').trim();
  const jobId = String(input && input.jobId || '').trim();
  const basis = input && input.basis === 'sole_false' ? 'sole_false' : 'sole_true';
  if (!name) throw new Error('キャラクター名を入力してください。');
  if (!getManifest_().jobs.some((job) => job.id === jobId)) throw new Error('職業を選択してください。');

  const character = {
    id: Utilities.getUuid(),
    name,
    jobId,
    basis,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const sheet = getSheet_(APP.CHARACTERS_SHEET, ['id', 'name', 'jobId', 'basis', 'createdAt', 'updatedAt']);
  sheet.appendRow([character.id, character.name, character.jobId, character.basis, character.createdAt, character.updatedAt]);
  return character;
}

function updateCharacter(input) {
  const character = getCharacter_(input.id);
  const name = String(input.name || '').trim();
  const jobId = String(input.jobId || '').trim();
  const basis = input.basis === 'sole_false' ? 'sole_false' : 'sole_true';
  if (!name) throw new Error('キャラクター名を入力してください。');
  if (!getManifest_().jobs.some((job) => job.id === jobId)) throw new Error('職業を選択してください。');

  const sheet = getSheet_(APP.CHARACTERS_SHEET, ['id', 'name', 'jobId', 'basis', 'createdAt', 'updatedAt']);
  const row = findRowByValue_(sheet, 1, character.id);
  sheet.getRange(row, 2, 1, 5).setValues([[name, jobId, basis, character.createdAt, new Date().toISOString()]]);
  return { ...character, name, jobId, basis };
}

function deleteCharacter(characterId) {
  const character = getCharacter_(characterId);
  const characters = getSheet_(APP.CHARACTERS_SHEET, ['id', 'name', 'jobId', 'basis', 'createdAt', 'updatedAt']);
  const progress = getSheet_(APP.PROGRESS_SHEET, ['characterId', 'basis', 'order', 'completed', 'updatedAt']);
  const characterRow = findRowByValue_(characters, 1, character.id);
  characters.deleteRow(characterRow);

  const values = progress.getDataRange().getValues();
  for (let row = values.length - 1; row >= 1; row--) {
    if (values[row][0] === character.id) progress.deleteRow(row + 1);
  }
  return true;
}

function setStepCompletion(input) {
  const character = getCharacter_(String(input.characterId || ''));
  const basis = input.basis === 'sole_false' ? 'sole_false' : 'sole_true';
  const clickedOrder = Number(input.order);
  const job = getManifest_().jobs.find((item) => item.id === character.jobId);
  const clickedStep = job && (job.bases[basis] || []).find((step) => Number(step.order) === clickedOrder);
  if (!clickedStep) throw new Error('選択した強化手順が見つかりません。');

  // Server-side fallback: older deployed clients that send only one order still save all lower levels.
  const orders = input.completed
    ? job.bases[basis]
      .filter((step) => step.skill === clickedStep.skill && (step.statSlot || '') === (clickedStep.statSlot || '') && Number(step.targetLevel) <= Number(clickedStep.targetLevel))
      .map((step) => Number(step.order))
    : [clickedOrder];
  return setStepsCompletion({ ...input, orders });
}

/**
 * Saves several steps in one spreadsheet operation.
 * The browser sends all lower levels of a skill together when a higher level is completed.
 */
function setStepsCompletion(input) {
  const characterId = String(input.characterId || '');
  const basis = input.basis === 'sole_false' ? 'sole_false' : 'sole_true';
  const orders = [...new Set((input.orders || [input.order]).map(Number))]
    .filter((order) => Number.isInteger(order) && order > 0);
  const completed = Boolean(input.completed);
  if (!orders.length) throw new Error('不正な手順番号です。');
  getCharacter_(characterId);

  const sheet = getSheet_(APP.PROGRESS_SHEET, ['characterId', 'basis', 'order', 'completed', 'updatedAt']);
  const values = sheet.getDataRange().getValues();
  const now = new Date().toISOString();
  const wanted = new Set(orders);
  const found = new Set();

  values.forEach((row, index) => {
    if (index === 0 || row[0] !== characterId || row[1] !== basis || !wanted.has(Number(row[2]))) return;
    row[3] = completed;
    row[4] = now;
    found.add(Number(row[2]));
  });
  if (values.length > 1 && found.size) {
    sheet.getDataRange().setValues(values);
  }

  const rowsToAppend = orders.filter((order) => !found.has(order))
    .map((order) => [characterId, basis, order, completed, now]);
  if (rowsToAppend.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 5).setValues(rowsToAppend);
  }
  return { orders, completed };
}

function getManifest_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('hexa_manifest');
  if (cached) return JSON.parse(cached);

  const fileId = getRequiredProperty_(APP.MANIFEST_PROPERTY);
  const file = DriveApp.getFileById(fileId);
  const manifest = parseManifest_(file.getBlob().getDataAsString('UTF-8'), file.getName());
  if (!manifest.jobs || !Array.isArray(manifest.jobs)) throw new Error('manifest.json の形式が正しくありません。');
  const serialized = JSON.stringify(manifest);
  // CacheService values are limited to 100 KB; the full 50-job manifest is usually larger.
  if (serialized.length < 95000) cache.put('hexa_manifest', serialized, 21600);
  return manifest;
}

function parseManifest_(rawText, filename) {
  const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!text.startsWith('{')) {
    throw new Error(`HEXA_MANIFEST_FILE_ID must be the file ID of the uploaded manifest.json. "${filename}" does not contain JSON (it begins with "${text.slice(0, 20)}").`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`manifest.json could not be parsed: ${error.message}`);
  }
}

function toDataUrl_(jobId, relativePath) {
  if (!relativePath) return '';
  const filename = relativePath.replace(/^\.\//, '');
  const cache = CacheService.getScriptCache();
  const cacheKey = `img:${jobId}:${filename}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const assetRoot = DriveApp.getFolderById(getRequiredProperty_(APP.ASSET_FOLDER_PROPERTY));
  const jobFolders = assetRoot.getFoldersByName(jobId);
  if (!jobFolders.hasNext()) throw new Error(`画像フォルダが見つかりません: ${jobId}`);
  const files = jobFolders.next().getFilesByName(filename);
  if (!files.hasNext()) throw new Error(`画像が見つかりません: ${jobId}/${filename}`);
  const blob = files.next().getBlob();
  const dataUrl = `data:${blob.getContentType()};base64,${Utilities.base64Encode(blob.getBytes())}`;
  // CacheService limits values to 100 KB. Large character images are simply recalculated when needed.
  if (dataUrl.length < 95000) cache.put(cacheKey, dataUrl, 21600);
  return dataUrl;
}

function listCharacters_() {
  const sheet = getSheet_(APP.CHARACTERS_SHEET, ['id', 'name', 'jobId', 'basis', 'createdAt', 'updatedAt']);
  const rows = sheet.getDataRange().getValues().slice(1);
  return rows.filter((row) => row[0]).map((row) => ({
    id: row[0], name: row[1], jobId: row[2], basis: row[3], createdAt: row[4], updatedAt: row[5],
  }));
}

function getCharacter_(id) {
  const character = listCharacters_().find((item) => item.id === id);
  if (!character) throw new Error('キャラクターが見つかりません。');
  return character;
}

function getCompletedOrders_(characterId, basis) {
  const sheet = getSheet_(APP.PROGRESS_SHEET, ['characterId', 'basis', 'order', 'completed', 'updatedAt']);
  return sheet.getDataRange().getValues().slice(1)
    .filter((row) => row[0] === characterId && row[1] === basis && row[3] === true)
    .map((row) => Number(row[2]));
}

function getSheet_(name, headers) {
  const spreadsheet = getSpreadsheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    let sheet = spreadsheet.getSheetByName(name);
    if (!sheet) {
      try {
        sheet = spreadsheet.insertSheet(name);
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        sheet.setFrozenRows(1);
      } catch (error) {
        // A simultaneous request may have created the sheet immediately before this one.
        sheet = spreadsheet.getSheetByName(name);
        if (!sheet) throw error;
      }
    }
    return sheet;
  } finally {
    lock.releaseLock();
  }
}

function getSpreadsheet_() {
  const properties = PropertiesService.getScriptProperties();
  const savedId = properties.getProperty(APP.SPREADSHEET_PROPERTY);
  if (savedId) return SpreadsheetApp.openById(savedId);

  const spreadsheet = SpreadsheetApp.create('HEXAスキル進捗管理データ');
  properties.setProperty(APP.SPREADSHEET_PROPERTY, spreadsheet.getId());
  return spreadsheet;
}

function findRowByValue_(sheet, column, value) {
  const values = sheet.getRange(1, column, sheet.getLastRow(), 1).getValues();
  const index = values.findIndex((row) => row[0] === value);
  if (index < 0) throw new Error('保存データが見つかりません。');
  return index + 1;
}

function getRequiredProperty_(key) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) throw new Error(`スクリプト プロパティ ${key} を設定してください。`);
  return value;
}
