// Open side panel on extension icon click
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Store intercepted requests per tab
const tabRequests = new Map();

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'INTERCEPTED_REQUEST') {
    const tabId = sender.tab?.id;
    if (!tabId) return;
    
    if (!tabRequests.has(tabId)) {
      tabRequests.set(tabId, []);
    }
    
    const requests = tabRequests.get(tabId);
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      ...message.data
    };
    
    requests.push(entry);
    
    // Keep last 500 requests per tab
    if (requests.length > 500) {
      requests.splice(0, requests.length - 500);
    }
    
    // Forward to side panel if open
    chrome.runtime.sendMessage({
      type: 'NEW_REQUEST',
      tabId,
      data: entry
    }).catch(() => {});
  }
  
  if (message.type === 'GET_REQUESTS') {
    const tabId = message.tabId;
    sendResponse(tabRequests.get(tabId) || []);
    return true;
  }
  
  if (message.type === 'CLEAR_REQUESTS') {
    const tabId = message.tabId;
    tabRequests.set(tabId, []);
    sendResponse({ ok: true });
    return true;
  }
  
  if (message.type === 'REPLAY_REQUEST') {
    // Execute fetch in the content script context
    chrome.tabs.sendMessage(message.tabId, {
      type: 'EXECUTE_FETCH',
      data: message.data
    }, (response) => {
      sendResponse(response);
    });
    return true;
  }
});

// Clean up on tab close
chrome.tabs.onRemoved.addListener((tabId) => {
  tabRequests.delete(tabId);
});
