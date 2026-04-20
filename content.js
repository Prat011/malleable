// Inject the interceptor script into the page context
const script = document.createElement('script');
script.src = chrome.runtime.getURL('injected.js');
script.onload = () => script.remove();
(document.head || document.documentElement).appendChild(script);

// Track pending replay callbacks
const pendingReplays = new Map();

// Listen for messages from the page (page → content script)
window.addEventListener('message', (e) => {
  if (e.source !== window) return;

  if (e.data?.__malleable_type === 'INTERCEPTED_REQUEST') {
    try {
      chrome.runtime.sendMessage({
        type: 'INTERCEPTED_REQUEST',
        data: e.data.payload
      });
    } catch (err) {
      // Extension context invalidated, ignore
    }
  }

  if (e.data?.__malleable_type === 'REPLAY_RESULT') {
    const detail = e.data.payload;
    if (pendingReplays.has(detail.requestId)) {
      const sendResponse = pendingReplays.get(detail.requestId);
      pendingReplays.delete(detail.requestId);
      sendResponse(detail);
    }
  }
});

// Listen for replay requests from the extension (background → content script → page)
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'EXECUTE_FETCH') {
    const { url, method, headers, body } = message.data;

    const opts = {
      method: method || 'GET',
      headers: headers || {},
    };

    if (body && method !== 'GET' && method !== 'HEAD') {
      opts.body = body;
    }

    const requestId = `replay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // Store the callback
    pendingReplays.set(requestId, sendResponse);

    // Send to page context via postMessage (crosses isolated world boundary)
    window.postMessage({
      __malleable_type: 'REPLAY_REQUEST',
      payload: { url, opts, requestId }
    }, '*');

    // Timeout after 30s
    setTimeout(() => {
      if (pendingReplays.has(requestId)) {
        pendingReplays.delete(requestId);
        sendResponse({ error: 'Timeout' });
      }
    }, 30000);

    return true;
  }
});
