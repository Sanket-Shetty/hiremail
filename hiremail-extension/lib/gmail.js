// Gmail connection: Google sign-in through chrome.identity, then sending through the
// Gmail API. The only Gmail permission asked for is "send email on your behalf"; the
// extension cannot read the mailbox.
//
// The access token lasts about an hour and is kept in chrome.storage.session, which is
// memory only: it is never written to disk and is gone when Chrome closes. After that
// the extension asks Google again, silently when the Google session is still signed in.
import { loadSettings, saveSettings } from './store.js';
import { BUILT_IN_GOOGLE_CLIENT_ID } from './config.js';

const SCOPES = ['https://www.googleapis.com/auth/gmail.send', 'https://www.googleapis.com/auth/userinfo.email'];
const TOKEN_KEY = 'gmailToken';
const SEND_URL = 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media';

export class GmailError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'GmailError';
    this.code = code; // 'no-client-id' | 'cancelled' | 'needs-sign-in' | 'scope' | 'api'
  }
}

export const redirectUri = () => chrome.identity.getRedirectURL();

export const looksLikeClientId = (value) => /^[\w-]+\.apps\.googleusercontent\.com$/.test((value || '').trim());

/** True when the extension ships with a Google client, so users have nothing to set up. */
export const hasBuiltInClient = (builtIn = BUILT_IN_GOOGLE_CLIENT_ID) => looksLikeClientId(builtIn);

/**
 * The client ID to sign in with: the user's own when they pasted one, else the one the
 * extension ships with, else '' (Gmail is not set up).
 */
export function clientIdFor(google, builtIn = BUILT_IN_GOOGLE_CLIENT_ID) {
  if (looksLikeClientId(google?.clientId)) return google.clientId.trim();
  return looksLikeClientId(builtIn) ? builtIn.trim() : '';
}

const usesBuiltIn = (google) => !looksLikeClientId(google?.clientId) && hasBuiltInClient();

async function authorize(clientId, { interactive, loginHint, shared = false }) {
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPES.join(' '),
    state,
  });
  if (loginHint) params.set('login_hint', loginHint);
  if (!interactive) params.set('prompt', 'none');

  let redirect;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
      interactive,
      // Google finishes a silent sign-in with a script redirect, which needs a moment.
      ...(interactive ? {} : { abortOnLoadForNonInteractive: false, timeoutMsForNonInteractive: 8000 }),
    });
  } catch (error) {
    if (!interactive) throw new GmailError('Google needs you to sign in again.', 'needs-sign-in');
    throw new GmailError(
      shared
        ? 'Google sign-in did not finish. If Google said access is blocked, this Google account is not on the list of people allowed to use HireMail yet.'
        : 'Google sign-in did not finish. If Google showed "redirect_uri_mismatch", the redirect address in your Google Cloud client does not match the one in Settings.',
      'cancelled',
    );
  }

  const answer = new URLSearchParams(new URL(redirect).hash.slice(1));
  if (answer.get('error')) {
    throw new GmailError(
      interactive ? `Google refused the sign-in (${answer.get('error')}).` : 'Google needs you to sign in again.',
      interactive ? 'cancelled' : 'needs-sign-in',
    );
  }
  if (answer.get('state') !== state || !answer.get('access_token')) {
    throw new GmailError('The reply from Google could not be verified. Try connecting again.', 'cancelled');
  }
  if (!(answer.get('scope') || '').includes('gmail.send')) {
    throw new GmailError('Permission to send email was not ticked on Google\'s screen. Connect again and tick "Send email on your behalf".', 'scope');
  }

  const token = {
    value: answer.get('access_token'),
    expiresAt: Date.now() + (Number(answer.get('expires_in') || 3600) - 60) * 1000,
  };
  await chrome.storage.session.set({ [TOKEN_KEY]: token });
  return token.value;
}

async function cachedToken() {
  const { [TOKEN_KEY]: token } = await chrome.storage.session.get(TOKEN_KEY);
  return token && token.expiresAt > Date.now() ? token.value : null;
}

/** A usable access token. Shows Google's sign-in window only when `interactive` is true. */
export async function getToken({ interactive = false } = {}) {
  const { google } = await loadSettings();
  const clientId = clientIdFor(google);
  const shared = usesBuiltIn(google);
  if (!clientId) {
    throw new GmailError('Gmail is not set up yet. Add your Google client ID in Settings.', 'no-client-id');
  }
  const cached = await cachedToken();
  if (cached) return cached;

  if (google.email) {
    try {
      return await authorize(clientId, { interactive: false, loginHint: google.email, shared });
    } catch (error) {
      if (!interactive) throw error;
    }
  } else if (!interactive) {
    throw new GmailError('Gmail is not connected yet.', 'needs-sign-in');
  }
  return authorize(clientId, { interactive: true, loginHint: google.email || undefined, shared });
}

/** Opens Google's sign-in window and remembers which address was connected. */
export async function connect() {
  const { google } = await loadSettings();
  const clientId = clientIdFor(google);
  if (!clientId) {
    throw new GmailError('Paste your Google client ID first. It ends with .apps.googleusercontent.com', 'no-client-id');
  }
  await chrome.storage.session.remove(TOKEN_KEY);
  const token = await authorize(clientId, { interactive: true, shared: usesBuiltIn(google) });
  const response = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new GmailError('Connected, but Google did not return your email address. Try again.', 'api');
  const { email } = await response.json();
  await saveSettings({ google: { ...google, clientId: (google.clientId || '').trim(), email } });
  return email;
}

export async function disconnect() {
  const { google } = await loadSettings();
  const token = await cachedToken();
  await chrome.storage.session.remove(TOKEN_KEY);
  await saveSettings({ google: { ...google, email: '' } });
  if (token) {
    // Best effort: the token expires within the hour anyway.
    fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }),
    }).catch(() => {});
  }
}

async function post(mime, token) {
  return fetch(SEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'message/rfc822' },
    body: mime,
  });
}

/** Sends a raw MIME message from the connected Gmail account. Resolves to Gmail's message id. */
export async function sendMime(mime) {
  let response = await post(mime, await getToken({ interactive: true }));
  if (response.status === 401) {
    // The cached token was revoked or expired early: get a fresh one and try once more.
    await chrome.storage.session.remove(TOKEN_KEY);
    response = await post(mime, await getToken({ interactive: true }));
  }
  if (response.ok) return (await response.json()).id;

  let detail = '';
  try {
    detail = (await response.json()).error?.message || '';
  } catch {
    // not JSON; the status code below is all we have
  }
  if (response.status === 403 && /has not been used|is disabled|accessNotConfigured/i.test(detail)) {
    const { google } = await loadSettings();
    throw new GmailError(
      usesBuiltIn(google)
        ? 'The Gmail API is not switched on in the Google Cloud project this extension ships with. Whoever published it needs to enable it.'
        : 'The Gmail API is not switched on in your Google Cloud project. Enable it (step 2 in Settings) and try again.',
      'api',
    );
  }
  if (response.status === 403 && /insufficient/i.test(detail)) {
    await chrome.storage.session.remove(TOKEN_KEY);
    throw new GmailError('Gmail did not get permission to send. Reconnect Gmail in Settings and tick "Send email on your behalf".', 'scope');
  }
  throw new GmailError(`Gmail did not send the email (${response.status}). ${detail}`.trim(), 'api');
}
