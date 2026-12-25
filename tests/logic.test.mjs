// Run with: node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';

import { parsePost, findEmails, cleanPersonName, firstNameOf } from '../hiremail-extension/lib/parser.js';
import { buildDraft, render, matchSkills, subjectFromHint } from '../hiremail-extension/lib/template.js';
import { buildMime, encodeHeaderText } from '../hiremail-extension/lib/mime.js';
import { clientIdFor, hasBuiltInClient } from '../hiremail-extension/lib/gmail.js';
import { analyticsPost, paymentsPost, multiRolePost, profile } from './samples.mjs';

const decode = (base64) => Buffer.from(base64.replace(/\s+/g, ''), 'base64').toString('utf8');

test('single-role post: role, location, experience, poster, no email', () => {
  const post = parsePost(analyticsPost);
  assert.equal(post.roles[0].title, 'Senior Manager – Business Analytics & Insights');
  assert.equal(post.roles.length, 1);
  assert.equal(post.location, 'Hyderabad');
  assert.equal(post.experience, '13+ Years');
  assert.equal(post.poster.firstName, 'Rohan');
  assert.deepEqual(post.emails, []);
  assert.equal(post.company, '', 'the recruiter works at a staffing firm; the post names no employer');
  assert.equal(post.looksLikeHiring, true);
});

test('post asking for a DM: role from the headline, apply by DM', () => {
  const post = parsePost(paymentsPost);
  assert.equal(post.roles[0].title, 'Payment Rails Integration');
  assert.equal(post.location, 'Bangalore');
  assert.equal(post.applyVia, 'dm');
  assert.deepEqual(post.emails, []);
  assert.equal(post.poster.firstName, 'Meera');
});

test('multi-role post: every role with its experience, email, company, subject format', () => {
  const post = parsePost(multiRolePost);
  assert.deepEqual(
    post.roles.map((r) => r.title),
    [
      'Senior Analyst – Business Analytics',
      'Analyst – Customer Facing Effectiveness',
      'Senior Analyst – Customer Facing Effectiveness',
      'Senior Analyst – Reporting Solutions',
      'Senior Analyst – Data & Process Management',
      'Manager – Data & Process Management',
    ],
  );
  assert.equal(post.roles[0].experience, '3–5 years');
  assert.equal(post.roles[5].experience, '4–7 years');
  assert.deepEqual(post.emails, ['kiran.joshi@example.com']);
  assert.equal(post.company, 'Novacare');
  assert.equal(post.applyVia, 'email');
  assert.equal(post.subjectHint, 'Position Name | Years of Experience (YOE)');
});

test('draft for the multi-role post follows the subject format the post asks for', () => {
  const post = parsePost(multiRolePost);
  const draft = buildDraft({ profile, post, role: post.roles[0].title, company: post.company, attachResume: true });
  assert.equal(draft.subject, 'Senior Analyst – Business Analytics | 4 years');
  assert.equal(draft.subjectFollowsPost, true);
  assert.match(draft.body, /^Hi Kiran,/);
  assert.match(draft.body, /opening for Senior Analyst – Business Analytics at Novacare and would like to apply\./);
  assert.match(draft.body, /I am a Senior Data Analyst with 4 years of experience in SQL, Python, Tableau and Power BI\./);
  assert.match(draft.body, /My notice period is 30 days\./);
  assert.match(draft.body, /My resume is attached\./);
  assert.match(draft.body, /Regards,\nAsha Rao\n\+91 90000 00000\nhttps:\/\/www\.linkedin\.com\/in\/asha-rao$/);
});

test('draft mentions only the skills the user listed that the post asks for', () => {
  const post = parsePost(analyticsPost);
  const draft = buildDraft({ profile, post, role: post.roles[0].title, company: '', attachResume: false });
  assert.equal(draft.subject, 'Application for Senior Manager – Business Analytics & Insights | Asha Rao');
  assert.match(draft.body, /The post mentions SQL, Python, Tableau and Databricks, which/);
  assert.doesNotMatch(draft.body, /Power BI, which/);
  assert.match(draft.body, /opening for Senior Manager – Business Analytics & Insights in Hyderabad and/);
  assert.doesNotMatch(draft.body, /resume is attached/);
});

