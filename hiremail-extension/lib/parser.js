// Turns the raw text of a LinkedIn hiring post into the facts an application email needs.
// Pure text rules, no AI and no network: this is why drafting is free.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

const ROLE_WORD =
  /\b(?:analyst|engineer|developer|manager|lead|designer|scientist|architect|consultant|specialist|executive|associate|intern|director|officer|recruiter|administrator|tester|sde|sdet|devops|sre|programmer|technician|vp|president|trainee|advisor|strategist|coordinator|accountant|writer|editor|researcher|representative|marketer|auditor|controller|planner|supervisor|principal|cto|cfo|coo|nurse|teacher|professor|counsel|lawyer|attorney|partner|apprentice|copywriter|animator|illustrator|bde|bdm|hrbp|qa)s?\b/i;

// Things that follow "hiring" but are not a job title.
const NOT_A_ROLE =
  /^(?:multiple|several|various|many|apply|join|immediate|urgent|open|new|exciting|for|now|again|across|in|at|talent|people|folks|professionals|candidates|someone|freshers?)\b|opportunit|openings?\s*$|positions?\s*$|roles?\s*$/i;

const NOT_A_COMPANY =
  /^(?:we|i|my|our|the|this|that|it|he|she|they|who|team|company|client|someone|everyone|anyone|you|your|hiring|now|here)(?:\s+(?:team|company|client|firm|org|organisation|organization))?$/i;

const SMALL_WORDS = new Set(['and', 'of', 'to', 'in', 'for', 'the', 'a', 'an', 'with', 'or', 'at', 'on']);

const HONORIFICS = /^(?:dr|mr|mrs|ms|miss|prof|er|ca|cs|adv|shri|smt)\.?$/i;

