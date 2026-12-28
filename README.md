# HireMail

A Chrome extension for applying to jobs posted on LinkedIn. Scroll to a hiring post, click the HireMail icon, and a side panel opens with the email already written: recipient, subject, message and your resume attached. Press **Send email** and it goes out from your Gmail. You never open Gmail.

Drafting is free. It uses text rules and a template filled from your saved details, not AI.

## Install

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Press **Load unpacked** and choose the `hiremail-extension` folder.
4. Pin HireMail to the toolbar (puzzle icon, then the pin).

The settings page opens by itself the first time.

## One-time setup

In the settings page:

1. **Your details**: name, job title, years of experience, skills, phone, LinkedIn link.
2. **Resume**: choose your PDF or Word file (up to 5 MB).
3. **Gmail**: press **Connect Gmail** and allow it on Google's screen. HireMail asks only for permission to send email. It cannot read your inbox.

   That one-button version needs the extension to ship with a Google client ID (next section). Without one, the settings page shows six steps for creating your own Google Cloud client instead, which is free and takes about five minutes. The redirect address to paste into Google Cloud is:

   `https://eapjhdlkbppnecemcocbbmikbiaimebl.chromiumapp.org/`

## Shipping one Google client for everyone

Google needs a Google Cloud "client" behind every sign-in, and an extension cannot create one in somebody else's Google account. What it can do is share one: whoever hands out the extension creates a single client, and everyone else only presses Connect Gmail.

1. Do the six Google Cloud steps once, in your own Google account (they are on the settings page while no client is built in).
2. Paste the Client ID into `hiremail-extension/lib/config.js`, between the quotes of `BUILT_IN_GOOGLE_CLIENT_ID`.
3. Reload the extension. The settings page now shows only the Connect Gmail button; the six steps fold away under "Use your own Google client instead".

The client ID is public by design and safe to ship. There is no client secret in the extension.

Google limits who can connect, depending on the state of your Google Cloud app (Google Auth Platform, Audience):

| State | Who can connect | What they see |
| --- | --- | --- |
| Testing | Only the Google accounts you add as test users, up to 100 | A "not verified" notice, then the permission screen |
| In production, not verified | Anyone, until 100 people in total have connected. The cap is for the life of the project | A "Google hasn't verified this app" warning to click through |
| In production, verified | Anyone | Only the permission screen |

Verification is free. "Send email on your behalf" is in Google's "sensitive" group, not the "restricted" one, so there is no paid security assessment. Google asks for a public home page and a privacy policy on a domain you own, and a short video showing how the permission is used, and says the review can take up to 10 days.

Two things to know before you publish to the Chrome Web Store:

- The store gives the extension a new ID, so the redirect address changes. Add the new address (`https://<store id>.chromiumapp.org/`) to the same client under Authorized redirect URIs.
- Whether Google's reviewers accept a `chromiumapp.org` redirect address for a verified app is not something this project has tested. If they do not, the sign-in has to move to Chrome's built-in one (`chrome.identity.getAuthToken` with a "Chrome extension" client), which is a small change in `lib/gmail.js`.

## Daily use

1. On LinkedIn, scroll until the hiring post is in the middle of the screen.
2. Click the HireMail icon. The panel shows who posted, the role, and the draft.
3. If the post lists several roles, click the one you want.
4. Check the draft, edit anything, press **Send email**.

For the next post, scroll to it and press **Read the post on screen**, the blue button at the top of the panel. The refresh icon next to the settings gear does the same, and so does clicking the HireMail icon again.

When a post has no email address (many say "DM me" or "comment below"), the "To" box is empty and the panel says so. Type the address if you know it, or press **Copy message** and paste the text into a LinkedIn message.

If the panel picks the wrong post or finds none, select the post's text with your mouse and press **Read the post on screen** again, or use **Paste post text instead**.

## Cost

| Part | Cost |
| --- | --- |
| Reading the post and writing the draft | Free |
| Sending through Gmail | Free |
| Google Cloud client | Free |
| AI rewriting (optional, off by default) | Billed to your own Anthropic API key, about 1 to 2 US cents per rewrite with the default model |

To use AI rewriting, paste an Anthropic API key under **AI rewriting** in settings. A **Rewrite with AI** button then appears in the panel. With the box empty, the extension never contacts any AI service.

## Where your data goes

- Your details, resume and settings are stored in Chrome on this computer only.
- The email and resume go to Gmail when you press Send.
- The Google sign-in token is kept in memory and is gone when Chrome closes.
- With an AI key set, the post text and your details go to Anthropic when a rewrite runs. The default model, `claude-opus-5-6`, requires Anthropic's standard 30-day data retention.

## Limits

- The post reader was checked against LinkedIn's live feed and post search in December 2026. LinkedIn changes its page structure often. The post reader has three ways to find a post (known containers, a layout guess, selected text) plus the paste box, but a LinkedIn redesign can still break the automatic path.
- Google signs you in for about an hour at a time. After that the extension renews silently when your Google session is still open, and shows Google's window when it is not.
- On a work or school Google account, your administrator may block sign-in for an app you created yourself. A personal Gmail account works.

## Files

```
hiremail-extension/
  manifest.json      extension definition
  background.js      opens the panel when the icon is clicked
  panel.html/.js     the side panel
  options.html/.js   the settings page
  ui.css             styles for both
  lib/extract.js     finds the post on the LinkedIn page
  lib/parser.js      pulls role, company, email, poster out of the text
  lib/template.js    fills the email template
  lib/mime.js        builds the raw email with the attachment
  lib/config.js      The publisher's built-in Google client ID (empty by default)
  lib/gmail.js       Google sign-in and sending
  lib/ai.js          optional AI rewrite
tests/               logic tests, run with: node --test tests/logic.test.mjs
```
