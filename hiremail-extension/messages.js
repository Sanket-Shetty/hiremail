// The Messages tab: reads the LinkedIn conversation that is open, drafts a reply (or a first
// message), and puts it in LinkedIn's message box for the person to check and send.
import { linkedInChatInPage } from './lib/thread.js';
import { LINKEDIN, findTab, tabIdFromAddress } from './lib/tab.js';
import { loadSettings, saveSettings } from './lib/store.js';
import { DEFAULT_LENGTH, DEFAULT_TONE, LENGTHS, TONES, buildReply, cleanReply, intentsFor, isFirstMessage, replyPrompt, suggestIntent } from './lib/replies.js';
import { PROVIDER_SHORT, aiProvider, generateText } from './lib/ai.js';
import { fitToText, flash, initialsOf, whileReading } from './lib/ui.js';
import { firstNameOf } from './lib/parser.js';

const $ = (id) => document.getElementById(id);
const show = (el, visible) => {
  el.hidden = !visible;
};

const state = {
  settings: null,
  provider: null, // the AI that can be used right now, if any
  thread: null, // the conversation that was read; null until one is
  frameId: null, // the frame of the LinkedIn tab the conversation was found in
  intent: 'apply',
  tone: DEFAULT_TONE,
  length: DEFAULT_LENGTH,
  edited: false, // the person has typed in the draft
  busy: false,
  readCount: 0,
  shownOnce: false,
  getPost: () => null,
};

function setStatus(text = '', kind = '') {
  const el = $('replyStatus');
  el.textContent = text;
  el.className = `status ${kind}`.trim();
}

function setBusy(busy) {
  state.busy = busy;
  for (const id of ['replyPlace', 'replyAi', 'readChat']) $(id).disabled = busy;
}

// ---------- the draft ----------

function showDraft(text, source) {
  $('replyBody').value = text;
  $('replySource').textContent = source;
  state.edited = false;
  fitDraft();
}

function fitDraft() {
  fitToText($('replyBody'));
  const length = $('replyBody').value.trim().length;
  $('replyCount').textContent = length ? `${length} characters` : '';
}

/** Role and company from the hiring post on the Email tab, used only for a first message. */
function postContext() {
  if (!isFirstMessage(state.thread)) return { role: '', company: '' };
  const post = state.getPost();
  return { role: post?.role || '', company: post?.company || '' };
}

function draftFromTemplate() {
  showDraft(
    buildReply({
      intent: state.intent,
      tone: state.tone,
      length: state.length,
      partnerName: $('replyTo').value.trim(),
      profile: state.settings.profile,
      ...postContext(),
    }),
    'Template draft',
  );
}

async function writeWithAi() {
  if (state.busy) return;
  setBusy(true);
  setStatus('Asking the AI for a draft…');
  try {
    const provider = await aiProvider(state.settings);
    const { system, user } = replyPrompt({
      intent: state.intent,
      tone: state.tone,
      length: state.length,
      instructions: $('replyInstructions').value,
      thread: state.thread || {},
      partnerName: $('replyTo').value.trim(),
      profile: state.settings.profile,
      compact: provider === 'chrome',
      ...postContext(),
    });
    const answer = await generateText({ settings: state.settings, system, user });
    showDraft(cleanReply(answer.text), `Written by ${PROVIDER_SHORT[answer.provider]}`);
    flash($('replyCard'));
    setStatus('Draft ready. Read it through before you use it.', 'ok');
  } catch (error) {
    setStatus(error.message || 'The AI could not write this.', 'error');
  } finally {
    setBusy(false);
  }
}

// ---------- the choices ----------

function chip(label, pressed, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.textContent = label;
  button.setAttribute('aria-pressed', String(pressed));
  button.addEventListener('click', onClick);
  return button;
}

// Picking a preset, tone or length is a request for a new draft with that choice.
function choose(change) {
  change();
  renderChoices();
  draftFromTemplate();
  setStatus('');
  if (state.settings.ai.auto && state.provider) writeWithAi();
}

function renderChoices() {
  const intents = intentsFor(state.thread);
  if (!intents.some((intent) => intent.id === state.intent)) state.intent = suggestIntent(state.thread);
  $('intentChips').replaceChildren(...intents.map((intent) => chip(intent.label, intent.id === state.intent, () => choose(() => (state.intent = intent.id)))));

  $('toneChips').replaceChildren(
    ...TONES.map((tone) =>
      chip(tone, tone === state.tone, () =>
        choose(() => {
          state.tone = tone;
          saveSettings({ replies: { tone: state.tone, length: state.length } });
        }),
      ),
    ),
  );

  $('lengthChips').replaceChildren(
    ...LENGTHS.map((length) =>
      chip(length.label, length.id === state.length, () =>
        choose(() => {
          state.length = length.id;
          saveSettings({ replies: { tone: state.tone, length: state.length } });
        }),
      ),
    ),
  );
  $('lengthHint').textContent = LENGTHS.find((length) => length.id === state.length)?.hint || '';
}

