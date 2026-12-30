// Settings page. Every field saves itself a moment after you stop typing.
import { DEFAULT_AI_MODEL, fileSizeText, fileToAttachment, loadSettings, saveSettings } from './lib/store.js';
import { DEFAULT_BODY, DEFAULT_SUBJECT } from './lib/template.js';
import * as gmail from './lib/gmail.js';
import { builtInStatus, downloadBuiltIn } from './lib/ai.js';

const $ = (id) => document.getElementById(id);
let settings = await loadSettings();

let savedTimer;
function flashSaved() {
  $('saved').classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $('saved').classList.remove('show'), 1200);
}

const pending = new Map();
function saveSoon(key, read) {
  clearTimeout(pending.get(key));
  pending.set(
    key,
    setTimeout(async () => {
      settings[key] = read();
      await saveSettings({ [key]: settings[key] });
      flashSaved();
    }, 350),
  );
}

// ---------- your details ----------

const profileFields = [...document.querySelectorAll('[data-profile]')];
for (const field of profileFields) {
  field.value = settings.profile[field.dataset.profile] || '';
  field.addEventListener('input', () =>
    saveSoon('profile', () => ({
      ...settings.profile,
      ...Object.fromEntries(profileFields.map((f) => [f.dataset.profile, f.value.trim()])),
    })),
  );
}

// ---------- resume ----------

function renderResume() {
  const { resume } = settings;
  $('resumeStatus').textContent = resume ? `${resume.name} (${fileSizeText(resume.size)})` : 'No resume saved';
  $('resumeStatus').classList.toggle('ok', Boolean(resume));
  $('resumePick').textContent = resume ? 'Replace file' : 'Choose file';
  $('resumeRemove').hidden = !resume;
}

$('resumePick').addEventListener('click', () => $('resumeFile').click());
$('resumeFile').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  $('resumeError').textContent = '';
  try {
    settings.resume = await fileToAttachment(file);
    await saveSettings({ resume: settings.resume });
    renderResume();
    flashSaved();
  } catch (error) {
    $('resumeError').textContent = error.message;
  }
});
$('resumeRemove').addEventListener('click', async () => {
  settings.resume = null;
  await chrome.storage.local.remove('resume');
  renderResume();
  flashSaved();
});

// ---------- Gmail ----------

function renderGmail() {
  const { email } = settings.google;
  $('gmailStatus').textContent = email ? `Connected as ${email}` : 'Not connected';
  $('gmailStatus').classList.toggle('ok', Boolean(email));
  $('gmailConnect').textContent = email ? 'Reconnect' : 'Connect Gmail';
  $('gmailDisconnect').hidden = !email;
}

// With a client built into the extension, connecting is one button; the do-it-yourself
// steps fold away as a fallback.
if (gmail.hasBuiltInClient()) {
  $('gmailIntroShared').hidden = false;
  $('gmailIntroOwn').hidden = true;
  $('ownClientNote').hidden = false;
  $('gmailNoteShared').hidden = false;
  $('gmailNoteOwn').hidden = true;
  $('ownClientSummary').textContent = 'Use your own Google client instead';
  $('ownClient').open = gmail.looksLikeClientId(settings.google.clientId);
  $('gmail').append($('ownClient')); // below the Connect button
}

$('redirectUri').textContent = gmail.redirectUri();
$('copyRedirect').addEventListener('click', async () => {
  await navigator.clipboard.writeText(gmail.redirectUri());
  $('copyRedirect').textContent = 'Copied';
  setTimeout(() => ($('copyRedirect').textContent = 'Copy'), 1500);
});

$('clientId').value = settings.google.clientId;
$('clientId').addEventListener('input', () => saveSoon('google', () => ({ ...settings.google, clientId: $('clientId').value.trim() })));

