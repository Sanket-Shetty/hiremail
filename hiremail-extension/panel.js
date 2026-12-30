// The side panel: reads the post on screen, shows the draft, sends it.
import { extractPostInPage } from './lib/extract.js';
import { parsePost } from './lib/parser.js';
import { buildDraft } from './lib/template.js';
import { buildMime, isEmail, splitAddresses } from './lib/mime.js';
import { fileSizeText, fileToAttachment, loadSettings } from './lib/store.js';
import * as gmail from './lib/gmail.js';
import { PROVIDER_LABEL, aiProvider, draftWithAi } from './lib/ai.js';
import { LINKEDIN, findTab, tabIdFromAddress } from './lib/tab.js';
import { fitToText, flash, initialsOf, onWidthChange, whileReading } from './lib/ui.js';
import { initMessages, readConversation, showMessages } from './messages.js';
import { loadSentLog, recordSent, sentLabel, sentThisWeek } from './lib/stats.js';

const $ = (id) => document.getElementById(id);
const show = (el, visible) => {
  el.hidden = !visible;
};

const state = {
  settings: null,
  post: null,
  edited: false, // the user has typed in the subject or message
  oneOffFile: null, // a file chosen for this email only, instead of the saved resume
  scanCount: 0,
  view: 'email', // which tab is showing: 'email' or 'messages'
  provider: null, // the AI that can be used right now, if any
  sentLog: [], // emails sent from here, for the weekly count
  undo: null, // a send that is counting down and can still be cancelled
  busy: false,
  confirmedNoAttachment: false,
};

// ---------- small helpers ----------

function setStatus(text = '', kind = '') {
  const el = $('status');
  el.textContent = text;
  el.className = `status ${kind}`.trim();
}

function setBusy(busy) {
  state.busy = busy;
  $('send').disabled = busy;
  $('aiDraft').disabled = busy;
  $('rescan').disabled = busy;
  $('refresh').disabled = busy;
  $('sendTest').disabled = busy;
}

const fitMessageBox = () => fitToText($('body'));

function resetSendConfirmation() {
  state.confirmedNoAttachment = false;
  $('sendLabel').textContent = 'Send email';
}

const currentFile = () => state.oneOffFile || state.settings.resume;

function chip(label, onClick, pressed) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.textContent = label;
  if (pressed !== undefined) button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', onClick);
  return button;
}

// ---------- settings-dependent parts ----------

function renderSetup() {
  const { profile, google, resume } = state.settings;
  const missing = [];
  if (!profile.name.trim()) missing.push('Add your name and a line about yourself');
  if (!resume) missing.push('Add your resume');
  if (!google.email) missing.push('Connect your Gmail account');
  const list = $('setupList');
  list.replaceChildren(
    ...missing.map((text) => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }),
  );
  show($('setup'), missing.length > 0);
}

function renderWeek() {
  const label = sentLabel(sentThisWeek(state.sentLog));
  $('weekCount').textContent = label;
  return label;
}

function renderFrom() {
  const { profile, google } = state.settings;
  const connected = Boolean(google.email);
  $('from').textContent = connected ? (profile.name.trim() ? `${profile.name.trim()} <${google.email}>` : google.email) : '';
  show($('from'), connected);
  show($('connect'), !connected);
}

function renderAttachment({ resetTick = false } = {}) {
  const file = currentFile();
  $('fileName').textContent = file ? `${file.name} (${fileSizeText(file.size)})` : 'resume (none chosen yet)';
  $('attach').disabled = !file;
  if (!file) $('attach').checked = false;
  else if (resetTick) $('attach').checked = true;
  $('pickFile').textContent = file ? 'Change file' : 'Choose a file';
}

async function refreshSettings({ resetTick = false } = {}) {
  state.settings = await loadSettings();
  state.sentLog = await loadSentLog();
  renderWeek();
  renderSetup();
  renderFrom();
  renderAttachment({ resetTick });
  state.provider = await aiProvider(state.settings);
  show($('aiDraft'), Boolean(state.provider));
}