test('an empty profile still gives a sendable draft with no holes', () => {
  const post = parsePost(paymentsPost);
  const draft = buildDraft({ profile: {}, post, role: '', company: '', attachResume: false });
  assert.equal(draft.subject, 'Application for the role you posted');
  assert.doesNotMatch(draft.body, /[{}[\]]|undefined|null/);
  assert.doesNotMatch(draft.body, /\n{3,}/);
  assert.match(draft.body, /^Hi Meera,\n\nI saw your LinkedIn post about the opening in Bangalore and would like to apply\./);
});

test('emails: plain, mailto, obfuscated, trailing punctuation, duplicates', () => {
  assert.deepEqual(findEmails('Send CV to hr@acme.co.in. Or HR@acme.co.in'), ['hr@acme.co.in']);
  assert.deepEqual(findEmails('reach me: jane [at] acme [dot] com'), ['jane@acme.com']);
  assert.deepEqual(findEmails('no address here', ['a.b@x.io']), ['a.b@x.io']);
});

test('author names are cleaned and the author is found in raw card text', () => {
  assert.equal(cleanPersonName('Kiran Joshi Kiran Joshi'), 'Kiran Joshi');
  assert.equal(cleanPersonName('Priya Shah (She/Her) • 2nd'), 'Priya Shah');
  assert.equal(firstNameOf('Dr. ANITA Desai'), 'Anita');
  const post = parsePost({
    fullText: `Feed post\nKiran Joshi\n • 2nd\nSenior Analyst - Novacare | Ex - Orbis\n4h • Edited •\n\n${multiRolePost.bodyText}\n\nLike\nComment\nRepost\nSend`,
  });
  assert.equal(post.poster.name, 'Kiran Joshi');
  assert.equal(post.poster.headline, 'Senior Analyst - Novacare | Ex - Orbis');
  assert.equal(post.roles.length, 6);
});

test('labelled roles and "X is hiring" phrasing', () => {
  const post = parsePost({ bodyText: 'Acme Labs is hiring!\n\nRole: Backend Engineer (Go)\nLocation: Remote\nShare your CV at careers@acmelabs.dev and mention your notice period in the mail.' });
  assert.equal(post.roles[0].title, 'Backend Engineer (Go)');
  assert.equal(post.company, 'Acme Labs');
  assert.deepEqual(post.emails, ['careers@acmelabs.dev']);
});

test('requirement bullets that mention managers are not mistaken for roles', () => {
  const post = parsePost({ bodyText: 'We are hiring a Product Designer to join us.\n\n• Work with product managers to define the roadmap\n• Partner with engineers on delivery\n\nDM me.' });
  assert.deepEqual(post.roles.map((r) => r.title), ['Product Designer']);
});

test('template: optional parts, fallbacks and plain brackets', () => {
  assert.equal(render('Hi {firstName|there},[ re {role}][ at {company}]', { role: 'QA Lead' }), 'Hi there, re QA Lead');
  assert.equal(render('Keep [this] as is, {name}', { name: 'A' }), 'Keep [this] as is, A');
  assert.equal(render('Regards,\n{name}\n[{phone}]\n[{linkedin}]', { name: 'A', linkedin: 'L' }), 'Regards,\nA\nL', 'a line of left-out parts leaves no gap');
  assert.equal(render('{a}', { a: '{b}', b: 'leak' }), '{b}', 'a value is never treated as template text');
  assert.deepEqual(matchSkills('C++, Go, SQL', 'Strong C++ and NoSQL needed, Golang a plus'), ['C++']);
});

test('subject format from a post is only used when its parts are recognised', () => {
  const vars = { role: 'Data Analyst', years: '4 years', name: 'Asha Rao', notice: '' };
  assert.equal(subjectFromHint('Name - Role - Notice Period', vars), 'Asha Rao - Data Analyst - Notice Period');
  assert.equal(subjectFromHint('Application for Senior Analyst role', vars), '');
});

