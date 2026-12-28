// Fills the email templates from the parsed post and the user's saved details.
//
// Template syntax:
//   {role}            replaced by the value, or by nothing when there is none
//   {firstName|there} the text after | is used when there is no value
//   [ at {company}]   the whole bracket is dropped when a value inside it is missing

export const DEFAULT_SUBJECT = 'Application for {role|the role you posted}[ at {company}][ | {name}]';

export const DEFAULT_BODY = `Hi {firstName|there},

I saw your LinkedIn post about the opening[ for {role}][ at {company}][ in {location}] and would like to apply.

{pitch}

[The post mentions {matchedSkills}, which I have hands-on experience with. ][My notice period is {notice}.]

[{resumeNote} ]I would be glad to share more details or get on a call at a time that suits you.

Regards,
{name}
[{phone}]
[{linkedin}]`;

export const RESUME_NOTE = 'My resume is attached.';

const TOKEN = /\[([^[\]]*)\]|\{(\w+)(?:\|([^}]*))?\}/g;
const PLACEHOLDER = /\{(\w+)(?:\|([^}]*))?\}/g;

const DROPPED = '\u0000'; // marks where an optional part was left out

const valueOf = (vars, key) => String(vars[key] ?? '').trim();

export function render(template, vars) {
  const fill = (text) => text.replace(PLACEHOLDER, (_, key, fallback) => valueOf(vars, key) || fallback || '');
  const filled = (template || '').replace(TOKEN, (whole, group) => {
    if (group === undefined) return fill(whole);
    const inside = [...group.matchAll(PLACEHOLDER)];
    if (!inside.length) return whole; // plain square brackets, not an optional part
    const complete = inside.every(([, key, fallback]) => valueOf(vars, key) || fallback);
    return complete ? fill(group) : DROPPED;
  });
  return filled
    .split('\n')
    // A line that held nothing but left-out parts disappears instead of leaving a gap.
    .filter((line) => !(line.includes(DROPPED) && !line.replaceAll(DROPPED, '').trim()))
    .map((line) => line.replaceAll(DROPPED, ''))
    .map((line) => line.replace(/[ \t]+$/, '').replace(/^\s*\|\s*/, '').replace(/\s*\|\s*$/, '').replace(/ {2,}/g, ' '))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

export function splitSkills(skills) {
  return (skills || '')
    .split(/[,\n;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

// The user's own skills that the post asks for. Only skills the user listed can appear
// in the email, so the draft never claims something they did not tell us.
export function matchSkills(skills, postText, limit = 5) {
  const matched = [];
  for (const skill of splitSkills(skills)) {
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu');
    if (pattern.test(postText || '')) matched.push(skill);
    if (matched.length === limit) break;
  }
  return matched;
}

export function yearsText(years) {
  const value = String(years ?? '').trim();
  if (!value) return '';
  if (/[a-z]/i.test(value)) return value;
  return `${value} ${Number(value) === 1 ? 'year' : 'years'}`;
}

export function introFor(profile) {
  const title = (profile.title || '').trim();
  const years = yearsText(profile.years);
  const skills = splitSkills(profile.skills).slice(0, 4);
  const article = /^[aeiou]/i.test(title) ? 'an' : 'a';
  if (title && years) {
    return `I am ${article} ${title} with ${years} of experience${skills.length ? ` in ${joinList(skills)}` : ''}.`;
  }
  if (title) return `I currently work as ${article} ${title}.`;
  if (years) return `I have ${years} of experience${skills.length ? ` in ${joinList(skills)}` : ''}.`;
  return '';
}

export function buildVars({ profile = {}, post = {}, role = '', company = '', attachResume = false }) {
  const location = /^(?:remote|hybrid|wfh|work from home|on-?site|pan india|anywhere|multiple)/i.test(post.location || '')
    ? ''
    : post.location || '';
  return {
    firstName: post.poster?.firstName || '',
    posterName: post.poster?.name || '',
    role,
    company,
    location,
    name: profile.name || '',
    title: profile.title || '',
    years: yearsText(profile.years),
    skills: joinList(splitSkills(profile.skills)),
    matchedSkills: joinList(matchSkills(profile.skills, post.text)),
    pitch: (profile.pitch || '').trim() || introFor(profile),
    notice: profile.notice || '',
    phone: profile.phone || '',
    linkedin: profile.linkedin || '',
    portfolio: profile.portfolio || '',
    resumeNote: attachResume ? RESUME_NOTE : '',
  };
}

// Some posts say how the subject line must look, e.g.
// "Email Subject: Position Name | Years of Experience (YOE)". Fill that format in.
export function subjectFromHint(hint, vars) {
  if (!hint) return '';
  const fields = [
    [/^(?:(?:job|applied|position|role)\s+)?(?:position|role|title|profile|designation)(?:\s+(?:name|title|applied(?:\s+for)?))?$/, vars.role],
    [/^(?:total\s+|relevant\s+)?(?:years?\s+of\s+)?(?:experience|exp|yoe)(?:\s+in\s+years)?$/, vars.years],
    [/^(?:your\s+|full\s+|candidate(?:'s)?\s+)?name$/, vars.name],
    [/^notice(?:\s+period)?$|^np$/, vars.notice],
  ];
  let mapped = 0;
  const parts = hint.split(/(\s*[|/;,]\s*|\s+[-–—]\s+)/).map((part, i) => {
    if (i % 2) return part; // a separator
    const key = part.replace(/\([^)]*\)/g, '').replace(/[<>[\]{}"'“”‘’]/g, '').trim().toLowerCase();
    const field = fields.find(([pattern]) => pattern.test(key));
    if (!field) return part;
    mapped++;
    return field[1] || part; // nothing saved for it: leave the post's wording so the gap shows
  });
  return mapped ? parts.join('').trim() : '';
}

export function buildDraft({ profile, templates = {}, post, role, company, attachResume }) {
  const vars = buildVars({ profile, post, role, company, attachResume });
  const hinted = subjectFromHint(post?.subjectHint, vars);
  return {
    subject: hinted || render(templates.subject || DEFAULT_SUBJECT, vars),
    body: render(templates.body || DEFAULT_BODY, vars),
    subjectFollowsPost: Boolean(hinted),
  };
}