// ---------- the draft ----------

function rebuildDraft() {
  if (!state.post) return;
  const draft = buildDraft({
    profile: state.settings.profile,
    templates: state.settings.templates,
    post: state.post,
    role: $('role').value.trim(),
    company: $('company').value.trim(),
    attachResume: $('attach').checked && Boolean(currentFile()),
  });
  $('subject').value = draft.subject;
  $('body').value = draft.body;
  fitMessageBox();
  state.edited = false;
  show($('rebuild'), false);
  resetSendConfirmation();

  const help = $('subjectHelp');
  if (draft.subjectFollowsPost) {
    help.textContent = `The post asks for this subject format: "${state.post.subjectHint}". Check it before sending.`;
  }
  show(help, draft.subjectFollowsPost);
}

function renderRoleChips() {
  const { roles } = state.post;
  const box = $('roleChips');
  box.replaceChildren();
  if (roles.length > 1) {
    const label = document.createElement('span');
    label.className = 'chips-label';
    label.textContent = `This post lists ${roles.length} roles. Pick the one you want:`;
    box.append(label);
    const current = $('role').value.trim();
    for (const role of roles) {
      const row = chip(
        role.title,
        () => {
          $('role').value = role.title;
          renderRoleChips();
          rebuildDraft();
        },
        role.title === current,
      );
      row.className = 'chip role-row';
      const title = document.createElement('span');
      title.className = 'role-title';
      title.textContent = role.title;
      row.replaceChildren(title);
      if (role.experience) {
        const years = document.createElement('span');
        years.className = 'role-years';
        years.textContent = role.experience;
        row.append(years);
      }
      box.append(row);
    }
  }
  show(box, roles.length > 1);
}

function renderRecipientHelp() {
  const { emails, applyVia } = state.post;
  const help = $('toHelp');
  help.replaceChildren();
  help.className = 'help';
  if (emails.length > 1) {
    help.append('The post gives more than one address: ');
    for (const email of emails) help.append(chip(email, () => ($('to').value = email)));
  } else if (emails.length === 0 && state.post.kind === 'job') {
    help.classList.add('warn');
    const who = state.post.poster.firstName;
    help.textContent = who
      ? `This job listing has no email address. Open the Messages tab to write to ${who} on LinkedIn, or type an address if you know one.`
      : 'This job listing has no email address and names nobody from the hiring team. Type an address if you know one, or apply on LinkedIn.';
  } else if (emails.length === 0) {
    help.classList.add('warn');
    const asks = applyVia === 'dm' ? 'It asks for a direct message. ' : applyVia === 'comment' ? 'It asks people to comment. ' : '';
    help.textContent = `There is no email address in this post. ${asks}Type the address if you know it, or open the Messages tab to write a LinkedIn message instead.`;
  }
  show(help, emails.length !== 1);
}

function usePost(post) {
  cancelUndo();
  state.post = post;
  state.oneOffFile = null;

  $('posterName').textContent = post.poster.name || post.company || 'Hiring post';
  const initials = initialsOf(post.poster.name || post.company);
  $('posterAvatar').textContent = initials;
  show($('posterAvatar'), Boolean(initials));
  // A job listing with nobody named shows the company, with where the job is.
  const headline = post.poster.headline || (post.kind === 'job' ? ['Job listing', post.location].filter(Boolean).join(' · ') : '');
  $('posterHeadline').textContent = headline;
  show($('posterHeadline'), Boolean(headline));
  $('role').value = post.roles[0]?.title || '';
  $('company').value = post.company;
  $('to').value = post.emails[0] || '';

  const empty = $('postEmpty');
  empty.textContent = post.looksLikeHiring
    ? ''
    : 'This does not read like a hiring post. If it is the wrong one, scroll the right post to the middle of the screen and read again.';
  show(empty, !post.looksLikeHiring);

  show($('postFound'), true);
  show($('composer'), true);
  show($('sent'), false);
  show($('pasteBox'), false);

  renderAttachment({ resetTick: true });
  renderRoleChips();
  renderRecipientHelp();
  rebuildDraft();
  setStatus('');
  flash($('postCard'));
  flash($('letter'));

  if (state.settings.ai.auto && state.provider) rewriteWithAi();
}