function renderAi() {
  show($('replyAi'), Boolean(state.provider));
  $('replyInstructions').disabled = !state.provider;
  const hint = $('instructionsHint');
  hint.textContent = state.provider ? '' : 'Template drafts cannot use this. Turn on an AI in Settings to have it written in.';
  show(hint, !state.provider);
}

// ---------- the conversation ----------

// The conversation as it was read: every message in full, the other person's on the left and
// the user's own on the right, with a name above each change of speaker.
function conversation(messages) {
  const items = [];
  let speaker = null;
  for (const message of messages) {
    if (message.who !== speaker) {
      speaker = message.who;
      const label = document.createElement('p');
      label.className = `speaker ${speaker === 'me' ? 'mine' : 'theirs'}`;
      label.textContent = speaker === 'me' ? 'You' : firstNameOf(message.name) || 'Them';
      items.push(label);
    }
    const item = document.createElement('p');
    item.className = `bubble ${message.who === 'me' ? 'mine' : 'theirs'}`;
    item.textContent = message.text;
    items.push(item);
  }
  return items;
}

function useThread(thread) {
  state.thread = thread;
  const name = thread.partnerName || '';
  $('replyTo').value = name;

  $('chatName').textContent = name || 'Conversation';
  $('chatHeadline').textContent = thread.partnerHeadline || '';
  show($('chatHeadline'), Boolean(thread.partnerHeadline));
  const initials = initialsOf(name);
  $('chatAvatar').textContent = initials;
  show($('chatAvatar'), Boolean(initials));
  show($('chatWho'), true);

  const preview = $('chatPreview');
  if (thread.messages.length) {
    preview.replaceChildren(...conversation(thread.messages));
  } else if (thread.rawText) {
    // Markup this reader does not know: the conversation as plain lines, sides not told apart.
    const lines = document.createElement('p');
    lines.className = 'bubble theirs plain';
    lines.textContent = thread.rawText;
    preview.replaceChildren(lines);
  }
  show(preview, Boolean(thread.messages.length || thread.rawText));
  $('chatCount').textContent = thread.messages.length > 1 ? `${thread.messages.length} messages` : '';
  preview.scrollTop = preview.scrollHeight; // newest at the bottom, like LinkedIn

  const empty = $('chatEmpty');
  empty.textContent = isFirstMessage(thread) ? 'Nothing has been said in this conversation yet. This will be the first message.' : '';
  show(empty, isFirstMessage(thread));

  state.intent = suggestIntent(thread);
  renderChoices();
  draftFromTemplate();
  setStatus('');
  flash($('chatCard'));
  flash($('replyCard'));
  if (state.settings.ai.auto && state.provider) writeWithAi();
}

function showNoChat(message) {
  state.thread = null;
  $('chatEmpty').textContent = message;
  show($('chatEmpty'), true);
  show($('chatWho'), false);
  show($('chatPreview'), false);

  // Still useful without a conversation: a first message, to the poster of the hiring post if one was read.
  const post = state.getPost();
  if (!$('replyTo').value.trim() && post?.posterName) $('replyTo').value = post.posterName;
  renderChoices();
  if (!state.edited) draftFromTemplate();
}

async function readPage(tabId) {
  const turn = ++state.readCount;
  const tab = await findTab(tabId || tabIdFromAddress());
  if (turn !== state.readCount) return;

  if (!tab || !LINKEDIN.test(tab.url || '')) {
    showNoChat('This tab is not LinkedIn. Open a LinkedIn conversation, then press "Read the conversation". You can still write a message below and copy it.');
    return;
  }

  let results;
  try {
    results = await runInTab(tab.id, ['read']);
  } catch {
    if (turn !== state.readCount) return;
    showNoChat('This LinkedIn page could not be read. Reload the page and try again.');
    return;
  }
  if (turn !== state.readCount) return;

  // The chat can live in the page itself or in a frame inside it: take the first that has one.
  const found = results.find((result) => result?.ok);
  if (!found) {
    state.frameId = null;
    const seen = results.find((result) => result?.seen)?.seen;
    const looked = seen ? ` (Looked through ${seen.shadowRoots} hidden sections and ${seen.frames} frames; message boxes seen: ${seen.boxes}.)` : '';
    showNoChat(`No open conversation found. Open a chat on LinkedIn so its message box is on screen, then read again. You can still write a message below and copy it.${looked}`);
    return;
  }
  state.frameId = found.frameId;
  useThread(found);
}