function normalise(text) {
  return (text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .trim();
}

// Leading emoji, bullets, dashes and list numbers ("🔹 ", "• ", "1. ", "Ø ").
function stripBullet(line) {
  return line.replace(/^(?:[^\p{L}\p{N}(]+|\d{1,2}[.)]\s+|Ø\s+|[oO]\s{2,})+/u, '').trim();
}

function startsWithBullet(line) {
  return /^(?:[^\p{L}\p{N}(\s]|\d{1,2}[.)]\s|Ø\s)/u.test(line.trim());
}

function tidy(value, maxLength = 90) {
  let out = (value || '')
    .replace(/#\w+/g, '')
    .replace(/\p{Extended_Pictographic}|\ufe0f/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|*•]+|[\s\-–—:|*•.,;!]+$/g, '')
    .trim();
  if (out.length > maxLength) out = out.slice(0, maxLength).replace(/\s+\S*$/, '');
  return out;
}

function titleCaseShare(phrase) {
  const words = phrase.split(/[\s/]+/).filter((w) => /\p{L}/u.test(w) && !SMALL_WORDS.has(w.toLowerCase()));
  if (!words.length) return 0;
  const capitalised = words.filter((w) => /^[("']?[\p{Lu}\d]/u.test(w)).length;
  return capitalised / words.length;
}

function looksLikeRole(phrase) {
  if (!phrase || phrase.length < 2 || phrase.length > 90) return false;
  if (NOT_A_ROLE.test(phrase)) return false;
  if (/@|https?:|www\./i.test(phrase)) return false;
  const wordCount = phrase.split(/\s+/).length;
  if (ROLE_WORD.test(phrase)) return titleCaseShare(phrase) >= 0.5 || wordCount <= 3;
  return titleCaseShare(phrase) >= 0.75 && wordCount <= 6;
}

export function findEmails(text, mailtos = []) {
  const readable = (text || '')
    .replace(/\s*[[({]\s*at\s*[\])}]\s*/gi, '@')
    .replace(/\s*[[({]\s*dot\s*[\])}]\s*/gi, '.');
  const seen = new Set();
  const out = [];
  for (const raw of [...mailtos, ...(readable.match(EMAIL) || [])]) {
    const email = raw.replace(/[.,;:]+$/, '').trim();
    const key = email.toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(email) || seen.has(key)) continue;
    seen.add(key);
    out.push(email);
  }
  return out;
}

function experienceOn(line) {
  const m = line && line.match(/^[^\p{L}\p{N}]*(?:total\s+|relevant\s+|work\s+)?(?:experience|exp)\.?(?:\s+required)?\s*[:\-–]\s*(.+)$/iu);
  return m ? tidy(m[1], 40) : '';
}

function findRoles(lines, text) {
  const roles = [];
  const add = (title, experience = '') => {
    const clean = tidy(title)
      .replace(/^(?:an?|the)\s+/i, '')
      // "(Completely Work From Home)" after a title says how the job is done, not what it is.
      .replace(/\s*\((?=[^)]*\b(?:work from home|wfh|remote|hybrid|on-?site|full[- ]time|part[- ]time|contract|immediate)\b)[^)]*\)\s*$/i, '');
    if (!looksLikeRole(clean)) return;
    if (roles.some((r) => r.title.toLowerCase() === clean.toLowerCase())) return;
    roles.push({ title: clean, experience });
  };

  // "🔹 Senior Analyst – Business Analytics" style lists, as in posts with several openings.
  const listed = [];
  lines.forEach((line, i) => {
    if (!startsWithBullet(line)) return;
    const body = stripBullet(line);
    if (!body || body.length > 80 || /[:?!.]$/.test(body) || /:\s/.test(body)) return;
    if (/\bhiring\b|\|/i.test(body)) return; // a headline ("🚀 We're Hiring | …"), not a list entry
    if (!ROLE_WORD.test(body) || titleCaseShare(body) < 0.6) return;
    const next = lines.slice(i + 1).find((l) => l.trim());
    listed.push({ title: body, experience: experienceOn(next || '') });
  });
  const announcesList = /open\s+(?:positions?|roles?)|openings?\s*:|positions?\s*:|roles?\s*:|hiring\s+for\s+(?:the\s+)?following|multiple\s+(?:roles|positions|openings|opportunities)/i.test(text);
  if (listed.length >= 2 || (listed.length === 1 && announcesList)) {
    listed.forEach((r) => add(r.title, r.experience));
  }

  // "We're Hiring | Senior Manager – Business Analytics & Insights"
  for (const line of lines.slice(0, 8)) {
    const m = line.match(/\bhiring\b[\s!]*(?:again|now|urgently)?[\s!]*[|:\-–—]+\s*(.+)$/i);
    if (m) add(m[1].split(/\s+\|\s+/)[0]);
  }

  // "Role: Data Analyst", "Position - SDE 2"
  for (const line of lines) {
    const m = stripBullet(line).match(/^(?:job\s+)?(?:role|position|title|designation|profile|opening|vacancy|hiring\s+for)(?:\s+name)?\s*[:\-–]\s*(.+)$/i);
    if (m) add(m[1]);
  }

  // "looking for an experienced Senior Manager – Business Analytics & Insights who …"
  const trigger =
    /(?:\bhiring(?:\s+for)?|\blooking\s+for|\bopening\s+for|\bvacancy\s+for|\brequirement\s+for|\bposition\s+of|\brole\s+of|\bseeking)\s+(?:(?:an?|the|our|some|experienced|skilled|talented|passionate|dynamic|seasoned|strong|next|new|motivated)\s+)*([^\n.!?|]{3,100})/gi;
  let hit;
  while ((hit = trigger.exec(text))) {
    const phrase = hit[1].split(/\s+(?:who|whom|to|with|at|in|for|based|having|that|which|from|across|on|and\s+(?:join|we))\b/i)[0];
    add(phrase);
  }

  // One bulleted title on its own is weaker evidence than a list, so it goes last. But
  // when it is the fuller form of something already found ("Email Marketing" from the
  // headline, "Email Marketing Executive" from the bullet), it replaces the shorter one.
  if (listed.length === 1 && !announcesList) {
    const before = roles.length;
    add(listed[0].title, listed[0].experience);
    if (roles.length > before) {
      const lone = roles[roles.length - 1];
      const shorter = roles.findIndex((role) => role !== lone && lone.title.toLowerCase().includes(role.title.toLowerCase()));
      if (shorter !== -1) roles.splice(shorter, 1, roles.pop());
    }
  }

  return roles;
}

function findCompany(lines, text) {
  for (const line of lines) {
    const m = stripBullet(line).match(/^(?:company|organi[sz]ation|employer|client)(?:\s+name)?\s*[:\-–]\s*(.+)$/i);
    if (m && !NOT_A_COMPANY.test(tidy(m[1], 60))) return tidy(m[1], 60);
  }
  const NAME = "([A-Z][\\w&.'-]*(?:\\s+[A-Z][\\w&.'-]*){0,3})";
  const patterns = [
    new RegExp(`(?:^|\\n)[^\\p{L}\\n]*${NAME}\\s+(?:is|are)\\s+(?:now\\s+|currently\\s+|actively\\s+)?(?:hiring|looking|recruiting|expanding)`, 'u'),
    new RegExp(`\\b(?:hiring|openings?|opportunit(?:y|ies)|roles?|positions?|join(?:\\s+us)?|team)\\s+(?:at|@|with)\\s+${NAME}`),
  ];
  for (const pattern of patterns) {
    const m = text.match(pattern);
    if (!m) continue;
    const name = tidy(m[1], 60);
    if (name && !NOT_A_COMPANY.test(name)) return name;
  }
  // A registered company name near the top of the post: "… || Acme Technologies Pvt Ltd || …"
  const registered = lines
    .slice(0, 8)
    .join('\n')
    .match(/([A-Z][\w&.'-]*(?:[ ]+[A-Z][\w&.'-]*){0,4}[ ]+(?:Pvt\.?[ ]*Ltd|Private[ ]+Limited|Limited|Ltd|Inc|LLP|LLC|Corp|GmbH))\b\.?/);
  if (registered) return tidy(registered[1], 60);
  return '';
}