function showNoPost(message, { offerPaste = false } = {}) {
  cancelUndo();
  state.post = null;
  $('postEmpty').textContent = message;
  show($('postEmpty'), true);
  show($('postFound'), false);
  show($('composer'), false);
  show($('sent'), false);
  if (offerPaste) show($('pasteBox'), true);
}

// ---------- reading the page ----------

const scan = (tabId) => whileReading(() => readPage(tabId));

async function readPage(tabId) {
  const turn = ++state.scanCount;
  const tab = await findTab(tabId || tabIdFromAddress());
  if (turn !== state.scanCount) return;

  if (!tab || !LINKEDIN.test(tab.url || '')) {
    showNoPost('This tab is not LinkedIn. Open LinkedIn, scroll until the hiring post is in the middle of the screen, then press "Read the post on screen".');
    return;
  }

  let found;
  try {
    const [injection] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractPostInPage });
    found = injection?.result;
  } catch (error) {
    if (turn !== state.scanCount) return;
    showNoPost('This LinkedIn page could not be read. Reload the page and try again, or paste the post text below.', { offerPaste: true });
    return;
  }
  if (turn !== state.scanCount) return;

  if (!found?.ok) {
    showNoPost(
      'No post found on screen. Scroll until the hiring post is in the middle of the screen and read again. You can also select the post text with your mouse first, or paste it below.',
      { offerPaste: true },
    );
    return;
  }
  usePost(parsePost(found));
}

// ---------- actions ----------

async function connectGmail() {
  if (!gmail.clientIdFor(state.settings.google)) {
    setStatus('Gmail needs a one-time setup. Settings has the steps.', 'error');
    chrome.runtime.openOptionsPage();
    return false;
  }
  try {
    setStatus('Waiting for Google sign-in…');
    await gmail.connect();
    await refreshSettings();
    setStatus('Gmail connected.', 'ok');
    return true;
  } catch (error) {
    setStatus(error.message, 'error');
    return false;
  }
}

async function rewriteWithAi() {
  if (state.busy || !state.post) return;
  const { profile } = state.settings;
  setBusy(true);
  setStatus('Asking the AI for a draft…');
  try {
    const draft = await draftWithAi({
      settings: state.settings,
      post: state.post,
      profile,
      role: $('role').value.trim(),
      company: $('company').value.trim(),
      attachResume: $('attach').checked && Boolean(currentFile()),
      currentDraft: { subject: $('subject').value, body: $('body').value },
    });
    $('subject').value = draft.subject;
    $('body').value = draft.body;
    fitMessageBox();
    state.edited = true;
    show($('rebuild'), true);
    setStatus(`Draft written by ${PROVIDER_LABEL[draft.provider]}. Read it through before sending.`, 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  } finally {
    setBusy(false);
  }
}

// What is about to go out, read from the form once so that the email sent is the one that was checked.
function readEmail() {
  const to = $('to').value.trim();
  return {
    to,
    recipients: splitAddresses(to),
    subject: $('subject').value.trim(),
    body: $('body').value.trim(),
    attachment: $('attach').checked ? currentFile() : null,
    role: $('role').value.trim(),
    company: $('company').value.trim(),
  };
}

const stopWith = (message, field) => {
  setStatus(message, 'error');
  field?.focus();
};

async function deliver(email) {
  setBusy(true);
  setStatus('Sending…');
  try {
    const { profile, google } = state.settings;
    const mime = buildMime({ fromEmail: google.email, fromName: profile.name, to: email.to, subject: email.subject, body: email.body, attachment: email.attachment });
    await gmail.sendMime(mime);
    $('sentDetail').textContent =
      `To ${email.recipients.join(', ')}${email.role ? ` for ${email.role}` : ''}` + (email.attachment ? `, with ${email.attachment.name} attached.` : ', without an attachment.');
    state.sentLog = await recordSent({ to: email.recipients[0], role: email.role, company: email.company });
    $('sentWeek').textContent = `${renderWeek()} this week.`;
    show($('composer'), false);
    show($('sent'), true);
    resetSendConfirmation();
    setStatus('');
  } catch (error) {
    setStatus(error.message || 'The email could not be sent.', 'error');
  } finally {
    setBusy(false);
  }
}

// ----- undo: Send waits five seconds, and the email only leaves if nobody cancels -----

const UNDO_SECONDS = 5;

function cancelUndo({ announce = false } = {}) {
  if (!state.undo) return;
  clearInterval(state.undo.timer);
  state.undo = null;
  $('letter').inert = false;
  show($('undo'), false);
  show($('send'), true);
  if (announce) {
    setStatus('Not sent. The email is still here to edit.');
    $('send').focus();
  }
}

function startUndo(email) {
  const ends = Date.now() + UNDO_SECONDS * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((ends - Date.now()) / 1000));
    $('undoText').textContent = `Sending in ${left} second${left === 1 ? '' : 's'}`;
    if (Date.now() < ends) return;
    cancelUndo();
    deliver(email);
  };
  state.undo = { timer: setInterval(tick, 200) };
  $('letter').inert = true; // what was checked is what goes out
  show($('send'), false);
  show($('undo'), true);
  // Restart the shrinking bar.
  $('undoFill').style.animation = 'none';
  void $('undoFill').offsetWidth;
  $('undoFill').style.animation = '';
  setStatus('');
  tick();
  $('undoButton').focus();
}

