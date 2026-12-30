# HireMail

A Chrome extension for applying to jobs posted on LinkedIn. Scroll to a hiring post, click the HireMail icon, and a side panel opens with the email already written: recipient, subject, message and your resume attached. Press **Send email** and it goes out from your Gmail. You never open Gmail.

A second tab, **Messages**, drafts replies to LinkedIn messages from a few presets and puts them in LinkedIn's message box for you to send.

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

**Job listings.** The same button works on LinkedIn's Jobs pages (a job's own page, or a job opened from search results). It reads the title, company, location and description, and when the listing has a "Meet the hiring team" section, the person named there becomes the one you write to. Most listings give no email address; the panel then points you to the Messages tab to write to the hiring person on LinkedIn.

**Undo.** After you press Send, the email waits five seconds and an Undo button shows. Press it and nothing is sent. The email leaves only when the five seconds are up and the panel is still open. This can be switched off in settings.

**Test email.** "Send a test to myself", under the buttons, sends the email exactly as written, with the resume, to your own address with "[Test]" in the subject. It goes to nobody else and is not counted.

**Keyboard shortcut.** Alt+Shift+H (Option+Shift+H on a Mac) opens the panel and reads what is on screen; press it again for the next post. Settings shows the shortcut and a button to change it. In the email, Ctrl+Enter (Cmd+Enter on a Mac) presses Send.

**Weekly count.** The top of the Email tab shows how many application emails you have sent this week, for example "5 mails sent". Weeks start on Monday. Test emails are not counted.

When a post has no email address (many say "DM me" or "comment below"), the "To" box is empty and the panel says so. Type the address if you know it, or press **Copy message** and paste the text into a LinkedIn message.

If the panel picks the wrong post or finds none, select the post's text with your mouse and press **Read the post on screen** again, or use **Paste post text instead**.

## LinkedIn messages

The **Messages** tab at the top of the panel drafts replies to LinkedIn messages, and first messages.

1. Open the conversation on LinkedIn, either on the Messaging page or as a chat window at the bottom of the screen.
2. Open the Messages tab and press **Read the conversation**. The panel shows who it is with and the conversation from both sides, in a box you can scroll, newest message at the bottom. It shows what LinkedIn has loaded in the chat window, up to the latest 30 messages.
3. Pick what you want to say (Interested, Tell me more, Schedule a call, Not right now, Not a fit, Follow up), a tone (Professional, Friendly, Casual, Assertive) and a length (Short, Medium, Long). Each choice redrafts the message at once from a template.
4. Edit the draft if you like, then press **Put in the LinkedIn message box**. The text appears in LinkedIn's box. HireMail never presses Send: you read it there and send it yourself.

When a conversation has nothing in it yet, the presets change to first messages: Ask about a role, Ask for a referral, Introduce myself. If the Email tab has read a hiring post, the first message uses that post's role, company and poster's name.

