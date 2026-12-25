// Builds the raw email (RFC 5322 / MIME) that Gmail's send endpoint accepts.
// Everything that is not plain ASCII is base64-encoded, so the result is an ASCII string.

const encoder = new TextEncoder();

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

const wrap76 = (base64) => base64.replace(/(.{76})/g, '$1\r\n').replace(/\r\n$/, '');

const isAscii = (text) => /^[\x20-\x7e]*$/.test(text);

// A header value must stay on one line, or it could smuggle in extra headers.
const oneLine = (text) => String(text ?? '').replace(/[\r\n]+/g, ' ').trim();

// RFC 2047 encoded-words, split so that no word exceeds 75 characters and no
// character is cut in half.
export function encodeHeaderText(text) {
  const value = oneLine(text);
  if (isAscii(value)) return value;
  const words = [];
  let current = '';
  for (const char of value) {
    if (encoder.encode(current + char).length > 42) {
      words.push(current);
      current = '';
    }
    current += char;
  }
  if (current) words.push(current);
  return words.map((word) => `=?UTF-8?B?${bytesToBase64(encoder.encode(word))}?=`).join('\r\n ');
}

export function splitAddresses(list) {
  return String(list ?? '')
    .split(/[,;\s]+/)
    .map((a) => a.trim())
    .filter(Boolean);
}

export const isEmail = (address) => /^[^@\s<>,;]+@[^@\s<>,;]+\.[A-Za-z]{2,}$/.test(address);

function addressHeader(name, email) {
  const display = oneLine(name);
  if (!display) return email;
  const shown = isAscii(display) ? `"${display.replace(/["\\]/g, '')}"` : encodeHeaderText(display);
  return `${shown} <${email}>`;
}

function fileNameParams(name) {
  const clean = oneLine(name).replace(/["\\/]/g, '_') || 'attachment';
  if (isAscii(clean)) return { plain: `"${clean}"`, extended: '' };
  const fallback = clean.replace(/[^\x20-\x7e]/g, '_');
  return { plain: `"${fallback}"`, extended: `; filename*=UTF-8''${encodeURIComponent(clean)}` };
}

/**
 * @param {object} mail
 * @param {string} mail.fromEmail
 * @param {string} [mail.fromName]
 * @param {string} mail.to               one or more addresses, comma separated
 * @param {string} mail.subject
 * @param {string} mail.body             plain text
 * @param {{name: string, type: string, data: string}} [mail.attachment]  data is base64
 */
export function buildMime({ fromEmail, fromName, to, subject, body, attachment }) {
  const recipients = splitAddresses(to);
  if (!recipients.length || !recipients.every(isEmail)) throw new Error('The "To" address is not a valid email address.');

  const headers = [
    `From: ${addressHeader(fromName, oneLine(fromEmail))}`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${encodeHeaderText(subject)}`,
    'MIME-Version: 1.0',
  ];

  const text = String(body ?? '').replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(bytesToBase64(encoder.encode(text))),
  ];

  if (!attachment) return [...headers, ...textPart].join('\r\n') + '\r\n';

  const boundary = `hiremail_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  const file = fileNameParams(attachment.name);
  const type = /^[\w.+-]+\/[\w.+-]+$/.test(attachment.type || '') ? attachment.type : 'application/octet-stream';

  return (
    [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      ...textPart,
      `--${boundary}`,
      `Content-Type: ${type}; name=${file.plain}`,
      `Content-Disposition: attachment; filename=${file.plain}${file.extended}`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(attachment.data.replace(/\s+/g, '')),
      `--${boundary}--`,
    ].join('\r\n') + '\r\n'
  );
}
