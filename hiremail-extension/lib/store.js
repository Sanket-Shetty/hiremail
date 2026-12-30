// Saved settings. Everything lives in chrome.storage.local, on this computer only.
import { DEFAULT_BODY, DEFAULT_SUBJECT } from './template.js';
import { bytesToBase64 } from './mime.js';

export const DEFAULT_AI_MODEL = 'claude-opus-5-6';
export const MAX_RESUME_BYTES = 5 * 1024 * 1024;

const DEFAULTS = {
  profile: { name: '', title: '', years: '', skills: '', pitch: '', notice: '', phone: '', linkedin: '', portfolio: '' },
  templates: { subject: DEFAULT_SUBJECT, body: DEFAULT_BODY },
  google: { clientId: '', email: '' },
  ai: { apiKey: '', model: DEFAULT_AI_MODEL, auto: false, builtIn: true },
  replies: { tone: 'Professional', length: 'medium' },
  sending: { undo: true }, // wait five seconds after Send so it can be cancelled
  resume: null,
};

export async function loadSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULTS));
  const settings = {};
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    settings[key] = fallback && typeof fallback === 'object' ? { ...fallback, ...(stored[key] || {}) } : stored[key] ?? fallback;
  }
  if (!stored.resume) settings.resume = null;
  if (!settings.templates.subject.trim()) settings.templates.subject = DEFAULT_SUBJECT;
  if (!settings.templates.body.trim()) settings.templates.body = DEFAULT_BODY;
  return settings;
}

export const saveSettings = (partial) => chrome.storage.local.set(partial);

const TYPES_BY_EXTENSION = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  rtf: 'application/rtf',
  txt: 'text/plain',
};

export async function fileToAttachment(file) {
  if (file.size > MAX_RESUME_BYTES) {
    throw new Error(`That file is ${(file.size / 1048576).toFixed(1)} MB. Choose one under 5 MB.`);
  }
  const extension = file.name.split('.').pop().toLowerCase();
  return {
    name: file.name,
    type: file.type || TYPES_BY_EXTENSION[extension] || 'application/octet-stream',
    size: file.size,
    data: bytesToBase64(new Uint8Array(await file.arrayBuffer())),
  };
}

export function fileSizeText(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}