With an AI turned on (next section), a **Write with AI** button appears. It reads the conversation that was read (the latest 30 messages with an Anthropic key, the latest 10 with Chrome's built-in AI), not only the last message, and follows anything you type under "Extra instructions for the AI".

If the panel opens on LinkedIn's Messaging page it starts on the Messages tab; anywhere else it starts on Email. The refresh icon reads whichever tab is showing.

## AI writing (optional)

Templates write every draft for free. An AI can rewrite a draft to fit the post or conversation more closely, and there are two ways to turn one on in settings:

| Option | Needs | Cost | Where the text goes |
| --- | --- | --- | --- |
| Chrome's built-in AI | A recent desktop Chrome, about 22 GB of free disk space, a one-time model download | Free | Nowhere: the model runs on your computer |
| Your own Anthropic API key | A key from Anthropic | About 1 to 2 US cents per email with the default model, less per message | To Anthropic |

If both are set up, the key is used.

**ChatGPT and Claude subscriptions cannot be connected from the extension as it stands.** This was checked against both companies' documentation in December 2026:

- Claude: Anthropic does not permit third-party apps to offer Claude sign-in or to send requests through a person's Free, Pro, Max or Ultra plan. An API key is the only supported route.
- ChatGPT: OpenAI does let open-source tools use a person's ChatGPT plan ("Continue with ChatGPT"), but that flow is built for programs that run on the computer. The sign-in must return to a small local listener, and OpenAI asks that the tokens be kept out of browser storage. A browser extension alone cannot meet either condition. It would need a small helper program installed next to Chrome, or approval as an OpenAI commercial partner.

## Cost

| Part | Cost |
| --- | --- |
| Reading the post and writing the draft | Free |
| Sending through Gmail | Free |
| Google Cloud client | Free |
| Drafting LinkedIn messages from the presets | Free |
| AI writing with Chrome's built-in AI (optional) | Free |
| AI writing with your own Anthropic API key (optional) | Billed to that key, about 1 to 2 US cents per email with the default model |

With no key set, the extension never contacts any AI service.

## Where your data goes

- Your details, resume and settings are stored in Chrome on this computer only.
- The email and resume go to Gmail when you press Send.
- The Google sign-in token is kept in memory and is gone when Chrome closes.
- A short log of the emails you sent (time, address, role, company) is kept in Chrome on this computer for the weekly count. It is sent nowhere.
- A LinkedIn conversation is read only when you press Read the conversation, and is kept in the panel only while it is open.
- With Chrome's built-in AI, the post or conversation is processed on your computer and sent nowhere.
- With an Anthropic key set, the post or conversation and your details go to Anthropic when an AI draft runs. A conversation includes what the other person wrote. The default model, `claude-opus-5-6`, requires Anthropic's standard 30-day data retention.

## Limits

- The post reader was checked against LinkedIn's live feed and post search in December 2026. LinkedIn changes its page structure often. The post reader has three ways to find a post (known containers, a layout guess, selected text) plus the paste box, but a LinkedIn redesign can still break the automatic path.
- LinkedIn draws its chat inside a hidden section of the page (a shadow root), and sometimes inside a frame. The conversation reader looks through both. It has been run against mock pages built that way, not yet against live LinkedIn by this project's tests. If the text does not arrive in the message box, the message is copied instead so you can paste it.
- Job listings: reading the title, company, location and description was checked on LinkedIn's live Jobs pages in December 2026. The "Meet the hiring team" part has only been run against mock pages, because none of the live listings checked had one.
- The keyboard shortcut is set when the extension is installed. If another extension already uses the same keys, Chrome leaves it unset; set one from the settings page.
- Google signs you in for about an hour at a time. After that the extension renews silently when your Google session is still open, and shows Google's window when it is not.
- On a work or school Google account, your administrator may block sign-in for an app you created yourself. A personal Gmail account works.

## Files

```
hiremail-extension/
  manifest.json      extension definition
  background.js      opens the panel when the icon is clicked
  panel.html/.js     the side panel, and its Email tab
  messages.js        the Messages tab
  options.html/.js   the settings page
  ui.css             styles for both
  lib/extract.js     finds the post, or the job listing, on the LinkedIn page
  lib/parser.js      pulls role, company, email, poster out of the text
  lib/template.js    fills the email template
  lib/mime.js        builds the raw email with the attachment
  lib/config.js      The publisher's built-in Google client ID (empty by default)
  lib/gmail.js       Google sign-in and sending
  lib/ai.js          optional AI writing: Chrome's built-in AI or an Anthropic key
  lib/thread.js      reads the open LinkedIn conversation and fills its message box
  lib/replies.js     message presets, tones and lengths
  lib/tab.js         which browser tab the panel works with
  lib/ui.js          small helpers shared by the two tabs
  lib/stats.js       the weekly count of sent emails
tests/               logic tests, run with: node --test tests/logic.test.mjs
```