/**
 * Runs the page function in the LinkedIn tab and returns each frame's answer with its frame id.
 * With no frame given it runs in the page and every frame inside it.
 */
async function runInTab(tabId, args, frameId = null) {
  const target = frameId === null ? { tabId, allFrames: true } : { tabId, frameIds: [frameId] };
  const injections = await chrome.scripting.executeScript({ target, func: linkedInChatInPage, args });
  return injections.map((injection) => (injection.result ? { ...injection.result, frameId: injection.frameId } : null));
}

/** Reads the conversation that is open on LinkedIn. Used by the big button and the header's refresh icon. */
export const readConversation = (tabId) => whileReading(() => readPage(tabId));

// ---------- handing the message over ----------

async function copyDraft({ quiet = false } = {}) {
  try {
    await navigator.clipboard.writeText($('replyBody').value);
    if (!quiet) setStatus('Message copied.', 'ok');
    return true;
  } catch {
    if (!quiet) setStatus('Could not copy. Select the message and copy it yourself.', 'error');
    return false;
  }
}

async function placeInLinkedIn() {
  const text = $('replyBody').value.trim();
  if (!text) {
    setStatus('The message is empty.', 'error');
    $('replyBody').focus();
    return;
  }
  setBusy(true);
  try {
    const tab = await findTab(tabIdFromAddress());
    let result = null;
    if (tab && LINKEDIN.test(tab.url || '')) {
      // Into the frame the conversation was read from; with nothing read yet, the first frame that has a message box.
      let results = await runInTab(tab.id, ['write', text], state.frameId).catch(() => []);
      if (!results.some((answer) => answer?.ok) && state.frameId !== null) results = await runInTab(tab.id, ['write', text]);
      result = results.find((answer) => answer?.ok) || results.find(Boolean) || null;
    }
    if (result?.ok) {
      setStatus('It is in the LinkedIn message box. Check it there and press Send on LinkedIn.', 'ok');
      return;
    }
    const copied = await copyDraft({ quiet: true });
    const why = result?.reason === 'not-placed' ? 'LinkedIn did not accept the text' : 'No LinkedIn message box was found on screen';
    setStatus(copied ? `${why}, so the message was copied instead. Click in the chat and paste it.` : `${why}. Copy the message and paste it into the chat.`, 'error');
  } catch {
    const copied = await copyDraft({ quiet: true });
    setStatus(copied ? 'This page could not be reached, so the message was copied instead. Paste it into the chat.' : 'This page could not be reached. Copy the message and paste it into the chat.', 'error');
  } finally {
    setBusy(false);
  }
}

// ---------- setup ----------

async function refreshSettings() {
  state.settings = await loadSettings();
  state.provider = await aiProvider(state.settings);
  renderAi();
}

/** Called each time the Messages tab comes into view. */
export function showMessages() {
  fitDraft();
  $('chatPreview').scrollTop = $('chatPreview').scrollHeight;
  if (state.shownOnce) return;
  state.shownOnce = true;
  readConversation();
}

export async function initMessages({ getPost }) {
  state.getPost = getPost;
  await refreshSettings();
  state.tone = TONES.includes(state.settings.replies.tone) ? state.settings.replies.tone : DEFAULT_TONE;
  state.length = LENGTHS.some((length) => length.id === state.settings.replies.length) ? state.settings.replies.length : DEFAULT_LENGTH;
  renderChoices();
  draftFromTemplate();

  $('readChat').addEventListener('click', () => readConversation());
  $('replyAi').addEventListener('click', writeWithAi);
  $('replyPlace').addEventListener('click', placeInLinkedIn);
  $('replyCopy').addEventListener('click', () => copyDraft());
  $('replyBody').addEventListener('input', () => {
    state.edited = true;
    fitDraft();
  });
  $('replyTo').addEventListener('change', () => {
    // Keep what the person typed; a new name only goes into a draft they have not touched.
    if (!state.edited) draftFromTemplate();
  });
  new ResizeObserver(fitDraft).observe(document.body);

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || changes.replies) return;
    await refreshSettings();
    if (!state.edited) draftFromTemplate();
  });
}
