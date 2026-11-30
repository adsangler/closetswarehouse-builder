const storageKey = 'closet-planner-quote-utm';
const storefrontOrigins = ['https://closetswarehouse.com', 'https://www.closetswarehouse.com'];
let capturedUtm = '';

export function filterUtmParameters(query) {
  if (typeof query !== 'string') return '';

  const utm = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(query)) {
    if (/^utm_[a-z0-9_]+$/i.test(key) && value) {
      utm.append(key, value);
    }
  }
  const result = utm.toString();
  return result.length <= 4096 ? result : '';
}

export function captureQuoteUtm(query = window.location.search) {
  const current = filterUtmParameters(query);
  if (current) capturedUtm = current;
  try {
    if (current) window.sessionStorage.setItem(storageKey, current);
    return capturedUtm || window.sessionStorage.getItem(storageKey) || '';
  } catch {
    return capturedUtm;
  }
}

export function initQuoteUtm() {
  captureQuoteUtm();
  if (window.parent === window) return;

  window.addEventListener('message', ({ origin, source, data }) => {
    if (source !== window.parent || !storefrontOrigins.includes(origin) || data?.type !== 'cw-planner-quote-utm') return;
    captureQuoteUtm(data.utmParameters);
  });
  for (const origin of storefrontOrigins) {
    window.parent.postMessage({ type: 'cw-planner-quote-utm-ready' }, origin);
  }
}