async function send(event) {
  event.preventDefault();
  if (state.busy || state.undo) return;

  const email = readEmail();
  if (!email.recipients.length) return stopWith('Add the email address to send to.', $('to'));
  if (!email.recipients.every(isEmail)) return stopWith('The "To" address does not look like an email address.', $('to'));
  if (!email.subject) return stopWith('Add a subject.', $('subject'));
  if (!email.body) return stopWith('The message is empty.', $('body'));

  if (!email.attachment && /\battach(?:ed|ing|ment)?\b/i.test(email.body) && !state.confirmedNoAttachment) {
    state.confirmedNoAttachment = true;
    $('sendLabel').textContent = 'Send without attachment';
    return stopWith('Your message mentions an attachment, but no file is attached. Tick "Attach", or press the button again to send as it is.');
  }

  if (!state.settings.google.email && !(await connectGmail())) return;

  if (state.settings.sending.undo) startUndo(email);
  else deliver(email);
}

// The same email, sent to the user's own address, so they can see what a recruiter would get.
async function sendTest() {
  if (state.busy || state.undo) return;
  const email = readEmail();
  if (!email.subject) return stopWith('Add a subject.', $('subject'));
  if (!email.body) return stopWith('The message is empty.', $('body'));
  if (!state.settings.google.email && !(await connectGmail())) return;

  setBusy(true);
  setStatus('Sending a test to you…');
  try {
    const { profile, google } = state.settings;
    const mime = buildMime({
      fromEmail: google.email,
      fromName: profile.name,
      to: google.email,
      subject: `[Test] ${email.subject}`,
      body: email.body,
      attachment: email.attachment,
    });
    await gmail.sendMime(mime);
    setStatus(`Test sent to ${google.email}. Open your inbox to see the email as a recruiter would. Nothing went to anyone else.`, 'ok');
  } catch (error) {
    setStatus(error.message || 'The test could not be sent.', 'error');
  } finally {
    setBusy(false);
  }
}

// ---------- wiring ----------

function markEdited() {
  state.edited = true;
  show($('rebuild'), true);
  resetSendConfirmation();
}

$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('setupButton').addEventListener('click', () => chrome.runtime.openOptionsPage());
$('rescan').addEventListener('click', () => scan());

// ---------- the two tabs ----------

const TABS = { email: 'tabEmail', messages: 'tabMessages' };
const VIEWS = { email: 'viewEmail', messages: 'viewMessages' };

