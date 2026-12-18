const HOST = 'com.kushmaro.spellit';

export async function native(message) {
  let reply;
  try {
    reply = await chrome.runtime.sendNativeMessage(HOST, message);
  } catch {
    throw new Error('Can’t reach the Keychain helper. Run macos/install.command from the Spellit folder and reopen the panel.');
  }
  if (reply?.error) {
    const errors = {
      keychain: 'Unlock your macOS login Keychain and allow Spellit access, then try again.',
      missing: 'Your Keychain entry is missing. Save your API key again in Settings.',
      network: 'Couldn’t reach OpenAI. Check your connection and try again.',
      invalid: 'The helper rejected the request. Check the key and your Spellit version.'
    };
    throw new Error(errors[reply.error] || 'Spellit couldn’t complete the Keychain request.');
  }
  return reply;
}

// The panel and worker can start together on update. Serialize changes so
// migration never races a new save or resurrects a forgotten key.
export function credential(action, key) {
  return navigator.locks.request('spellit-keychain', async () => {
    const { account, apiKey } = await chrome.storage.local.get(['account', 'apiKey']);
    if (action === 'forget') {
      if (account && !(await native({ action, account })).ok) throw new Error('Keychain removal failed.');
      await chrome.storage.local.remove(['account', 'apiKey']);
      return false;
    }
    if (action === 'save' || apiKey) {
      const id = account || crypto.randomUUID();
      const saved = await native({ action: 'save', account: id, key: key ?? apiKey });
      if (!saved.ok) throw new Error('Keychain did not confirm the save.');
      // The helper has read back and verified the stored value.
      await chrome.storage.local.set({ account: id });
      if (apiKey) await chrome.storage.local.remove('apiKey');
      return true;
    }
    return !!account && (await native({ action: 'status', account })).connected;
  });
}
