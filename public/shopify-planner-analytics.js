(() => {
  const plannerOrigin = 'https://closetswarehouse-builder.vercel.app';
  const measurementId = 'G-5Z476V32S6';
  const plannerPages = {
    '/pages/reach-in-closet-design-tool': { type: 'reach-in', path: '/', title: 'CW Reach-In Planner' },
    '/pages/walk-in-closet-design-tool': { type: 'walk-in', path: '/walkin.html', title: 'CW Walk-In Planner' },
  };
  const events = new Set(['page_view', 'reach_configration', 'plan_saved', 'verification_requested', 'product_link_clicked']);
  const page = plannerPages[window.location.pathname];
  if (!page) return;

  const iframe = document.querySelector('.cw-designer-fullwidth iframe');
  if (!iframe) return;
  // Only forward the preset to the matching planner, never to a saved layout.
  if (new URLSearchParams(window.location.search).get('pantry') === '1' && iframe.src) {
    const planner = new URL(iframe.src, window.location.origin);
    if (planner.origin === plannerOrigin && planner.pathname === page.path && !planner.searchParams.has('plan') && !planner.searchParams.has('pantry')) {
      planner.searchParams.set('pantry', '1');
      iframe.src = planner.href;
    }
  }
  const utmParameters = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(window.location.search)) {
    if (/^utm_[a-z0-9_]+$/i.test(key) && value) utmParameters.append(key, value);
  }
  const utmQuery = utmParameters.toString();
  const announceQuoteUtm = () => {
    if (utmQuery) iframe.contentWindow?.postMessage({
      type: 'cw-planner-quote-utm',
      utmParameters: utmQuery,
    }, plannerOrigin);
  };
  const announce = () => iframe.contentWindow?.postMessage({ type: 'cw-planner-analytics-ready' }, plannerOrigin);
  window.addEventListener('message', ({ origin, source, data }) => {
    if (origin !== plannerOrigin || source !== iframe.contentWindow) return;
    if (data?.type === 'cw-planner-quote-utm-ready') {
      announceQuoteUtm();
      return;
    }
    if (data?.type === 'cw-planner-analytics-ready') {
      announce();
      return;
    }
    if (data?.type !== 'cw-planner-analytics' || !events.has(data.event)) return;

    const gtag = window.gtag || function () {
      (window.dataLayer ||= []).push(arguments);
    };
    gtag('event', data.event, {
      send_to: measurementId,
      planner_type: page.type,
      page_title: page.title,
      page_location: plannerOrigin + page.path,
      page_referrer: window.location.origin + window.location.pathname,
    });
  });
  announceQuoteUtm();
  announce();
})();