function selectView(view, { focus = false } = {}) {
  state.view = view;
  for (const [name, id] of Object.entries(TABS)) {
    const selected = name === view;
    $(id).setAttribute('aria-selected', String(selected));
    $(id).tabIndex = selected ? 0 : -1;
    show($(VIEWS[name]), selected);
  }
  if (focus) $(TABS[view]).focus();
  if (view === 'messages') showMessages();
  else if (!$('composer').hidden) fitMessageBox();
}

/** Reads whatever the showing tab is about: the hiring post, or the open conversation. */
const readScreen = (tabId) => (state.view === 'messages' ? readConversation(tabId) : scan(tabId));

for (const [name, id] of Object.entries(TABS)) {
  $(id).addEventListener('click', () => selectView(name));
  $(id).addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    selectView(name === 'email' ? 'messages' : 'email', { focus: true });
  });
}
$('refresh').addEventListener('click', () => readScreen());
$('nextPost').addEventListener('click', () => scan());
$('rebuild').addEventListener('click', rebuildDraft);
$('connect').addEventListener('click', connectGmail);
$('aiDraft').addEventListener('click', rewriteWithAi);
$('composer').addEventListener('submit', send);
$('undoButton').addEventListener('click', () => cancelUndo({ announce: true }));
$('sendTest').addEventListener('click', sendTest);
// Ctrl+Enter (Cmd+Enter on a Mac) in the subject or the message sends, like in Gmail.
for (const id of ['subject', 'body', 'to']) {
  $(id).addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      $('composer').requestSubmit();
    }
  });
}

$('subject').addEventListener('input', markEdited);
$('body').addEventListener('input', () => {
  markEdited();
  fitMessageBox();
});
onWidthChange(fitMessageBox);
$('to').addEventListener('input', resetSendConfirmation);

for (const id of ['role', 'company']) {
  $(id).addEventListener('change', () => {
    if (id === 'role') renderRoleChips();
    // Keep what the user typed; "Rebuild draft" is there if they want the new details in.
    if (!state.edited) rebuildDraft();
  });
}

$('attach').addEventListener('change', () => {
  resetSendConfirmation();
  if (!state.edited) rebuildDraft();
});

$('pickFile').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  try {
    state.oneOffFile = await fileToAttachment(file);
    renderAttachment({ resetTick: true });
    if (!state.edited) rebuildDraft();
    setStatus(`${file.name} will be attached to this email only. Your saved resume is unchanged.`);
  } catch (error) {
    setStatus(error.message, 'error');
  }
});

$('togglePaste').addEventListener('click', () => {
  show($('pasteBox'), $('pasteBox').hidden);
  if (!$('pasteBox').hidden) $('pasteText').focus();
});
$('usePaste').addEventListener('click', () => {
  const text = $('pasteText').value.trim();
  if (text.length < 20) return $('pasteText').focus();
  state.scanCount++; // a scan still in flight must not overwrite this
  usePost(parsePost({ bodyText: text }));
});

$('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('body').value);
    setStatus('Message copied. Paste it into a LinkedIn message.', 'ok');
  } catch {
    setStatus('Could not copy. Select the message and copy it yourself.', 'error');
  }
});

// The toolbar icon was clicked while the panel was already open.
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'hiremail:scan') readScreen(message.tabId);
});

// Settings changed in the settings tab: pick them up without losing typed edits.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  await refreshSettings();
  if (state.post && !state.edited && !state.undo && !$('composer').hidden) rebuildDraft();
});

await refreshSettings({ resetTick: true });
initMessages({
  // What the Email tab knows about the hiring post, for a first message to its poster.
  getPost: () => (state.post ? { posterName: state.post.poster.name, role: $('role').value.trim(), company: $('company').value.trim() } : null),
});

// Opened on LinkedIn's messaging page: start on the Messages tab. Anywhere else, on Email.
const openedOn = await findTab(tabIdFromAddress());
if (/^https:\/\/www\.linkedin\.com\/messaging\b/.test(openedOn?.url || '')) selectView('messages');
else scan();
