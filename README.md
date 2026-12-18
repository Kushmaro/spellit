# Spellit

A personal Chrome side panel for spelling, grammar, punctuation and sentence clarity. Spellit checks the text you choose using [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna). The review runs on demand, with clickable highlights in the panel. It does not monitor typing or draw underlines on the Docs canvas.

## Install

1. Open `chrome://extensions` in desktop Chrome 116 or newer and turn on **Developer mode**.
2. Click **Load unpacked** and select the `extension` folder in this project. If you have the ZIP, extract it first and select the extracted folder containing `manifest.json`. Keep that folder in place.
3. Pin Spellit from the extensions menu and click it to open the side panel.
4. Choose **Connect OpenAI** and enter a [dedicated API key](https://platform.openai.com/api-keys) for a project with API credit, Responses API write permission and access to `gpt-6-luna`. Saving the key makes no API call. The first check tests access.

## Check a passage

1. Highlight a passage in Google Docs and click **Use selection**. For a whole document tab, select all in the editor first. You can also paste or type directly into Spellit.
2. Review the imported text and click **Check writing**. Each check sends the panel text to OpenAI and incurs API usage. Spellit divides longer text into requests of up to 4,000 UTF-16 units, with a 40,000-unit limit per check. Cancel stops further requests. Requests already sent may still be billed.
3. Click an underlined phrase to find its suggestion. **Accept** or **Dismiss** each change, or choose **Accept all**. **Undo** reverses the last review action. **Edit text** returns to the editor with the accepted changes.
4. **Replace selection** sends the preview as plain text to the original Doc. Keep the original passage selected. **Copy** puts the preview on the clipboard, including only accepted changes and your manual edits.

Replacement can change formatting, links or lists. Prefer short, uniformly formatted passages. Check the result in Docs and use its Undo command if necessary. Spellit rechecks the tab, page URL, loaded document and selected text. It cannot distinguish two identical selections within the same document. Docs can change or block its editor events, and an event being handled does not confirm a successful edit. If import or replacement fails, use manual copy and paste.

## Privacy and cost

The key stays in [Chrome session storage](https://developer.chrome.com/docs/extensions/reference/api/storage#property-session) until removed in Settings or cleared by restarting Chrome or reloading the extension. The key goes directly to OpenAI over HTTPS. Spellit never passes it to Google Docs or writes it to sync storage. The draft and suggestions live only in the open panel. Spellit has no analytics or third-party server. It requests access to Google Docs for selection handling and to the OpenAI API for proofreading.

Browser-side keys carry risk. Use this local extension only in a trusted profile, use a separate restricted key and monitor spending. [OpenAI recommends a server-side key for distributed apps](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety). Requests set `store: false`. [OpenAI’s API data policies](https://developers.openai.com/api/docs/guides/your-data) still apply. Only check text you are authorized to share.

## Tests

With Node.js 22.12 or newer, run `node --test tests/checker.test.mjs`. For the browser test, install Playwright locally with `npm install --no-save --package-lock=false playwright`, run `npx playwright install chromium`, then `node tests/chrome.cjs`. It loads the extension in a temporary Chromium profile and simulates Docs, OpenAI and clipboard writes. No real key is required. The extension itself needs no dependencies or build step.
