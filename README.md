# Spellit

**Chrome for macOS** · [Install](#install-or-update) · [Screenshots](#inside-the-side-panel) · [Privacy and cost](#privacy-and-cost) · [MIT License](LICENSE)

Spellit checks spelling, grammar, punctuation, clarity and tone as you write in **Google Docs** and **Gmail**, and in **LinkedIn**, **GitHub** and **Notion** when you turn them on. Hover over a purple underline to see the corrected sentence. Click **Accept** or press **⌘S** to apply it. Press **⌘D** to dismiss it.

![Spellit underlines “look” in a draft, previews “The new design looks great on mobile.” and applies the correction.](docs/images/spellit.gif)

Spellit uses your own OpenAI API key with [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna). The key stays in macOS Keychain. With live checking on, Spellit sends edited paragraphs to OpenAI after a typing pause.

## Install or update

Spellit requires macOS, desktop Google Chrome 116 or newer, and the Xcode Command Line Tools with Swift 5.7 or newer. Run `xcode-select --install` if you need the tools.

1. Extract the ZIP or use your checkout. Choose a permanent location. When upgrading, keep the same `extension` folder path so Chrome retains the existing extension ID and can migrate your key.
2. Run `./macos/install.command` in Terminal from the project root. This builds and locally signs a Swift helper and registers it with Chrome for the current macOS user. The installer authorizes only the unpacked extension ID derived from this checkout. Repeat this step if you move the folder or update the helper.
3. Open `chrome://extensions` in Chrome. Click **Reload** on the existing Spellit installation. For a first installation, turn on **Developer mode**, choose **Load unpacked** and select the `extension` folder. Allow Chrome to communicate with native applications for the Keychain integration.
4. Open Spellit. If an earlier version saved your key, open **Settings → OpenAI API key** and look for **Saved in macOS Keychain**. Otherwise the welcome screen asks for your key. Enter a [dedicated API key](https://platform.openai.com/api-keys) with credit, Responses API write permission and access to `gpt-6-luna`. A ChatGPT subscription doesn’t include API access. Saving the key makes no API call.
5. Allow site access to `mail.google.com` for Gmail support. Starting with 1.7.0, clicking **Reload** in Chrome updates Spellit in open Docs and Gmail tabs in place. The extension uses Chrome’s `scripting` permission on these sites. Your draft, selection and scroll position stay in the page. Old popups and underlines clear. Type or press **⌘S** to check again. A Doc opened before Spellit was first installed may need one page refresh to enable canvas text annotations.

## Check as you type

Live checking defaults to on once you connect a key. The panel can stay closed. Try typing “Pricing isn’t mention anywhere.” in an editable Doc or a Gmail draft. Pause for 1.2 seconds plus the API response time. Hover over the marked word or click its purple underline. The card shows the full sentence with the proposed change highlighted. Choose **Accept** to apply that change. Use Undo in Docs or Gmail to reverse an edit.

- **Pause** by switching off **Check as I type** in Settings or using the same switch on the main screen. This clears the underlines on every website. Previously submitted requests may still be billed.
- **Scope** is up to three changed paragraphs per typing pause, up to 4,000 UTF-16 units each. A request can include surrounding text in the same paragraph. Opening a document or draft or scrolling alone does not trigger a check. Use the side panel for existing writing, large pastes or longer paragraphs.
- **Gmail** checks the message body in desktop compose windows and replies. It skips recipients, subjects, inbox messages, block quotes and Gmail-marked signatures and reply history. Unmarked text you paste or edit can be included. Underlines appear over the active draft and stay out of the email. Spellit never clicks Send.
- **LinkedIn** checks posts, comments and messages as you write them. It never changes a mention.
- **GitHub** checks Markdown in issues, pull requests, comments, discussions and releases. It skips titles, code blocks, quotes, tables, HTML comments and every other text box, such as code editors and secrets. It also skips lines indented by four or more spaces, and the rest of a comment when it can’t tell where a code block ends. Text inside inline code is still sent with its line.
- **Notion** checks each block you edit on a page. It skips page titles, comments and code blocks, and sends equations as a placeholder.
- **Compatibility** depends on the text annotations and editor events provided by the desktop Docs canvas. Complex layouts, mixed text directions, line wrapping and changes to Docs can interfere with positioning. Spellit checks the selected words before pasting, then waits up to 3.5 seconds for the expected paragraph to appear. Only a matching paragraph confirms an inline fix. If Spellit offers **Copy fix**, check the document before pasting to avoid repeating an edit.
- **Formatting** can change in a replaced span because Spellit inserts plain text. Review edits involving links or mixed formatting.

## Inside the side panel

Review a selection or paste a passage to check it. The panel shows each suggested change, the reason for it, and your cumulative token usage and estimated cost. Open **Settings** to choose which suggestions you want.

<p align="center">
  <img src="docs/images/review.png" width="46%" alt="A passage with grammar and spelling suggestions, token counts and estimated cost">
  &nbsp;
  <img src="docs/images/settings.png" width="46%" alt="Spellit settings with switches for each suggestion type and strength sliders for clarity and tone">
</p>

*The demo uses a simulated Gmail draft. All three captures show the extension with sample text and simulated OpenAI responses and usage.*

## Customize Spellit

Open **Settings** in the side panel. Preferences save automatically in this Chrome profile. Changing a writing preference clears old inline results in open tabs. Type or press **⌘S** to check again. A review already open in the panel keeps its existing suggestions until you run a new check.

- **Websites** enables each site independently. Google Docs and Gmail start on. LinkedIn, GitHub and Notion start off, and Chrome asks for access when you turn one on. Turning a site off disables automatic checks, underlines and Spellit shortcuts there. For LinkedIn, GitHub and Notion it also removes that access. With Google Docs or Gmail off, you can still import a selection manually. To pause only automatic checks, use **Check as I type**.
- **Suggestion types and strength** lets you choose spelling, grammar, punctuation, clarity and tone. All five start enabled. Keep at least one selected. Clarity and Tone each have a slider with three steps, and start in the middle. Clarity goes from **Only confusing** through **Wordy too** to **Polish everything**. Tone goes from **Only hostile** through **Clear mismatches** to **Polish everything**. Upgrading from an earlier version turns on Tone and applies your correction sensitivity to Clarity.
- **What you’re writing** sets the voice Tone aims for, separately for each website you have on: **Keep my voice** (the default for most sites), **Casual writing**, **Email or message**, **Social post** (the default for LinkedIn), **Business document**, **Technical document** (the default for GitHub), **Academic writing** or **Persuasive writing**. Text pasted into the panel uses the Google Docs choice. Your earlier writing style carries over to Google Docs and Gmail, with Professional becoming Business document.
- **Tone** flags wording that doesn’t suit that voice, such as too harsh, casual, stiff, hedged or salesy, and names the problem in each suggestion. **Only hostile** ignores what you’re writing and flags insults, threats and hostility. If you dismiss a tone or clarity rewrite, Spellit shows any smaller fixes inside it. Tone is part of the same request as the other checks. When you continue a paragraph Spellit already checked, it judges only the new sentences.
- **Personal dictionary** protects words and phrases such as names and technical terms. Add a term with **Enter** or **Add**, and use **×** to remove it. Matching ignores capitalization. Spellit filters corrections locally without sending your dictionary to OpenAI. Terms in the text you check are still part of that text.

## Check one paragraph with ⌘S

Select text within one paragraph or place your cursor in it, then press **⌘S**. Spellit checks the paragraph immediately, even when automatic checking is off. If the paragraph already has suggestions, the shortcut shows them again without a new request. If Spellit cannot identify a single paragraph, select the full paragraph and try again. For multiple paragraphs or more than 4,000 UTF-16 units, use the side panel.

With a correction open, press **⌘S** to accept it or **⌘D** to dismiss it. Both work after hovering or clicking and use no additional tokens. **Esc** closes the popup without dismissing the suggestion.

With a key connected, ⌘S replaces Save in the editors of every website you have on. When no correction is open, ⌘D keeps its usual browser behavior. Each new check counts toward the usage shown in the panel.

## Check a passage manually

Select a passage in Google Docs, a Gmail draft or another website you have on, click **Use selection**, review the imported text and click **Check writing**. You can also paste text from another app. Spellit splits long input into requests of up to 4,000 UTF-16 units with a 40,000-unit limit per manual check.

Click a highlighted phrase to find its suggestion. **Accept** or **Dismiss** individual changes, **Accept all**, or **Undo** the last review action. **Edit text** returns to the editor with accepted changes. **Copy** puts the preview on the clipboard.

For imported text, **Replace selection** applies the preview in the original document or draft. Keep the original passage selected. Spellit checks the tab, the document or draft identity and the selected text. It cannot distinguish two identical selections within the same document or draft. Verify changes before sending or sharing.

## Troubleshoot a Google Docs fix

Open **Settings → Google Docs diagnostics** to see recent attempts, newest first. **Copy log** copies the history to your clipboard. **Clear log** removes it from this Chrome profile. Spellit keeps the latest 500 attempts locally across restarts. Each entry records the time, version, action (click, shortcut or panel), selection match, paste dispatch, outcome and elapsed time. The log excludes document text, suggestions, URLs, document IDs and API keys. Logging and verification use no OpenAI tokens.

An inline fix marked `verified` matched the expected text. `blocked` means Spellit couldn't verify the selection and did not paste. After a paste, `unchanged`, `different-text` and `target-lost` describe what Spellit could see when verification timed out. Typing or switching documents can interrupt verification. **Replace selection** in the side panel can span multiple paragraphs, so a dispatched panel paste is logged as `unverified`. Check the document for the result.

## Privacy and cost

Each API call incurs usage on your OpenAI project. Spellit sends text directly to OpenAI with `store: false`. [OpenAI's API data policies](https://developers.openai.com/api/docs/guides/your-data) apply. Only check text you are authorized to share. Spellit has no analytics or third-party server.

### Token usage

Spellit builds sentence previews locally. Hovering, accepting and dismissing cost no extra tokens. When you append a new sentence to a previously checked paragraph, Spellit can reuse the unchanged sentences and send only the new text. Overlapping checks for the same text in a tab share one request.

The top of the panel shows cumulative tokens sent, tokens received and estimated USD cost for live and manual checks in this Chrome profile. Tracking starts with version 1.3.0. It uses the usage counts in OpenAI responses, including instructions and each part of a long passage. Only aggregate counts and estimated cost are saved. They persist across restarts and key changes.

Spellit multiplies the reported token counts by [standard GPT-6 Luna rates](https://developers.openai.com/api/docs/models/gpt-6-luna). Per million tokens, ordinary input costs $0.10, cached input $0.01, cache writes $0.125 and output $0.50. [Cache reads and writes](https://developers.openai.com/api/docs/guides/prompt-caching) are subtracted from ordinary input before pricing. The estimate can differ from your bill when a response never reaches Spellit, usage details are missing, or your account uses different pricing.

### macOS Keychain

The helper saves a local, non-syncing generic password named **Spellit OpenAI API key** in the login Keychain. Each Chrome profile gets a random account ID. Chrome retains that ID, the live-checking preference and usage totals. The panel sends a newly entered key to the helper through [Chrome native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging). For checks, the helper reads the key and sends the request directly to the OpenAI Responses endpoint. It never returns the saved key to Chrome. Use a restricted key and monitor spending.

On upgrade from version 1.1.1, Spellit copies the old key into Keychain, verifies it by reading it back inside the helper, then removes the Chrome storage entry. If the helper is unavailable, the old entry remains in Chrome. Checks stay disconnected until you install the helper and reopen the panel. Spellit never falls back to saving new keys in browser storage. Removing the old entry cannot erase historical backups or guarantee physical erasure of old database records. Rotate the key if you need to invalidate prior copies.

**Settings → OpenAI API key → Forget key** deletes the Keychain entry and disconnects this profile. Do this before uninstalling. Removing the extension alone leaves the Keychain item and helper installed. If you already uninstalled, you can delete the item in Keychain Access. The installer places the helper at `~/Library/Application Support/Spellit/spellit-keychain` and the Chrome registration at `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.kushmaro.spellit.json`. Remove those two files to uninstall the helper after forgetting the key.

The panel draft lives in memory. Each Docs tab and each draft on another website keeps up to 40 recent paragraph results in memory to avoid rechecking unchanged text.

## Development

Install the helper as above, then run these tests with Node.js 22.12 or newer.

```sh
node --test tests/checker.test.mjs
node tests/keychain.cjs
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/chrome.cjs
node tests/live.cjs
node tests/gmail.cjs
node tests/sites.cjs
node tests/reload.cjs
```

To judge tone and clarity suggestions from the real model, run `node tests/model-eval.mjs` with `OPENAI_API_KEY` set. It sends about 125 short requests of sample text, billed to that key, and reports missed problems and unwanted edits. Run it after changing the instructions in `extension/checker.js`.

The browser tests load the extension in a temporary Chromium profile with simulated Docs, Gmail, LinkedIn, GitHub, Notion and OpenAI responses. The native and migration tests use disposable entries in your login Keychain. They need no real key. Before relying on automatic edits, test in a disposable document or unsent draft with your own key.

## License

Spellit is licensed under the [MIT License](LICENSE).