function labelled(lines, label) {
  const pattern = new RegExp(`^(?:${label})\\s*[:\\-–]\\s*(.+)$`, 'i');
  for (const line of lines) {
    const m = stripBullet(line).match(pattern);
    if (m) return tidy(m[1], 60);
  }
  return '';
}

export function cleanPersonName(raw) {
  let name = (raw || '').split('\n')[0];
  name = name
    .replace(/^view\s+/i, '')
    .replace(/[’']s\s+(?:profile|graphic link).*$/i, '')
    .split('•')[0]
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\p{Extended_Pictographic}|\ufe0f/gu, '')
    .split(/[,|]/)[0]
    .replace(/\b(?:verified|premium|influencer)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  // LinkedIn often prints the name twice in a row (once for screen readers).
  const words = name.split(' ');
  if (words.length % 2 === 0) {
    const half = words.length / 2;
    if (words.slice(0, half).join(' ') === words.slice(half).join(' ')) name = words.slice(0, half).join(' ');
  }
  return name.length <= 60 ? name : '';
}

export function firstNameOf(fullName) {
  const first = (fullName || '').split(' ').find((part) => !HONORIFICS.test(part) && /\p{L}{2,}/u.test(part));
  if (!first) return '';
  return first === first.toUpperCase() ? first[0] + first.slice(1).toLowerCase() : first;
}

// When LinkedIn's markup gave no author, read it from the post's text: the name sits on
// or just above the line carrying the connection degree ("• 2nd"), the headline below it.
function authorFromText(fullText) {
  const lines = normalise(fullText).split('\n').map((l) => l.trim()).filter(Boolean);
  const degree = /(?:^|•\s*)(?:1st|2nd|3rd\+?|following)\b/i;
  const idx = lines.findIndex((l, i) => i < 14 && degree.test(l) && l.length < 80);
  if (idx === -1) {
    // A company page's post has a follower count under the name instead of a degree.
    const followers = lines.findIndex((l, i) => i > 0 && i < 8 && /^[\d,.]+\s*[KM]?\s+followers$/i.test(l));
    if (followers === -1) return { name: '', headline: '' };
    return { name: cleanPersonName(lines[followers - 1]), headline: lines[followers], isCompany: true };
  }
  let name = cleanPersonName(lines[idx]);
  if (!name || degree.test(name)) name = idx > 0 ? cleanPersonName(lines[idx - 1]) : '';
  const headline =
    lines
      .slice(idx + 1, idx + 5)
      .find((l) => !degree.test(l) && cleanPersonName(l) !== name && !/^\d+\s*(?:s|m|h|d|w|mo|yr)s?\b/i.test(l) && l.length > 3) || '';
  return { name, headline };
}

function findSubjectHint(lines) {
  for (const line of lines) {
    const m = stripBullet(line).match(/^(?:e-?mail\s+)?subject(?:\s+line)?\s*(?:format|should\s+be)?\s*[:\-–]\s*(.+)$/i);
    if (m) return m[1].replace(/^["'“”‘’]+|["'“”‘’.]+$/g, '').trim();
  }
  return '';
}

export function parsePost(extracted = {}) {
  const body = normalise(extracted.bodyText);
  const full = normalise(extracted.fullText);
  // A short commentary above a reshared post tells us little; read the whole card then.
  const text = body.length >= 120 || !full ? body : full;
  const lines = text.split('\n').map((l) => l.trim());

  // A job listing states its role, company and location outright, and its "author" is the
  // person under "Meet the hiring team", if there is one. Nothing is guessed from the text.
  const isJob = extracted.kind === 'job';

  let postedByCompany = false;
  let name = cleanPersonName(extracted.authorName);
  let headline = normalise(extracted.authorHeadline).split('\n')[0] || '';
  if (!isJob && (!name || !headline)) {
    // LinkedIn's current design gives the name through the profile link but has no
    // marker for the headline; the card's text has both.
    const guess = authorFromText(full || body);
    name = name || guess.name;
    headline = headline || guess.headline;
    postedByCompany = Boolean(guess.isCompany);
  }

  const emails = findEmails(text, extracted.mailtos || []);
  const experience = lines.map(experienceOn).find(Boolean) || '';
  const givenRole = normalise(extracted.role).split('\n')[0] || '';
  const roles = isJob && givenRole ? [{ title: givenRole, experience }] : findRoles(lines, text);

  let applyVia = 'unknown';
  if (emails.length) applyVia = 'email';
  else if (/\bDMs?\b|direct message|inbox me|message me|drop (?:me )?a message|ping me/i.test(text)) applyVia = 'dm';
  else if (/\bcomment/i.test(text)) applyVia = 'comment';

  return {
    kind: isJob ? 'job' : 'post',
    text,
    emails,
    roles,
    company: (isJob && normalise(extracted.company).split('\n')[0]) || findCompany(lines, text) || (postedByCompany ? name : ''),
    location: (isJob && normalise(extracted.location).split('\n')[0]) || labelled(lines, '(?:job\\s+|work\\s+)?location|based\\s+(?:in|at)'),
    experience,
    subjectHint: findSubjectHint(lines),
    applyVia,
    // A company is not greeted by "first name": "Hi Acme," would read wrong.
    poster: { name, firstName: postedByCompany ? '' : firstNameOf(name), headline },
    postUrl: extracted.postUrl || '',
    looksLikeHiring: isJob || /\bhiring\b|\bopenings?\b|\bvacanc|\bopen (?:positions?|roles?)\b|\blooking for\b|\bjob\b|\bresumes?\b|\bcv\b|\brecruit/i.test(text),
  };
}
