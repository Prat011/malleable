(function () {
  'use strict';

  // Keep references to originals
  const originalFetch = window.fetch.bind(window);
  const OriginalXHR = window.XMLHttpRequest;

  // Utility: safely serialize headers
  function headersToObject(headers) {
    const obj = {};
    if (headers instanceof Headers) {
      headers.forEach((v, k) => { obj[k] = v; });
    } else if (typeof headers === 'object' && headers !== null) {
      Object.entries(headers).forEach(([k, v]) => { obj[k] = String(v); });
    }
    return obj;
  }

  // Utility: safely read body
  async function readBody(body) {
    if (!body) return null;
    if (typeof body === 'string') return body;
    if (body instanceof URLSearchParams) return body.toString();
    if (body instanceof FormData) {
      const obj = {};
      body.forEach((v, k) => { obj[k] = v instanceof File ? `[File: ${v.name}]` : v; });
      return JSON.stringify(obj);
    }
    if (body instanceof Blob) {
      if (body.size > 50000) return `[Blob: ${body.size} bytes]`;
      try { return await body.text(); } catch { return `[Blob: ${body.size} bytes]`; }
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      if (body.byteLength > 50000) return `[Binary: ${body.byteLength} bytes]`;
      try {
        return new TextDecoder().decode(body);
      } catch { return `[Binary: ${body.byteLength || body.buffer?.byteLength} bytes]`; }
    }
    return String(body);
  }

  // Utility: safely read response body
  async function readResponseBody(response) {
    try {
      const clone = response.clone();
      const text = await clone.text();
      if (text.length > 10000) return text.slice(0, 10000) + `\n... [truncated, ${text.length} total chars]`;
      return text;
    } catch {
      return '[Could not read response]';
    }
  }

  // Dispatch to content script via postMessage (crosses isolated world)
  function dispatch(data) {
    window.postMessage({
      __malleable_type: 'INTERCEPTED_REQUEST',
      payload: data
    }, '*');
  }

  // Filter: skip extension-internal and data URIs
  function shouldIntercept(url) {
    if (typeof url !== 'string') return true;
    if (url.startsWith('chrome-extension://')) return false;
    if (url.startsWith('data:')) return false;
    if (url.startsWith('blob:')) return false;
    return true;
  }

  // ─── Patch fetch ───
  window.fetch = async function (input, init = {}) {
    const url = (input instanceof Request) ? input.url : String(input);
    if (!shouldIntercept(url)) return originalFetch(input, init);

    const method = (init.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = headersToObject(init.headers || (input instanceof Request ? input.headers : {}));
    const bodyStr = await readBody(init.body || (input instanceof Request ? input.body : null));

    const startTime = performance.now();

    try {
      const response = await originalFetch(input, init);
      const duration = Math.round(performance.now() - startTime);
      const responseBody = await readResponseBody(response);

      dispatch({
        source: 'fetch',
        method,
        url,
        headers,
        body: bodyStr,
        status: response.status,
        statusText: response.statusText,
        responseHeaders: headersToObject(response.headers),
        responseBody,
        duration,
        error: null
      });

      return response;
    } catch (err) {
      const duration = Math.round(performance.now() - startTime);
      dispatch({
        source: 'fetch',
        method,
        url,
        headers,
        body: bodyStr,
        status: 0,
        statusText: 'Network Error',
        responseHeaders: {},
        responseBody: null,
        duration,
        error: err.message
      });
      throw err;
    }
  };

  // ─── Patch XMLHttpRequest ───
  const XHROpen = OriginalXHR.prototype.open;
  const XHRSend = OriginalXHR.prototype.send;
  const XHRSetHeader = OriginalXHR.prototype.setRequestHeader;

  OriginalXHR.prototype.open = function (method, url, ...rest) {
    this.__malleable = {
      method: method.toUpperCase(),
      url: String(url),
      headers: {},
      startTime: null
    };
    return XHROpen.call(this, method, url, ...rest);
  };

  OriginalXHR.prototype.setRequestHeader = function (key, value) {
    if (this.__malleable) {
      this.__malleable.headers[key] = value;
    }
    return XHRSetHeader.call(this, key, value);
  };

  OriginalXHR.prototype.send = function (body) {
    if (this.__malleable && shouldIntercept(this.__malleable.url)) {
      const meta = this.__malleable;
      meta.startTime = performance.now();

      this.addEventListener('loadend', async () => {
        const duration = Math.round(performance.now() - meta.startTime);
        let responseBody = '';
        try {
          responseBody = this.responseText || '';
          if (responseBody.length > 10000) {
            responseBody = responseBody.slice(0, 10000) + `\n... [truncated]`;
          }
        } catch { responseBody = '[Could not read response]'; }

        dispatch({
          source: 'xhr',
          method: meta.method,
          url: meta.url,
          headers: meta.headers,
          body: typeof body === 'string' ? body : (body ? '[Binary/FormData]' : null),
          status: this.status,
          statusText: this.statusText,
          responseHeaders: {},
          responseBody,
          duration,
          error: this.status === 0 ? 'Network Error' : null
        });
      });
    }

    return XHRSend.call(this, body);
  };

  // ─── Handle replay requests via postMessage ───
  window.addEventListener('message', async (e) => {
    if (e.source !== window) return;
    if (e.data?.__malleable_type !== 'REPLAY_REQUEST') return;

    const { url, opts, requestId } = e.data.payload;
    try {
      const response = await originalFetch(url, opts);
      const text = await response.text();
      window.postMessage({
        __malleable_type: 'REPLAY_RESULT',
        payload: {
          requestId,
          status: response.status,
          statusText: response.statusText,
          body: text.slice(0, 20000),
          error: null
        }
      }, '*');
    } catch (err) {
      window.postMessage({
        __malleable_type: 'REPLAY_RESULT',
        payload: {
          requestId,
          status: 0,
          statusText: 'Error',
          body: null,
          error: err.message
        }
      }, '*');
    }
  });

  console.log('%c🔧 Malleable%c intercepting all network requests', 
    'color: #f59e0b; font-weight: bold; font-size: 12px;', 
    'color: #94a3b8; font-size: 11px;');
})();
