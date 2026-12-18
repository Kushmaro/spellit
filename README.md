# Spellit

Spellit checks spelling, grammar, punctuation and sentence clarity as you type in Google Docs. Click a colored underline to read the explanation, then **Accept** or **Dismiss**. The Chrome side panel also checks selected or pasted text. Both modes use your OpenAI API key with [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna).

## Install or update

1. Download the repository from GitHub with **Code → Download ZIP** and extract it, or use your local checkout.
2. Open `chrome://extensions` in desktop Chrome 116 or newer. Enable **Developer mode**, click **Load unpacked** and select the `extension` folder containing `manifest.json`. Keep that folder in place. If updating an existing installation, click **Reload** on Spellit instead.
3. **Refresh any open Google Docs tabs** so Spellit can request the text layout when Docs starts.
4. Pin Spellit from the extensions menu, open the panel and select **Connect OpenAI**. Enter a [dedicated API key](https://platform.openai.com/api-keys) for a project with credit, Responses API write permission and access to `gpt-6-luna`. Saving the key makes no API call.

## Check as you type

Live checking defaults to on once you connect a key. The panel can stay closed. Try typing “She go to schol every day.” in an editable Doc. Pause for 1.2 seconds plus the API response time. Click the colored line beneath a suggestion, then choose **Accept** to replace the marked words. Use the Docs Undo command to reverse an edit.

- **Pause** by switching off **Check as I type in Google Docs** in the side panel. This clears the underlines across Docs tabs. Previously submitted requests may still be billed.
- **Scope** is up to three changed paragraphs near the cursor per typing pause, up to 4,000 UTF-16 units each. A request can include surrounding text in the same paragraph. Opening a document or scrolling alone does not trigger a check. Use the side panel for existing writing, large pastes or longer paragraphs.
- **Compatibility** depends on the text annotations and editor events provided by the desktop Docs canvas. Complex layouts, mixed text directions, line wrapping and changes to Docs can interfere with positioning. Spellit checks the selected words before pasting. If a replacement cannot be verified or Docs ignores it, use **Copy fix** or manual copy and paste.
- **Formatting** can change in a replaced span because Spellit inserts plain text. Review edits involving links or mixed formatting.

## Check a passage manually

Select a passage in Google Docs, click **Use selection**, review the imported text and click **Check writing**. You can also paste text from another app. Spellit splits long input into requests of up to 4,000 UTF-16 units with a 40,000-unit limit per manual check.

Click a highlighted phrase to find its suggestion. **Accept** or **Dismiss** individual changes, **Accept all**, or **Undo** the last review action. **Edit text** returns to the editor with accepted changes. **Copy** puts the preview on the clipboard.

For imported text, **Replace selection** sends the preview to the original Doc. Keep the original passage selected. Spellit checks the tab, URL, loaded page and selection text. It cannot distinguish two identical selections within the same document. Verify changes in Docs.

## Privacy and cost

Each API call incurs usage on your OpenAI project. Spellit sends text directly to OpenAI with `store: false`. [OpenAI's API data policies](https://developers.openai.com/api/docs/guides/your-data) apply. Only check text you are authorized to share. Spellit has no analytics or third-party server.

Spellit remembers your API key and live-checking preference across browser restarts and extension reloads in [local Chrome extension storage](https://developer.chrome.com/docs/extensions/reference/api/storage#property-local). After upgrading from the session-only version, enter the key once more. **Settings → Forget key** removes the saved key and disconnects all tabs. Uninstalling Spellit clears both settings.

Only the extension panel and background worker have access to the saved key. Spellit never sends it to Google Docs or Chrome Sync. [Chrome extension storage is unencrypted](https://developer.chrome.com/docs/extensions/develop/security-privacy/user-privacy), so someone with access to your profile files could read it. The panel draft lives in memory. Each Docs tab keeps up to 40 recent paragraph results in memory to avoid rechecking unchanged text.

Browser-side keys carry risk. Use a separate restricted key on a trusted profile and monitor spending. [OpenAI recommends a server-side key for distributed apps](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety).

## Development

The extension requires no build or runtime dependencies. Run these tests with Node.js 22.12 or newer.

```sh
node --test tests/checker.test.mjs
npm install --no-save --package-lock=false playwright
npx playwright install chromium
node tests/chrome.cjs
node tests/live.cjs
```

The browser tests load the extension in a temporary Chromium profile with simulated Docs and OpenAI responses. They need no real key. Before relying on automatic edits, test in a disposable editable document with your own key.