$('gmailConnect').addEventListener('click', async () => {
  const message = $('gmailMessage');
  // Save the box as it is now, in case the delayed save has not run yet.
  settings.google = { ...settings.google, clientId: $('clientId').value.trim() };
  await saveSettings({ google: settings.google });
  $('gmailConnect').disabled = true;
  message.textContent = 'Waiting for Google sign-in…';
  try {
    const email = await gmail.connect();
    message.textContent = `Connected. Emails will be sent from ${email}.`;
  } catch (error) {
    message.textContent = error.message;
  } finally {
    $('gmailConnect').disabled = false;
    settings = await loadSettings();
    renderGmail();
  }
});

$('gmailDisconnect').addEventListener('click', async () => {
  await gmail.disconnect();
  settings = await loadSettings();
  renderGmail();
  $('gmailMessage').textContent = 'Disconnected.';
});

// ---------- sending, shortcut ----------

$('sendUndo').checked = settings.sending.undo !== false;
$('sendUndo').addEventListener('change', () => saveSoon('sending', () => ({ undo: $('sendUndo').checked })));

async function renderShortcut() {
  const commands = await chrome.commands.getAll();
  const keys = commands.find((command) => command.name === '_execute_action')?.shortcut || '';
  $('shortcutKeys').textContent = keys || 'No shortcut set';
  $('shortcutKeys').classList.toggle('ok', Boolean(keys));
}
// Chrome keeps shortcuts on its own page; an extension can open it but not change them.
$('shortcutChange').addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
window.addEventListener('focus', renderShortcut);

// ---------- template ----------

const readTemplates = () => ({ subject: $('templateSubject').value, body: $('templateBody').value });
$('templateSubject').value = settings.templates.subject;
$('templateBody').value = settings.templates.body;
$('templateSubject').addEventListener('input', () => saveSoon('templates', readTemplates));
$('templateBody').addEventListener('input', () => saveSoon('templates', readTemplates));
$('templateReset').addEventListener('click', () => {
  $('templateSubject').value = DEFAULT_SUBJECT;
  $('templateBody').value = DEFAULT_BODY;
  saveSoon('templates', readTemplates);
});

// ---------- AI ----------

const readAi = () => ({
  apiKey: $('aiKey').value.trim(),
  model: $('aiModel').value.trim() || DEFAULT_AI_MODEL,
  auto: $('aiAuto').checked,
  builtIn: $('aiBuiltIn').checked,
});
$('aiKey').value = settings.ai.apiKey;
$('aiModel').value = settings.ai.model || DEFAULT_AI_MODEL;
$('aiAuto').checked = settings.ai.auto;
$('aiBuiltIn').checked = settings.ai.builtIn !== false;
$('aiBuiltIn').addEventListener('change', () => saveSoon('ai', readAi));
$('aiKey').addEventListener('input', () => saveSoon('ai', readAi));
$('aiModel').addEventListener('input', () => saveSoon('ai', readAi));
$('aiAuto').addEventListener('change', () => saveSoon('ai', readAi));

// Chrome's built-in AI: say whether this computer has it, and offer the one-time download.
const BUILT_IN_TEXT = {
  unsupported: 'Not in this version of Chrome',
  unavailable: 'This computer cannot run it',
  downloadable: 'Needs a one-time download',
  downloading: 'Downloading…',
  available: 'Ready',
};

async function renderBuiltIn() {
  const status = await builtInStatus();
  $('builtInStatus').textContent = BUILT_IN_TEXT[status] || status;
  $('builtInStatus').classList.toggle('ok', status === 'available');
  $('builtInDownload').hidden = status !== 'downloadable';
  return status;
}

$('builtInDownload').addEventListener('click', async () => {
  const message = $('builtInMessage');
  $('builtInDownload').disabled = true;
  message.textContent = 'Starting the download. You can keep using Chrome; this can take several minutes.';
  try {
    await downloadBuiltIn((done) => {
      $('builtInStatus').textContent = `Downloading… ${Math.round(done * 100)}%`;
    });
    message.textContent = (await renderBuiltIn()) === 'available' ? 'The model is ready.' : 'Chrome is still preparing the model. Check back in a few minutes.';
  } catch (error) {
    message.textContent = error.message;
    await renderBuiltIn();
  } finally {
    $('builtInDownload').disabled = false;
  }
});

renderResume();
renderGmail();
renderBuiltIn();
renderShortcut();
