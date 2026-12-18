// Standard GPT-6 Luna rates in billionths of a dollar per token. Keep
// fractional cents intact until display. See developers.openai.com/api/docs/models/gpt-6-luna.
const rates = { input: 100, cached: 10, write: 125, output: 500 };

export function addUsage(total = { input: 0, output: 0, nanoUSD: 0 }, usage) {
  const { input_tokens: input, output_tokens: output, input_tokens_details: details } = usage;
  const cached = details?.cached_tokens ?? 0;
  const writes = details?.cache_write_tokens ?? 0;
  const regular = input - cached - writes;
  return {
    input: total.input + input,
    output: total.output + output,
    nanoUSD: total.nanoUSD + regular * rates.input + cached * rates.cached +
      writes * rates.write + output * rates.output
  };
}

export function formatCost(nanoUSD) {
  if (nanoUSD > 0 && nanoUSD < 1000) return '<$0.000001';
  return (nanoUSD / 1e9).toLocaleString('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 6
  });
}

export async function recordUsage(usage) {
  if (!Number.isSafeInteger(usage?.input_tokens) || !Number.isSafeInteger(usage.output_tokens)) return;
  // The side panel and live checks can finish at the same time.
  await navigator.locks.request('spellit-usage', async () => {
    const stored = await chrome.storage.local.get('usage');
    await chrome.storage.local.set({ usage: addUsage(stored.usage, usage) });
  });
}
