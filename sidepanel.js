(function () {
  'use strict';

  let requests = [];
  let filteredRequests = [];
  let selectedRequest = null;
  let isPaused = false;
  let activeTab = 'request';
  let activeMethodFilter = 'ALL';
  let filterText = '';
  let currentTabId = null;

  // ─── DOM refs ───
  const requestList = document.getElementById('requestList');
  const emptyState = document.getElementById('emptyState');
  const requestCount = document.getElementById('requestCount');
  const detailPanel = document.getElementById('detailPanel');
  const detailTitle = document.getElementById('detailTitle');
  const detailBody = document.getElementById('detailBody');
  const filterInput = document.getElementById('filterInput');
  const btnClear = document.getElementById('btnClear');
  const btnPause = document.getElementById('btnPause');
  const btnBack = document.getElementById('btnBack');
  const btnCopyFetch = document.getElementById('btnCopyFetch');
  const btnReplay = document.getElementById('btnReplay');
  const detailTabs = document.getElementById('detailTabs');
  const methodFilters = document.getElementById('methodFilters');

  // ─── Get current tab ───
  async function getCurrentTabId() {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return tab?.id;
  }

  // ─── Initialize ───
  async function init() {
    currentTabId = await getCurrentTabId();
    if (currentTabId) {
      chrome.runtime.sendMessage({ type: 'GET_REQUESTS', tabId: currentTabId }, (data) => {
        requests = data || [];
        applyFilters();
        renderList();
      });
    }
  }

  // ─── Listen for new requests ───
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'NEW_REQUEST' && !isPaused) {
      if (message.tabId === currentTabId) {
        requests.push(message.data);
        applyFilters();
        renderList();
        scrollToBottom();
      }
    }
  });

  // ─── Filters ───
  function applyFilters() {
    filteredRequests = requests.filter((r) => {
      if (activeMethodFilter !== 'ALL' && r.method !== activeMethodFilter) return false;
      if (filterText && !r.url.toLowerCase().includes(filterText.toLowerCase())) return false;
      return true;
    });
    requestCount.textContent = filteredRequests.length;
  }

  // ─── Render list ───
  function renderList() {
    if (filteredRequests.length === 0) {
      emptyState.style.display = 'flex';
      // Remove all items but keep empty state
      requestList.querySelectorAll('.request-item').forEach(el => el.remove());
      return;
    }

    emptyState.style.display = 'none';
    
    // Simple full re-render (fine for < 500 items)
    const fragment = document.createDocumentFragment();
    filteredRequests.forEach((req) => {
      const el = document.createElement('div');
      el.className = `request-item ${selectedRequest?.id === req.id ? 'selected' : ''}`;
      el.dataset.id = req.id;

      const statusClass = req.status >= 500 ? 'status-5xx' 
        : req.status >= 400 ? 'status-4xx'
        : req.status >= 300 ? 'status-3xx'
        : req.status >= 200 ? 'status-2xx'
        : 'status-0';

      const urlPath = shortenUrl(req.url);
      const time = new Date(req.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      el.innerHTML = `
        <span class="request-method method-${req.method}">${req.method}</span>
        <div class="request-info">
          <div class="request-url" title="${escapeHtml(req.url)}">${escapeHtml(urlPath)}</div>
          <div class="request-meta">
            <span class="request-status ${statusClass}">${req.status || 'ERR'}</span>
            <span class="request-duration">${req.duration}ms</span>
            <span class="request-time">${time}</span>
          </div>
        </div>
      `;

      el.addEventListener('click', () => openDetail(req));
      fragment.appendChild(el);
    });

    // Clear and re-add
    requestList.querySelectorAll('.request-item').forEach(el => el.remove());
    requestList.appendChild(fragment);
  }

  function scrollToBottom() {
    requestList.scrollTop = requestList.scrollHeight;
  }

  function shortenUrl(url) {
    try {
      const u = new URL(url);
      return u.pathname + u.search;
    } catch {
      return url;
    }
  }

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ─── Detail panel ───
  function openDetail(req) {
    selectedRequest = req;
    detailPanel.classList.add('open');
    detailTitle.textContent = `${req.method} ${shortenUrl(req.url)}`;
    renderDetail();
    renderList();
  }

  function closeDetail() {
    detailPanel.classList.remove('open');
    selectedRequest = null;
    renderList();
  }

  function renderDetail() {
    if (!selectedRequest) return;
    const req = selectedRequest;

    if (activeTab === 'request') {
      detailBody.innerHTML = `
        <div class="detail-section">
          <div class="detail-section-title">Endpoint</div>
          <div class="code-block">${req.method} ${escapeHtml(req.url)}</div>
        </div>
        <div class="detail-section">
          <div class="detail-section-title">Request Headers</div>
          ${renderHeaders(req.headers)}
        </div>
        ${req.body ? `
        <div class="detail-section">
          <div class="detail-section-title">Request Body</div>
          <div class="code-block">${formatBody(req.body)}</div>
        </div>` : ''}
      `;
    } else if (activeTab === 'response') {
      detailBody.innerHTML = `
        <div class="detail-section">
          <div class="detail-section-title">Status</div>
          <div class="code-block">${req.status} ${req.statusText || ''}</div>
        </div>
        <div class="detail-section">
          <div class="detail-section-title">Response Headers</div>
          ${renderHeaders(req.responseHeaders)}
        </div>
        <div class="detail-section">
          <div class="detail-section-title">Response Body</div>
          <div class="code-block">${formatBody(req.responseBody)}</div>
        </div>
      `;
    } else if (activeTab === 'edit') {
      detailBody.innerHTML = `
        <div class="detail-section">
          <div class="detail-section-title">Method & URL</div>
          <div class="detail-url-bar">
            <select class="detail-method-select" id="editMethod">
              ${['GET','POST','PUT','PATCH','DELETE'].map(m => 
                `<option value="${m}" ${m === req.method ? 'selected' : ''}>${m}</option>`
              ).join('')}
            </select>
            <input class="detail-url-input" id="editUrl" value="${escapeHtml(req.url)}" />
          </div>
        </div>
        <div class="detail-section">
          <div class="detail-section-title">Headers (JSON)</div>
          <textarea class="editable-code" id="editHeaders" rows="5">${JSON.stringify(req.headers || {}, null, 2)}</textarea>
        </div>
        <div class="detail-section">
          <div class="detail-section-title">Body</div>
          <textarea class="editable-code" id="editBody" rows="8">${req.body || ''}</textarea>
        </div>
        <div class="detail-section">
          <button class="btn-action btn-replay" id="btnSendEdited" style="width:100%; justify-content: center; padding: 10px;">
            ▶ Send Modified Request
          </button>
          <div id="replayResult"></div>
        </div>
      `;

      document.getElementById('btnSendEdited').addEventListener('click', sendEditedRequest);
    }
  }

  function renderHeaders(headers) {
    if (!headers || Object.keys(headers).length === 0) {
      return '<div class="code-block" style="color: var(--text-muted);">(none)</div>';
    }
    let html = '<table class="kv-table">';
    for (const [k, v] of Object.entries(headers)) {
      html += `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`;
    }
    html += '</table>';
    return html;
  }

  function formatBody(body) {
    if (!body) return '<span style="color: var(--text-muted);">(empty)</span>';
    try {
      const parsed = JSON.parse(body);
      return escapeHtml(JSON.stringify(parsed, null, 2));
    } catch {
      return escapeHtml(body);
    }
  }

  // ─── Generate fetch() code ───
  function generateFetchCode(req) {
    const opts = { method: `'${req.method}'` };
    
    if (req.headers && Object.keys(req.headers).length > 0) {
      opts.headers = JSON.stringify(req.headers, null, 2);
    }

    if (req.body && req.method !== 'GET' && req.method !== 'HEAD') {
      // Try to format as JSON.stringify if it's JSON
      try {
        JSON.parse(req.body);
        opts.body = `JSON.stringify(${req.body})`;
      } catch {
        opts.body = `'${req.body.replace(/'/g, "\\'")}'`;
      }
    }

    let code = `fetch('${req.url}'`;
    
    if (Object.keys(opts).length > 1 || opts.method !== "'GET'") {
      const parts = [];
      parts.push(`  method: ${opts.method}`);
      if (opts.headers) parts.push(`  headers: ${opts.headers.replace(/\n/g, '\n  ')}`);
      if (opts.body) parts.push(`  body: ${opts.body}`);
      code += `, {\n${parts.join(',\n')}\n}`;
    }
    
    code += `)\n  .then(r => r.json())\n  .then(console.log)`;
    return code;
  }

  // ─── Copy fetch code ───
  function copyFetchCode() {
    if (!selectedRequest) return;
    const code = generateFetchCode(selectedRequest);
    navigator.clipboard.writeText(code).then(() => {
      btnCopyFetch.classList.add('copied');
      btnCopyFetch.innerHTML = '✓ Copied';
      setTimeout(() => {
        btnCopyFetch.classList.remove('copied');
        btnCopyFetch.innerHTML = '📋 Copy';
      }, 2000);
    });
  }

  // ─── Replay request ───
  async function replayRequest() {
    if (!selectedRequest || !currentTabId) return;
    
    btnReplay.innerHTML = '⏳ Sending...';
    btnReplay.disabled = true;

    chrome.runtime.sendMessage({
      type: 'REPLAY_REQUEST',
      tabId: currentTabId,
      data: {
        url: selectedRequest.url,
        method: selectedRequest.method,
        headers: selectedRequest.headers,
        body: selectedRequest.body,
        id: selectedRequest.id
      }
    }, (response) => {
      btnReplay.innerHTML = '▶ Replay';
      btnReplay.disabled = false;
      
      if (response) {
        showReplayResult(response);
      }
    });
  }

  // ─── Send edited request ───
  async function sendEditedRequest() {
    const method = document.getElementById('editMethod').value;
    const url = document.getElementById('editUrl').value;
    const headersStr = document.getElementById('editHeaders').value;
    const body = document.getElementById('editBody').value;
    
    let headers = {};
    try {
      headers = JSON.parse(headersStr);
    } catch (e) {
      showReplayResult({ error: 'Invalid headers JSON: ' + e.message }, 'replayResult');
      return;
    }

    const btn = document.getElementById('btnSendEdited');
    btn.innerHTML = '⏳ Sending...';
    btn.disabled = true;

    chrome.runtime.sendMessage({
      type: 'REPLAY_REQUEST',
      tabId: currentTabId,
      data: { url, method, headers, body: body || null }
    }, (response) => {
      btn.innerHTML = '▶ Send Modified Request';
      btn.disabled = false;
      
      if (response) {
        showReplayResult(response, 'replayResult');
      }
    });
  }

  function showReplayResult(response, containerId) {
    const container = containerId ? document.getElementById(containerId) : detailBody;
    const isError = response.error || response.status >= 400;
    
    let bodyPreview = response.body || '';
    try {
      bodyPreview = JSON.stringify(JSON.parse(bodyPreview), null, 2);
    } catch {}

    const html = `
      <div class="replay-result ${isError ? 'error' : 'success'}">
        <div class="replay-result-header">
          ${isError ? '✗' : '✓'} ${response.status} ${response.statusText || ''}
          ${response.error ? ` — ${response.error}` : ''}
        </div>
        <div class="code-block">${escapeHtml(bodyPreview || '(empty response)')}</div>
      </div>
    `;

    if (containerId) {
      document.getElementById(containerId).innerHTML = html;
    } else {
      detailBody.insertAdjacentHTML('beforeend', html);
    }
  }

  // ─── Event listeners ───
  btnBack.addEventListener('click', closeDetail);
  btnCopyFetch.addEventListener('click', copyFetchCode);
  btnReplay.addEventListener('click', replayRequest);

  btnClear.addEventListener('click', async () => {
    requests = [];
    filteredRequests = [];
    if (currentTabId) {
      chrome.runtime.sendMessage({ type: 'CLEAR_REQUESTS', tabId: currentTabId });
    }
    renderList();
  });

  btnPause.addEventListener('click', () => {
    isPaused = !isPaused;
    btnPause.textContent = isPaused ? '▶' : '⏸';
    btnPause.title = isPaused ? 'Resume recording' : 'Pause recording';
    document.querySelector('.recording-dot').style.background = isPaused ? 'var(--text-muted)' : 'var(--green)';
    document.querySelector('.recording-dot').style.animation = isPaused ? 'none' : 'pulse 2s infinite';
  });

  filterInput.addEventListener('input', (e) => {
    filterText = e.target.value;
    applyFilters();
    renderList();
  });

  methodFilters.addEventListener('click', (e) => {
    const chip = e.target.closest('.method-chip');
    if (!chip) return;
    methodFilters.querySelectorAll('.method-chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    activeMethodFilter = chip.dataset.method;
    applyFilters();
    renderList();
  });

  detailTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.detail-tab');
    if (!tab) return;
    detailTabs.querySelectorAll('.detail-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    activeTab = tab.dataset.tab;
    renderDetail();
  });

  // Keyboard shortcut
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && detailPanel.classList.contains('open')) {
      closeDetail();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      filterInput.focus();
    }
  });

  // ─── Tab change listener ───
  chrome.tabs.onActivated?.addListener(async (activeInfo) => {
    currentTabId = activeInfo.tabId;
    chrome.runtime.sendMessage({ type: 'GET_REQUESTS', tabId: currentTabId }, (data) => {
      requests = data || [];
      closeDetail();
      applyFilters();
      renderList();
    });
  });

  // ─── Start ───
  init();
})();