test('MIME: headers, UTF-8 body and attachment survive the round trip', () => {
  const mime = buildMime({
    fromEmail: 'asha@example.com',
    fromName: 'Asha Rao',
    to: 'kiran@example.com',
    subject: 'Senior Analyst – Business Analytics | 4 years',
    body: 'Hi Kiran,\n\nNaïve test – ₹ ✓',
    attachment: { name: 'Asha Rao Resume.pdf', type: 'application/pdf', data: Buffer.from('%PDF-1.4 fake').toString('base64') },
  });
  assert.match(mime, /^From: "Asha Rao" <asha@example\.com>\r\nTo: kiran@example\.com\r\nSubject: =\?UTF-8\?B\?/);
  assert.ok(/^[\x00-\x7f]*$/.test(mime), 'the raw message is pure ASCII');
  assert.ok(mime.split('\r\n').every((line) => line.length <= 78), 'no line is longer than 78 characters');

  const subject = [...mime.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => decode(m[1])).join('');
  assert.equal(subject, 'Senior Analyst – Business Analytics | 4 years');

  const boundary = mime.match(/boundary="([^"]+)"/)[1];
  const parts = mime.split(`--${boundary}`);
  assert.equal(parts.length, 4);
  assert.equal(decode(parts[1].split('\r\n\r\n')[1]), 'Hi Kiran,\r\n\r\nNaïve test – ₹ ✓');
  assert.match(parts[2], /Content-Disposition: attachment; filename="Asha Rao Resume\.pdf"/);
  assert.equal(decode(parts[2].split('\r\n\r\n')[1]), '%PDF-1.4 fake');
});

test('MIME: bad recipients are refused and header injection is neutralised', () => {
  assert.throws(() => buildMime({ fromEmail: 'a@b.co', to: 'not-an-email', subject: 's', body: 'b' }));
  const mime = buildMime({ fromEmail: 'a@b.co', to: 'x@y.co', subject: 'Hello\r\nBcc: evil@z.co', body: 'b' });
  assert.doesNotMatch(mime, /\r\nBcc:/);
  assert.equal(encodeHeaderText('plain'), 'plain');
});

test('post shaped like LinkedIn\'s current design: lone bulleted title, "Exp." label, registered company name', () => {
  const post = parsePost({
    authorName: 'Komal Pandey',
    authorHeadline: '',
    mailtos: ['careers@examplecorp.com'],
    fullText: 'Feed post\n\nKomal Pandey\n\n • 3rd+\n\nTeam Lead- Talent Acquisition || HR || Examplecorp Technologies Pvt. Ltd\n\n3d • Edited •\n\nFollow\n\nHiring For Email Marketing',
    bodyText:
      '#EmailMarketing\n#WFH\n\nHiring For Email Marketing || Examplecorp Technologies Pvt Ltd || Work From Home\n\n✅ Email Marketing Executive  (Completely Work From Home)\n👩‍💻 Exp. Required :- 1+ Years\n🖼️ Working Days:- Monday To Friday\n\n✔️ Requirement :-\nNeed to generate SEO Leads.\n\n👩‍💼 Interested Candidate can share their resume on careers@examplecorp.com or can directly contact me on 9000000000',
  });
  assert.deepEqual(post.roles.map((r) => r.title), ['Email Marketing Executive']);
  assert.equal(post.experience, '1+ Years');
  assert.equal(post.company, 'Examplecorp Technologies Pvt Ltd');
  assert.deepEqual(post.emails, ['careers@examplecorp.com']);
  assert.equal(post.poster.firstName, 'Komal');
  assert.equal(post.poster.headline, 'Team Lead- Talent Acquisition || HR || Examplecorp Technologies Pvt. Ltd', 'headline read from the card text');
});

test('a company page\'s post: the company is the employer and is not greeted by first name', () => {
  const post = parsePost({
    fullText: 'Feed post\nNorthwind Labs\n12,480 followers\n2d •\nFollow\nWe are growing the data team.\n\nRole: Analytics Engineer\nSend your CV to jobs@northwind.example\n\n34\n5 comments',
  });
  assert.equal(post.poster.name, 'Northwind Labs');
  assert.equal(post.poster.firstName, '');
  assert.equal(post.company, 'Northwind Labs');
  assert.equal(post.roles[0].title, 'Analytics Engineer');
});

test('Google client: a built-in one means no setup, and a user\'s own one wins over it', () => {
  const builtIn = '111-shared.apps.googleusercontent.com';
  const own = '222-mine.apps.googleusercontent.com';
  assert.equal(clientIdFor({ clientId: '' }, builtIn), builtIn);
  assert.equal(clientIdFor({ clientId: ` ${own} ` }, builtIn), own);
  assert.equal(clientIdFor({ clientId: 'not a client id' }, builtIn), builtIn);
  assert.equal(clientIdFor({ clientId: own }, ''), own);
  assert.equal(clientIdFor({ clientId: '' }, ''), '');
  assert.equal(clientIdFor(undefined, ''), '');
  assert.equal(hasBuiltInClient(builtIn), true);
  assert.equal(hasBuiltInClient(''), false);
  assert.equal(hasBuiltInClient('paste-your-client-id-here'), false);
});
