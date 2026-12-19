// Only retain known codes. Never persist the message itself or sender metadata.
const outcomes = ['verified', 'unchanged', 'different-text', 'target-lost', 'interrupted',
  'stale', 'blocked', 'unverified', 'error'];

export async function recordDocsFix({ trigger, elapsedMs, paste, outcome }) {
  if (!['click', 'shortcut', 'panel'].includes(trigger) || !outcomes.includes(outcome) ||
      !Number.isSafeInteger(elapsedMs) || elapsedMs < 0) return;
  const entry = {
    at: new Date(Date.now() - elapsedMs).toISOString(),
    version: chrome.runtime.getManifest().version,
    trigger,
    selection: paste === 'sent' ? 'matched' : paste === 'changed' ? 'mismatch' :
      paste === null ? 'unavailable' : 'unchecked',
    pasteSent: paste === 'sent',
    outcome,
    elapsedMs
  };
  await navigator.locks.request('spellit-diagnostics', async () => {
    const { diagnostics = [] } = await chrome.storage.local.get('diagnostics');
    await chrome.storage.local.set({ diagnostics: [...diagnostics.slice(-499), entry] });
  });
}

export function clearDiagnostics() {
  return navigator.locks.request('spellit-diagnostics', () => chrome.storage.local.remove('diagnostics'));
}
