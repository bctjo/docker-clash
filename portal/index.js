      import { basicAuth, createAccess, readYamlUpload, renderSubscriptionUA } from "./setup.js";

      const access = createAccess();
      const config = window.__PORTAL_CONFIG__ || {};
      const host = window.location.hostname || '127.0.0.1';
      const protocol = window.location.protocol === 'https:' ? 'https' : 'http';
      const themeStorageKey = 'portalTheme';
      const themeToggle = document.getElementById('theme-toggle');
      const themeLabel = document.getElementById('theme-label');
      const accessThemeToggle = document.getElementById('access-theme-toggle');
      const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
      let activeTheme = document.documentElement.dataset.theme;

      const applyTheme = (theme) => {
        activeTheme = theme;
        document.documentElement.setAttribute('data-theme', theme);
        themeLabel.textContent = theme === 'dark' ? '浅色模式' : '深色模式';
        accessThemeToggle.textContent = theme === 'dark' ? '浅色模式' : '深色模式';
      };

      applyTheme(activeTheme);
      for (const toggle of [themeToggle, accessThemeToggle]) {
        toggle.addEventListener('click', () => {
          const nextTheme = activeTheme === 'dark' ? 'light' : 'dark';
          localStorage.setItem(themeStorageKey, nextTheme);
          applyTheme(nextTheme);
        });
      }
      systemTheme.addEventListener('change', (event) => {
        if (!localStorage.getItem(themeStorageKey)) applyTheme(event.matches ? 'dark' : 'light');
      });

      const portalPort = window.location.port || (protocol === 'https' ? '443' : '80');
      const httpPort = config.httpPort || '7890';
      const socksPort = config.socksPort || '7891';
      const tproxyPort = config.tproxyPort || '7892';
      const mixedPort = config.mixedPort || '7893';
      let secret = '';
      const updateIntervalSec = Number(config.updateIntervalSec || '0');
      let passwordChangeInProgress = false;

      const portalPortEl = document.getElementById('portal-port');
      if (portalPortEl) portalPortEl.textContent = portalPort;

      const info = document.getElementById('info');
      const portalOrigin = window.location.origin;

      const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
      const fillConnectionInfo = () => {
        const rows = [
          { label: 'HTTP', value: httpPort },
          { label: 'SOCKS', value: socksPort },
          { label: 'TPROXY', value: tproxyPort },
          { label: 'Mixed', value: mixedPort }
        ];

        info.innerHTML = rows
          .map((item) => `<div><dt>${item.label}</dt><dd>${escapeHtml(item.value)}</dd></div>`)
          .join('');

        const baseQuery = new URLSearchParams({
          [protocol]: 'true',
          hostname: host,
          port: portalPort,
          secret: secret
        });

        const yacdQuery = new URLSearchParams({
          hostname: portalOrigin,
          port: portalPort,
          secret: secret
        });

        document.getElementById('link-metacubexd').href = `${portalOrigin}/ui/metacubexd/#/setup?${baseQuery.toString()}`;
        document.getElementById('link-zashboard').href = `${portalOrigin}/ui/zashboard/#/setup?${baseQuery.toString()}`;
        document.getElementById('link-yacd').href = `${portalOrigin}/ui/yacd/?${yacdQuery.toString()}`;
      };

      const mixedProxyEl = document.getElementById('mixed-proxy');
      const mixedProxyUrl = `http://${host}:${mixedPort}`;
      mixedProxyEl.textContent = mixedProxyUrl;

      const copyBtn = document.getElementById('copy-mixed');
      const fallbackCopy = (text) => {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(textarea);
        return ok;
      };

      copyBtn.addEventListener('click', async () => {
        let ok = false;
        if (navigator.clipboard && window.isSecureContext) {
          try {
            await navigator.clipboard.writeText(mixedProxyUrl);
            ok = true;
          } catch (err) {
            ok = false;
          }
        }
        if (!ok) {
          ok = fallbackCopy(mixedProxyUrl);
        }
        copyBtn.textContent = ok ? '已复制' : '复制失败';
        setTimeout(() => { copyBtn.textContent = '复制'; }, 1200);
      });

      const lastUpdateEl = document.getElementById('last-update');
      const updateBtn = document.getElementById('update-sub');
      const updateBtnIcon = document.getElementById('update-sub-icon');
      const updateFeedback = document.getElementById('update-feedback');
      const subUsageFillEl = document.getElementById('sub-usage-fill');
      const subUsagePercentEl = document.getElementById('sub-usage-percent');
      const subUsageNumbersEl = document.getElementById('sub-usage-numbers');
      const subExpireEl = document.getElementById('sub-expire');
      const aboutProjectVersionEl = document.getElementById('about-project-version');
      const aboutCoreVersionEl = document.getElementById('about-core-version');
      const latencyModeBtn = document.getElementById('toggle-latency-mode');
      const latencyModeIcon = document.getElementById('latency-mode-icon');
      const latencyModeLabel = document.getElementById('latency-mode-label');
      const refreshLatencyBtn = document.getElementById('refresh-latency');
      const latencyRefreshLabel = document.getElementById('latency-refresh-label');
      const latencyFeedback = document.getElementById('latency-feedback');
      const latencyGrid = document.getElementById('latency-grid');
      const latencyModeStorageKey = 'latencyMode';
      const defaultLatencySites = [
        { key: 'youtube', name: 'YouTube' },
        { key: 'github', name: 'GitHub' },
        { key: 'tmdb', name: 'TMDB' },
        { key: 'baidu', name: '百度' }
      ];
      const latencyViews = {
        browser: { cache: null, cacheRead: 0, pending: false, progress: null, error: '' },
        router: { cache: null, cacheRead: 0, pending: false, progress: null, error: '' }
      };
      let latencyMode = localStorage.getItem(latencyModeStorageKey);
      if (latencyMode !== 'router' && latencyMode !== 'browser') {
        latencyMode = 'browser';
      }

      const browserModeSvg = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:1rem;height:1rem;display:block;"><rect x="3" y="4" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"></rect><path d="M8 20h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path></svg>';
      const routerModeSvg = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:1rem;height:1rem;display:block;"><rect x="3" y="11" width="18" height="7" rx="2" fill="none" stroke="currentColor" stroke-width="2"></rect><path d="M12 6v5" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path><circle cx="8" cy="14.5" r="1" fill="currentColor"></circle><circle cx="12" cy="14.5" r="1" fill="currentColor"></circle><circle cx="16" cy="14.5" r="1" fill="currentColor"></circle></svg>';

      const applyLatencyModeUI = () => {
        latencyModeIcon.innerHTML = latencyMode === 'router' ? routerModeSvg : browserModeSvg;
        latencyModeLabel.textContent = latencyMode === 'router' ? '代理规则' : '容器直连';
        latencyModeBtn.title = latencyMode === 'router' ? '切换为容器直连检测' : '切换为代理规则检测';
        latencyModeBtn.setAttribute('aria-label', `检测模式：${latencyModeLabel.textContent}。${latencyModeBtn.title}`);
      };

      const latencyLogoSvg = (key) => {
        if (key === 'youtube') {
          return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4" fill="#ef4444"></rect><polygon points="10,9 16,12 10,15" fill="#fff"></polygon></svg>';
        }
        if (key === 'github') {
          return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#111827"></circle><path fill="#fff" d="M12 6.7c-3 0-5.5 2.4-5.5 5.5 0 2.4 1.5 4.4 3.6 5.1.3.1.4-.1.4-.3v-1.2c-1.5.3-1.8-.6-1.8-.6-.2-.6-.6-.8-.6-.8-.5-.3 0-.3 0-.3.6 0 .9.6.9.6.5.9 1.3.7 1.6.5.1-.4.2-.7.4-.9-1.2-.1-2.5-.6-2.5-2.9 0-.6.2-1.1.6-1.5-.1-.2-.3-.7.1-1.5 0 0 .5-.2 1.6.6.5-.1 1-.2 1.5-.2s1 .1 1.5.2c1.1-.8 1.6-.6 1.6-.6.3.8.1 1.3.1 1.5.4.4.6.9.6 1.5 0 2.2-1.3 2.7-2.5 2.9.2.2.4.6.4 1.1V17c0 .2.1.4.4.3 2.1-.7 3.6-2.7 3.6-5.1 0-3-2.4-5.5-5.5-5.5z"></path></svg>';
        }
        if (key === 'tmdb') {
          return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="3" width="20" height="18" rx="4" fill="#0ea5e9"></rect><text x="12" y="15.2" text-anchor="middle" font-size="7.2" font-family="Arial, sans-serif" font-weight="700" fill="#fff">TMDB</text></svg>';
        }
        return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5.2" r="2.3" fill="#2563eb"></circle><circle cx="6.8" cy="8.8" r="2.1" fill="#2563eb"></circle><circle cx="17.2" cy="8.8" r="2.1" fill="#2563eb"></circle><ellipse cx="12" cy="15.4" rx="5.1" ry="4.2" fill="#2563eb"></ellipse></svg>';
      };

      const latencyErrorLabels = {
        timeout: '超时',
        'dns-error': 'DNS 解析失败',
        'connection-error': '连接失败'
      };

      const renderLatency = () => {
        const { cache, pending, progress, error } = latencyViews[latencyMode];
        refreshLatencyBtn.disabled = pending;
        latencyRefreshLabel.textContent = pending ? '检测中…' : '重新检测';
        showFeedback(latencyFeedback, error, true);
        latencyGrid.innerHTML = defaultLatencySites.map(({ key, name }) => {
          const fresh = progress?.sites?.find((site) => site.key === key);
          const cached = cache?.sites?.find((site) => site.key === key && site.reachable != null);
          const site = fresh || cached;
          const hasLatency = Number.isFinite(site?.latencyMs) && site.latencyMs >= 0;
          const duration = hasLatency ? `${site.latencyMs} ms` : '';
          let value = pending ? '检测中…' : '待检测';
          let status = '';
          let detail = '';
          if (site) {
            const httpError = site.status ? site.status === 'http-error' : /^[45]\d{2}$/.test(site.httpCode);
            if (httpError) {
              value = `HTTP ${site.httpCode}${duration ? ` · ${duration}` : ''}`;
              status = 'error';
            } else if (site.reachable === true) {
              value = duration ? `正常 · ${duration}` : '正常';
              status = 'success';
            } else {
              value = latencyErrorLabels[site.status] || '检测失败';
              status = 'error';
            }
            const time = site.checkedAtShanghai || cache?.checkedAtShanghai;
            const label = fresh ? '' : !site.status ? '旧版缓存' : pending ? '上次' : '缓存';
            detail = [label, time].filter(Boolean).join(' · ');
          }
          return `
            <li class="latency-item">
              <span class="latency-site"><span class="latency-logo">${latencyLogoSvg(key)}</span>${escapeHtml(name)}</span>
              <span class="latency-value" data-status="${status}">${escapeHtml(value)}</span>
              ${detail ? `<span class="latency-time">${escapeHtml(detail)}</span>` : ''}
            </li>`;
        }).join('');
      };

      const showFeedback = (element, message = '', error = false) => {
        element.textContent = message;
        element.dataset.error = String(error);
        element.hidden = !message;
      };

      const app = document.getElementById('app');
      const portalShell = document.getElementById('portal-shell');
      let activeDialog;

      document.getElementById('logout').addEventListener('click', () => {
        access.clearSession();
        app.hidden = true;
        window.location.reload();
      });

      const registerDialog = (modal, opener, close, backdrop, canClose, onClose = () => {}) => {
        const heading = modal.querySelector('h2');
        const dismiss = () => {
          if (activeDialog?.modal !== modal || !canClose()) return;
          activeDialog = undefined;
          modal.classList.remove('open');
          modal.setAttribute('aria-hidden', 'true');
          opener.setAttribute('aria-expanded', 'false');
          portalShell.inert = false;
          onClose();
          if (!app.hidden) opener.focus();
        };
        close.addEventListener('click', dismiss);
        backdrop.addEventListener('click', dismiss);
        modal.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            dismiss();
          }
          if (event.key !== 'Tab') return;
          const controls = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href]')]
            .filter((control) => control.getClientRects().length);
          const edge = event.shiftKey ? controls.at(-1) : controls[0];
          const boundary = event.shiftKey ? controls[0] : controls.at(-1);
          if (document.activeElement === boundary || (event.shiftKey && document.activeElement === heading)) {
            event.preventDefault();
            edge?.focus();
          }
        });
        opener.setAttribute('aria-expanded', 'false');
        return {
          show() {
            if (activeDialog) return false;
            activeDialog = { modal, heading };
            portalShell.inert = true;
            opener.setAttribute('aria-expanded', 'true');
            modal.classList.add('open');
            modal.setAttribute('aria-hidden', 'false');
            modal.querySelector('.modal-body').scrollTop = 0;
            heading.focus();
            return activeDialog;
          },
          dismiss
        };
      };

      const requireLogin = async (message) => {
        const dialog = activeDialog;
        await access.requireLogin(message);
        if (dialog && activeDialog === dialog) dialog.heading.focus();
      };

      const fetchWithAuth = async (url, options = {}, allowPrompt = true) => {
        if (allowPrompt && !access.readSession()) await requireLogin();
        const authorization = access.headers();
        const send = (headers) => fetch(url, { ...options, headers: { ...options.headers, ...headers } });
        const response = await send(authorization);
        if (![401, 403].includes(response.status) || !allowPrompt || passwordChangeInProgress) return response;
        if (authorization.Authorization === access.headers().Authorization) {
          access.clearSession();
          await requireLogin('用户名或密码错误，请重新登录。');
        }
        return send(access.headers());
      };

      let lastUpdateAtMs = null;
      let lastUpdateFallback = '-';
      let lastUpdateLocked = false;
      let lastSubscriptionsSnapshot = { entries: [], active: 0, loaded: false };
      let subscriptionInfoLockedUntil = 0;

      const parseDateTime = (value) => {
        if (!value) return null;
        const raw = String(value).trim();
        const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}+08:00` : raw;
        const parsed = new Date(normalized);
        if (!Number.isNaN(parsed.getTime())) {
          return parsed.getTime();
        }
        const dateOnlyMatch = raw.match(/\d{4}-\d{2}-\d{2}/);
        if (dateOnlyMatch) {
          const dateOnly = new Date(`${dateOnlyMatch[0]}T00:00:00`);
          if (!Number.isNaN(dateOnly.getTime())) {
            return dateOnly.getTime();
          }
        }
        return null;
      };

      const formatRelativeTime = (timeMs) => {
        const diffMs = Date.now() - timeMs;
        if (diffMs < 60 * 1000) return '刚刚';
        if (diffMs < 60 * 60 * 1000) return `${Math.floor(diffMs / (60 * 1000))} 分钟前`;
        if (diffMs < 24 * 60 * 60 * 1000) return `${Math.floor(diffMs / (60 * 60 * 1000))} 小时前`;
        return `${Math.floor(diffMs / (24 * 60 * 60 * 1000))} 天前`;
      };

      const renderLastUpdate = () => {
        if (lastUpdateAtMs) {
          lastUpdateEl.textContent = formatRelativeTime(lastUpdateAtMs);
          return;
        }
        lastUpdateEl.textContent = lastUpdateFallback;
      };

      const fetchStatus = async () => {
        try {
          const res = await fetchWithAuth(`/status.json?t=${Date.now()}`, { cache: 'no-store' });
          if (!res.ok) throw new Error('status');
          const data = await res.json();
          if (data.lastUpdateShanghai) {
            const parsedTime = parseDateTime(data.lastUpdateShanghai);
            if (parsedTime) {
              lastUpdateAtMs = parsedTime;
              lastUpdateFallback = '-';
            } else {
              lastUpdateAtMs = null;
              lastUpdateFallback = String(data.lastUpdateShanghai);
            }
          } else {
            lastUpdateAtMs = null;
            lastUpdateFallback = '-';
          }
          renderLastUpdate();
        } catch (err) {
          lastUpdateAtMs = null;
          lastUpdateFallback = '-';
          renderLastUpdate();
        }
      };

      const applyLastUpdateFromSubscriptions = (entries, activeIndex, lockOnMissing = false) => {
        if (!entries || !entries.length) return;
        const entry = entries[Math.min(Math.max(activeIndex, 0), entries.length - 1)];
        if (!entry) return;
        if (!entry.updatedAtShanghai) {
          if (lockOnMissing) {
            lastUpdateAtMs = null;
            lastUpdateFallback = '-';
            lastUpdateLocked = true;
            renderLastUpdate();
          }
          return;
        }
        const parsed = parseDateTime(entry.updatedAtShanghai);
        if (!parsed) return;
        lastUpdateAtMs = parsed;
        lastUpdateFallback = '-';
        lastUpdateLocked = true;
        renderLastUpdate();
      };

      const formatBytes = (bytes) => {
        const n = Number(bytes);
        if (!Number.isFinite(n) || n < 0) return '--';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        let val = n;
        let idx = 0;
        while (val >= 1024 && idx < units.length - 1) {
          val /= 1024;
          idx += 1;
        }
        return `${val.toFixed(val >= 100 || idx === 0 ? 0 : 2)} ${units[idx]}`;
      };

      const renderSubscriptionInfoUnknown = (note = '暂无订阅流量信息') => {
        subUsageFillEl.style.width = '0%';
        subUsageFillEl.dataset.low = 'false';
        subUsagePercentEl.textContent = '—';
        subUsageNumbersEl.textContent = note;
        subExpireEl.textContent = '—';
      };

      const renderSubscriptionInfo = (info) => {
        if (!info || !info.hasInfo) {
          renderSubscriptionInfoUnknown(info && info.message ? info.message : '订阅未返回流量信息');
          return false;
        }
        const total = Number(info.totalBytes || 0);
        let remaining = Number(info.remainingBytes);
        if (!Number.isFinite(remaining)) {
          const used = Number(info.usedBytes || 0);
          remaining = total > 0 ? Math.max(0, total - used) : 0;
        }
        const remainingPercent = total > 0 ? Math.max(0, Math.min(100, Math.round((remaining * 100) / total))) : 0;
        subUsageFillEl.style.width = `${remainingPercent}%`;
        subUsageFillEl.dataset.low = String(remainingPercent <= 10);
        subUsagePercentEl.textContent = `${remainingPercent}%`;
        subUsageNumbersEl.textContent = `剩余 ${formatBytes(remaining)} / 总量 ${formatBytes(total)}`;
        subExpireEl.textContent = formatExpireDate(info.expireAtShanghai);
        return true;
      };

      const lockSubscriptionInfo = (ms = 6000) => {
        subscriptionInfoLockedUntil = Math.max(subscriptionInfoLockedUntil, Date.now() + ms);
      };

      const isSubscriptionInfoLocked = () => Date.now() < subscriptionInfoLockedUntil;

      const formatExpireDate = (value) => {
        if (!value) return '—';
        const raw = String(value).trim();
        const dateMatch = raw.match(/\d{4}-\d{2}-\d{2}/);
        if (dateMatch) return dateMatch[0];
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) {
          return parsed.toISOString().slice(0, 10);
        }
        return raw;
      };

      const fetchSubscriptionInfo = async (force = false) => {
        if (!force && isSubscriptionInfoLocked()) {
          return false;
        }
        try {
          const res = await fetchWithAuth(`/subscription-info.json?t=${Date.now()}`, { cache: 'no-store' });
          if (!res.ok) throw new Error('subscription-info');
          const data = await res.json();
          return renderSubscriptionInfo(data);
        } catch (err) {
          renderSubscriptionInfoUnknown('读取订阅流量信息失败');
          return false;
        }
      };

      const applySubscriptionInfoFromEntries = (entries, activeIndex, lockOnMissing = false) => {
        if (!entries || !entries.length) return false;
        const entry = entries[Math.min(Math.max(activeIndex, 0), entries.length - 1)];
        if (!entry || !entry.subscriptionInfo) {
          if (lockOnMissing) {
            renderSubscriptionInfoUnknown('暂无订阅流量信息');
          }
          return false;
        }
        return renderSubscriptionInfo(entry.subscriptionInfo);
      };

      const fetchCoreVersion = async () => {
        if (!aboutCoreVersionEl) return;
        try {
          const headers = {};
          if (secret) {
            headers.Authorization = `Bearer ${secret}`;
          }
          const res = await fetch('/version', { headers, cache: 'no-store' });
          if (!res.ok) throw new Error('version');
          const data = await res.json();
          const version = data.version || data.mihomo || '--';
          aboutCoreVersionEl.textContent = version;
        } catch (err) {
          aboutCoreVersionEl.textContent = '读取失败';
        }
      };

      const fetchProjectVersion = async () => {
        if (!aboutProjectVersionEl) return;
        try {
          const res = await fetch(`/project-version.json?t=${Date.now()}`, { cache: 'no-store' });
          if (!res.ok) throw new Error('project-version');
          const data = await res.json();
          const version = (typeof data.version === 'string' && data.version.trim()) ? data.version.trim() : '--';
          const revisionRaw = (typeof data.revision === 'string') ? data.revision.trim() : '';
          const revision = revisionRaw && revisionRaw !== 'unknown' ? revisionRaw.slice(0, 12) : '';
          aboutProjectVersionEl.textContent = revision ? `${version} (${revision})` : version;
        } catch (err) {
          aboutProjectVersionEl.textContent = '读取失败';
        }
      };

      const fetchLatencyCache = async (mode) => {
        const view = latencyViews[mode];
        const read = ++view.cacheRead;
        try {
          const res = await fetchWithAuth(`/latency-${mode}.json`, { cache: 'no-store' });
          if (!res.ok) return;
          const data = await res.json();
          if (read !== view.cacheRead || data.mode !== mode || !Array.isArray(data.sites)) return;
          if ((data.checkedAtEpoch ?? 0) >= (view.cache?.checkedAtEpoch ?? 0)) {
            view.cache = data;
            if (data.checkedAtEpoch > view.progress?.checkedAtEpoch) view.progress = null;
          }
          if (mode === latencyMode) renderLatency();
        } catch {
          // Keep any results already displayed when the cache cannot be read.
        }
      };

      const waitForTask = async (requestId, onProgress = () => {}) => {
        const deadline = Date.now() + 600000;
        while (Date.now() < deadline) {
          await sleep(1000);
          const result = await fetchWithAuth(`/tasks/${requestId}.json?t=${Date.now()}`, { cache: 'no-store' }, false);
          if (!result.ok) continue;
          const task = await result.json();
          if (task.requestId !== requestId) continue;
          onProgress(task.message || '后台处理中');
          if (task.state === 'failed') throw new Error(task.message);
          if (task.state === 'success') return task;
        }
        throw new Error('等待后台处理超时，请查看容器日志');
      };

      const triggerUpdate = async () => {
        if (updateBtn.disabled) return;
        const requestId = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
        updateBtn.disabled = true;
        updateBtn.title = '正在更新订阅…';
        showFeedback(updateFeedback, updateBtn.title);
        updateBtnIcon.classList.add('is-spinning');
        try {
          const res = await fetchWithAuth(`/requests/updates/${requestId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ scope: 'active' })
          });
          if (!res.ok) throw new Error('无法提交更新请求');
          await waitForTask(requestId, (message) => {
            updateBtn.title = message;
            showFeedback(updateFeedback, message);
          });
          lastUpdateLocked = false;
          await refreshSubscriptionsUI();
          await fetchStatus();
          await fetchSubscriptionInfo();
        } catch (err) {
          updateBtn.title = err.message || '更新失败';
          showFeedback(updateFeedback, updateBtn.title, true);
        } finally {
          updateBtn.disabled = lastSubscriptionsSnapshot.loaded && !lastSubscriptionsSnapshot.entries.length;
          updateBtnIcon.classList.remove('is-spinning');
        }
      };

      updateBtn.addEventListener('click', triggerUpdate);

      latencyModeBtn.addEventListener('click', () => {
        latencyMode = latencyMode === 'router' ? 'browser' : 'router';
        localStorage.setItem(latencyModeStorageKey, latencyMode);
        applyLatencyModeUI();
        renderLatency();
        fetchLatencyCache(latencyMode);
      });

      const triggerLatencyRefresh = async () => {
        const mode = latencyMode;
        const view = latencyViews[mode];
        if (view.pending) return;
        const requestId = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
        view.pending = true;
        view.progress = null;
        view.error = '';
        renderLatency();
        try {
          const res = await fetchWithAuth(`/requests/latency-${mode}/${requestId}`, { method: 'PUT', body: '1' });
          if (!res.ok) throw new Error('无法发起延时检测，请重试。');
          const deadline = Date.now() + 25000;
          while (Date.now() < deadline) {
            const response = await fetchWithAuth(`/tasks/${requestId}.json`, { cache: 'no-store' }, false);
            if (response.ok) {
              const task = await response.json();
              if (task.requestId === requestId && task.mode === mode) {
                const cacheIsNewer = view.cache?.checkedAtEpoch > task.checkedAtEpoch;
                if (task.state === 'failed') {
                  if (!cacheIsNewer) view.progress = task;
                  throw new Error(task.message || '延时检测失败，请重试。');
                }
                if (task.state === 'success') {
                  if (!cacheIsNewer) {
                    ++view.cacheRead;
                    view.cache = view.progress = task;
                  } else {
                    view.progress = null;
                  }
                  return;
                }
                if (task.state === 'running' && !cacheIsNewer) {
                  view.progress = task;
                  if (mode === latencyMode) renderLatency();
                }
              }
            }
            await sleep(400);
          }
          throw new Error('等待延时检测结果超时，请重试。');
        } catch (err) {
          view.error = err.message || '延时检测失败，请重试。';
        } finally {
          view.pending = false;
          if (mode === latencyMode) renderLatency();
        }
      };

      refreshLatencyBtn.addEventListener('click', triggerLatencyRefresh);

      const subsModal = document.getElementById('subs-modal');
      const openSubs = document.getElementById('open-subs');
      const closeSubs = document.getElementById('close-subs');
      const saveSubs = document.getElementById('save-subs');
      const subsBackdrop = document.getElementById('subs-backdrop');
      const subsInput = document.getElementById('subs-input');
      const addSubBtn = document.getElementById('add-sub');
      const subsFile = document.getElementById('subs-file');
      const subsFileName = document.getElementById('subs-file-name');
      const uploadSubBtn = document.getElementById('upload-sub');
      const subsList = document.getElementById('subs-list');
      const subsEditor = document.getElementById('subs-editor');
      const subsError = document.getElementById('subs-error');
      let subsEntries = [];
      let subsActiveIndex = 0;
      let subsEditingIndex = -1;
      let subsImporting = false;
      let subsSaving = false;
      const isLocalSubscription = (url) => /^local:[0-9a-f]{64}$/.test(url);

      const showSubscriptionFileName = () => {
        const name = subsFile.files[0]?.name;
        subsFileName.textContent = name || '';
        subsFileName.hidden = !name;
      };
      subsFile.addEventListener('change', showSubscriptionFileName);

      const resetSubscriptionEditor = () => {
        subsEditingIndex = -1;
        subsInput.value = '';
        subsFile.value = '';
        showSubscriptionFileName();
        addSubBtn.textContent = '导入';
        uploadSubBtn.textContent = '上传 YAML';
      };

      const subsDialog = registerDialog(subsModal, openSubs, closeSubs, subsBackdrop, () => !subsImporting && !subsSaving);

      const inferNameFromUrl = (url) => {
        try {
          const u = new URL(url);
          return u.hostname || '订阅';
        } catch (err) {
          return '订阅';
        }
      };

      const decodeMaybePercentName = (rawName) => {
        const name = String(rawName || '').trim();
        if (!name) return '';
        if (!/%[0-9A-Fa-f]{2}/.test(name)) return name;
        try {
          const decoded = decodeURIComponent(name);
          return decoded || name;
        } catch (err) {
          return name;
        }
      };

      const normalizeUrlForCompare = (raw) => {
        try {
          const u = new URL(String(raw || '').trim());
          const normalized = `${u.origin}${u.pathname}${u.search}${u.hash}`;
          return normalized;
        } catch (err) {
          const fallback = String(raw || '').trim();
          return fallback;
        }
      };

      const normalizeSubscriptionData = (data) => {
        const items = Array.isArray(data.items) ? data.items : [];
        const byUrl = new Map(items.filter((item) => typeof item?.url === 'string').map((item) => [item.url.trim(), item]));
        const urls = Array.isArray(data.urls) ? data.urls.filter((url) => typeof url === 'string' && url.trim()) : [...byUrl.keys()];
        const entries = urls.map((value) => {
          const url = value.trim();
          const item = byUrl.get(url) || {};
          const local = isLocalSubscription(url);
          return {
            name: (local ? item.name : decodeMaybePercentName(item.name)) || (local ? '本地 YAML' : inferNameFromUrl(url)),
            url,
            updatedAtShanghai: item.updatedAtShanghai || item.checkedAtShanghai || '',
            subscriptionInfo: item.subscriptionInfo || null,
            lastError: item.lastError || ''
          };
        });

        const activeRaw = Number.isFinite(data.active) ? data.active : Number.parseInt(data.active, 10);
        const active = Number.isFinite(activeRaw) ? activeRaw : 0;
        const safeActive = entries.length ? Math.max(0, Math.min(active, entries.length - 1)) : 0;
        return { entries, active: safeActive };
      };

      const buildSubscriptionsPayload = (entries, activeIndex) => {
        const cleaned = entries
          .map((entry) => ({
            name: (entry.name || '').trim(),
            url: (entry.url || '').trim(),
            updatedAtShanghai: entry.updatedAtShanghai || '',
            subscriptionInfo: entry.subscriptionInfo || null,
            lastError: entry.lastError || ''
          }))
          .filter((entry) => entry.url.length > 0);
        return {
          active: cleaned.length ? Math.max(0, Math.min(activeIndex, cleaned.length - 1)) : 0,
          urls: cleaned.map((entry) => entry.url),
          items: cleaned
        };
      };

      const formatRelativeFromShanghai = (value) => {
        const parsed = parseDateTime(value);
        if (!parsed) return '未更新';
        return formatRelativeTime(parsed);
      };

      const renderSubscriptionsList = () => {
        subsList.innerHTML = '';
        if (!subsEntries.length) {
          const empty = document.createElement('div');
          empty.className = 'portal-caption';
          empty.textContent = '暂无订阅，请导入订阅链接或上传 YAML 文件。';
          subsList.appendChild(empty);
          return;
        }

        subsEntries.forEach((entry, idx) => {
          const row = document.createElement('div');
          row.className = 'subscription-row';

          const details = document.createElement('div');
          details.className = 'subscription-row-details';

          const title = document.createElement('div');
          title.className = 'subscription-row-title';
          const local = isLocalSubscription(entry.url);
          const displayName = local ? entry.name : decodeMaybePercentName(entry.name || inferNameFromUrl(entry.url));
          title.textContent = displayName;
          title.title = displayName;

          const actions = document.createElement('div');
          actions.className = 'subscription-row-actions';

          const useBtn = document.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'access-theme-toggle portal-button';
          useBtn.classList.toggle('is-current', idx === subsActiveIndex);
          useBtn.setAttribute('aria-pressed', String(idx === subsActiveIndex));
          useBtn.textContent = idx === subsActiveIndex ? '当前使用' : '设为当前';
          useBtn.addEventListener('click', () => {
            subsActiveIndex = idx;
            renderSubscriptionsList();
            subsList.children[idx].querySelector('button').focus();
          });

          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'access-theme-toggle portal-button';
          editBtn.textContent = local ? '替换文件' : '编辑';
          editBtn.addEventListener('click', () => {
            resetSubscriptionEditor();
            subsEditingIndex = idx;
            if (local) {
              uploadSubBtn.textContent = '上传并替换';
              subsFile.focus();
              subsFile.click();
            } else {
              subsInput.value = entry.url;
              addSubBtn.textContent = '更新导入';
              subsInput.focus();
            }
            showFeedback(subsError, `正在编辑：${displayName}`);
          });

          const deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.className = 'access-theme-toggle portal-button';
          deleteBtn.textContent = '删除';
          deleteBtn.addEventListener('click', () => {
            subsEntries.splice(idx, 1);
            if (idx < subsActiveIndex) subsActiveIndex -= 1;
            if (subsActiveIndex >= subsEntries.length) {
              subsActiveIndex = Math.max(0, subsEntries.length - 1);
            }
            if (subsEditingIndex === idx) {
              resetSubscriptionEditor();
            } else if (subsEditingIndex > idx) {
              subsEditingIndex -= 1;
            }
            renderSubscriptionsList();
            const nextRow = subsList.children[Math.min(idx, subsEntries.length - 1)];
            (nextRow?.querySelector('button') || subsInput).focus();
          });

          for (const button of [useBtn, editBtn, deleteBtn]) button.disabled = subsImporting || subsSaving;
          actions.appendChild(useBtn);
          actions.appendChild(editBtn);
          actions.appendChild(deleteBtn);

          const urlEl = document.createElement('div');
          urlEl.className = 'portal-caption subscription-source';
          urlEl.textContent = local ? '本地 YAML' : entry.url;

          const metaEl = document.createElement('div');
          metaEl.className = 'portal-caption subscription-meta';
          metaEl.dataset.error = String(Boolean(entry.lastError));
          metaEl.textContent = entry.lastError
            ? `最近错误：${entry.lastError}`
            : `${local ? '导入时间' : '上次更新'}：${formatRelativeFromShanghai(entry.updatedAtShanghai)}`;

          details.append(title, urlEl, metaEl);
          row.append(details, actions);
          subsList.appendChild(row);
        });
      };

      const loadSubscriptions = async () => {
        const requestUrls = [
          `/subscriptions.json?t=${Date.now()}`,
          '/subscriptions.json'
        ];
        let lastError = '';
        try {
          for (const requestUrl of requestUrls) {
            const res = await fetchWithAuth(requestUrl, { cache: 'no-store' });
            if (res.status === 401 || res.status === 403) throw new Error('auth');
            if (!res.ok) {
              lastError = `HTTP ${res.status}`;
              continue;
            }
            const data = await res.json();
            const normalized = normalizeSubscriptionData(data || {});
            return {
              entries: normalized.entries,
              active: normalized.active,
              authRequired: false,
              loaded: true,
              error: ''
            };
          }
          throw new Error(lastError || 'subs');
        } catch (err) {
          return {
            entries: [],
            active: 0,
            authRequired: err.message === 'auth',
            loaded: false,
            error: err.message || 'unknown'
          };
        }
      };

      const refreshSubscriptionsUI = async () => {
        const data = await loadSubscriptions();
        updateBtn.disabled = updateBtnIcon.classList.contains('is-spinning') || (data.loaded && !data.entries.length);
        if (data.loaded) {
          lastSubscriptionsSnapshot = {
            entries: data.entries.slice(),
            active: data.active,
            loaded: true
          };
          applyLastUpdateFromSubscriptions(data.entries, data.active, true);
          applySubscriptionInfoFromEntries(data.entries, data.active, true);
        }
        return data;
      };

      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      const bootstrapSubscriptionsUI = async () => {
        // 容器刚启动时 subscriptions.json 可能短暂不可读，做有限重试避免长期停留“读取中”
        let lastData = { entries: [], active: 0, authRequired: false, loaded: false, error: '' };
        for (let i = 0; i < 8; i += 1) {
          const data = await refreshSubscriptionsUI();
          lastData = data;
          if (data.loaded) {
            return data;
          }
          await sleep(800);
        }
        updateBtn.disabled = false;
        return lastData;
      };

      openSubs.addEventListener('click', async () => {
        const dialog = subsDialog.show();
        if (!dialog) return;
        saveSubs.disabled = true;
        subsEditor.hidden = true;
        subsList.textContent = '';
        showFeedback(subsError, '正在读取订阅…');
        const data = await refreshSubscriptionsUI();
        if (activeDialog !== dialog) return;
        if (data.authRequired) {
          subsDialog.dismiss();
          return;
        }
        if (!data.loaded) {
          showFeedback(subsError, '读取订阅失败，请关闭后重试。', true);
          return;
        }
        subsEntries = data.entries.slice();
        subsActiveIndex = data.active;
        resetSubscriptionEditor();
        renderSubscriptionsList();
        showFeedback(subsError);
        subsEditor.hidden = false;
        saveSubs.disabled = false;
      });

      const SUBS_VALIDATE_POLL_INTERVAL_MS = 1000;
      const SUBS_VALIDATE_TIMEOUT_MS = 300000;

      const pollValidateResult = async (requestId) => {
        const deadline = Date.now() + SUBS_VALIDATE_TIMEOUT_MS;
        while (Date.now() < deadline) {
          await sleep(SUBS_VALIDATE_POLL_INTERVAL_MS);
          const res = await fetchWithAuth(`/tasks/${requestId}.json?t=${Date.now()}`, { cache: 'no-store' }, false);
          if (!res.ok) continue;
          const data = await res.json();
          if (data && data.requestId === requestId) {
            return data;
          }
        }
        throw new Error('订阅校验超时，请稍后重试。');
      };

      const setSubscriptionImporting = (busy, button) => {
        subsImporting = busy;
        for (const control of [addSubBtn, uploadSubBtn, saveSubs, closeSubs, subsInput, subsFile]) {
          control.disabled = busy;
        }
        addSubBtn.textContent = subsEditingIndex >= 0 && !isLocalSubscription(subsEntries[subsEditingIndex].url) ? '更新导入' : '导入';
        uploadSubBtn.textContent = subsEditingIndex >= 0 && isLocalSubscription(subsEntries[subsEditingIndex].url) ? '上传并替换' : '上传 YAML';
        if (busy) button.textContent = '校验中…';
        renderSubscriptionsList();
      };

      const importSubscription = async (fromFile) => {
        if (subsImporting || saveSubs.disabled) return;
        const file = subsFile.files[0];
        const url = subsInput.value.trim();
        const button = fromFile ? uploadSubBtn : addSubBtn;
        const hasDuplicate = (source) => subsEntries.some((entry, idx) => idx !== subsEditingIndex &&
          (isLocalSubscription(source) ? entry.url === source : normalizeUrlForCompare(entry.url) === normalizeUrlForCompare(source)));
        setSubscriptionImporting(true, button);
        showFeedback(subsError, '正在校验订阅…');
        try {
          if (!fromFile && !/^https?:\/\//i.test(url)) {
            throw new Error('请输入以 http:// 或 https:// 开头的订阅链接。');
          }
          if (!fromFile && hasDuplicate(url)) throw new Error('该订阅链接已存在。');
          const kind = fromFile ? 'uploads' : 'validations';
          const payload = fromFile ? { upload: await readYamlUpload(file) } : { url };
          const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
          const response = await fetchWithAuth(`/requests/${kind}/${requestId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
          });
          if (!response.ok) throw new Error('无法提交订阅校验请求，请稍后重试。');
          const result = await pollValidateResult(requestId);
          if (!result.ok) throw new Error(result.message || '订阅校验失败。');
          const source = fromFile ? result.url : url;
          if (fromFile && !isLocalSubscription(source)) throw new Error('服务器返回的文件信息无效。');
          if (fromFile && hasDuplicate(source)) throw new Error('相同内容的 YAML 文件已存在。');
          const entry = {
            url: source,
            name: fromFile ? result.name : decodeMaybePercentName(result.name) || inferNameFromUrl(source),
            updatedAtShanghai: result.updatedAtShanghai || result.checkedAtShanghai || '',
            subscriptionInfo: result.subscriptionInfo || null,
            lastError: ''
          };
          if (subsEditingIndex >= 0) {
            subsEntries[subsEditingIndex] = entry;
          } else {
            subsEntries.push(entry);
          }
          resetSubscriptionEditor();
          showFeedback(subsError, '校验通过，保存后应用。');
        } catch (error) {
          showFeedback(subsError, error.message || '订阅校验失败。', true);
        } finally {
          setSubscriptionImporting(false, button);
        }
      };

      addSubBtn.addEventListener('click', () => importSubscription(false));
      uploadSubBtn.addEventListener('click', () => importSubscription(true));
      subsInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          importSubscription(false);
        }
      });

      saveSubs.addEventListener('click', async () => {
        if (!subsEntries.length) {
          showFeedback(subsError, '请至少导入一个订阅链接或本地 YAML 文件。', true);
          return;
        }
        const previousActive = subsActiveIndex;
        const payload = buildSubscriptionsPayload(subsEntries, subsActiveIndex);
        payload.requestId = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
        const setSaving = (busy) => {
          subsSaving = busy;
          saveSubs.disabled = closeSubs.disabled = subsEditor.inert = busy;
          renderSubscriptionsList();
        };
        saveSubs.textContent = '保存中…';
        showFeedback(subsError);
        setSaving(true);
        try {
          const res = await fetchWithAuth('/subscriptions.json', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (!res.ok) throw new Error('save');
          saveSubs.textContent = '应用中…';
          await waitForTask(payload.requestId);
          showFeedback(subsError);
          saveSubs.textContent = '已保存';
          const updated = await refreshSubscriptionsUI();
          subsEntries = updated.entries.slice();
          subsActiveIndex = updated.active;
          renderSubscriptionsList();
          applySubscriptionInfoFromEntries(subsEntries, subsActiveIndex, true);
          const shouldPollInfo = previousActive !== subsActiveIndex;
          if (shouldPollInfo) {
            lockSubscriptionInfo();
            for (let i = 0; i < 6; i += 1) {
              await sleep(1200);
              if (await fetchSubscriptionInfo()) {
                break;
              }
            }
          } else {
            await fetchSubscriptionInfo();
          }
          setTimeout(() => {
            saveSubs.textContent = '保存';
            setSaving(false);
            subsDialog.dismiss();
          }, 800);
        } catch (err) {
          saveSubs.textContent = '保存';
          setSaving(false);
          showFeedback(subsError, err.message === 'save' ? '保存失败，请稍后重试。' : err.message, true);
        }
      });

      const settingsModal = document.getElementById('settings-modal');
      const openSettings = document.getElementById('open-settings');
      const closeSettings = document.getElementById('close-settings');
      const saveSettings = document.getElementById('save-settings');
      const settingsBackdrop = document.getElementById('settings-backdrop');
      const aboutModal = document.getElementById('about-modal');
      const openAbout = document.getElementById('open-about');
      const closeAbout = document.getElementById('close-about');
      const aboutBackdrop = document.getElementById('about-backdrop');
      const autoEnabledInput = document.getElementById('auto-enabled');
      const builtinEnabledInput = document.getElementById('builtin-enabled');
      const autoMinutesInput = document.getElementById('auto-minutes');
      const subscriptionUA = document.getElementById('subscription-ua');
      let savedSubscriptionUA = '';
      const passwordForm = document.getElementById('password-form');
      const currentPasswordInput = document.getElementById('current-password');
      const newPasswordInput = document.getElementById('new-password');
      const confirmPasswordInput = document.getElementById('confirm-password');
      const changePassword = document.getElementById('change-password');
      const passwordResult = document.getElementById('password-result');
      const settingsContent = document.getElementById('settings-content');
      const settingsLoad = document.getElementById('settings-load');
      const settingsError = document.getElementById('settings-error');
      const proxyUsernameInput = document.getElementById('proxy-username');
      const proxyPasswordInput = document.getElementById('proxy-password');
      let settingsSaving = false;

      const settingsDialog = registerDialog(settingsModal, openSettings, closeSettings, settingsBackdrop,
        () => !settingsSaving && !passwordChangeInProgress, () => {
          passwordForm.reset();
          proxyUsernameInput.value = '';
          proxyPasswordInput.value = '';
        });
      const aboutDialog = registerDialog(aboutModal, openAbout, closeAbout, aboutBackdrop, () => true);

      passwordForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        const username = access.readSession()?.username;
        if (changePassword.disabled || !username) return;
        const currentPassword = currentPasswordInput.value;
        const newPassword = newPasswordInput.value;
        const confirmPassword = confirmPasswordInput.value;
        if (newPassword !== confirmPassword) {
          showFeedback(passwordResult, '两次输入的新密码不一致。', true);
          return;
        }
        const requestId = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
        changePassword.disabled = saveSettings.disabled = closeSettings.disabled = true;
        passwordChangeInProgress = true;
        changePassword.textContent = '修改中…';
        showFeedback(passwordResult, '正在保存密码…');
        try {
          const response = await fetch(`/requests/password/${requestId}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json', ...basicAuth(username, currentPassword) },
            body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
          });
          if (response.status === 401 || response.status === 403) throw new Error('当前密码不正确。');
          if (!response.ok) throw new Error('密码修改请求失败，请稍后重试。');
          const deadline = Date.now() + 600000;
          let completed = false;
          while (Date.now() < deadline) {
            await sleep(500);
            // Credentials change during processing; either password may still be active.
            for (const password of [newPassword, currentPassword]) {
              const result = await fetch(`/tasks/${requestId}.json?t=${Date.now()}`, {
                cache: 'no-store', headers: basicAuth(username, password)
              });
              if (!result.ok) continue;
              const task = await result.json();
              if (task.requestId !== requestId) continue;
              if (task.state === 'failed') throw new Error(task.message);
              if (task.state === 'success') { completed = true; break; }
            }
            if (completed) break;
          }
          if (!completed) throw new Error('等待密码修改超时，请使用新密码重新登录确认。');
          access.remember(username, newPassword);
          passwordForm.reset();
          showFeedback(passwordResult, '密码已修改并保存。');
        } catch (error) {
          showFeedback(passwordResult, error.message || '密码修改失败，请稍后重试。', true);
        } finally {
          passwordChangeInProgress = false;
          changePassword.disabled = saveSettings.disabled = closeSettings.disabled = false;
          changePassword.textContent = '修改密码';
        }
      });

      autoEnabledInput.addEventListener('change', () => {
        autoMinutesInput.disabled = !autoEnabledInput.checked;
        if (autoEnabledInput.checked && Number(autoMinutesInput.value) <= 0) {
          autoMinutesInput.value = updateIntervalSec ? String(updateIntervalSec / 60) : '30';
        }
      });

      saveSettings.addEventListener('click', async () => {
        showFeedback(settingsError);
        const payload = {
          requestId: `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`,
          autoEnabled: Boolean(autoEnabledInput.checked),
          intervalMinutes: Number(autoMinutesInput.value || 0),
          subscriptionUserAgent: subscriptionUA.disabled ? savedSubscriptionUA : subscriptionUA.value,
          builtinEnabled: Boolean(builtinEnabledInput.checked),
          proxyUsername: proxyUsernameInput.value,
          proxyPassword: proxyPasswordInput.value
        };
        if (Boolean(payload.proxyUsername) !== Boolean(payload.proxyPassword) || payload.proxyUsername.includes(':')) {
          showFeedback(settingsError, '请同时填写代理用户名和密码，或同时留空。用户名不能包含冒号。', true);
          return;
        }
        if (payload.autoEnabled && (!Number.isFinite(payload.intervalMinutes) || payload.intervalMinutes < 1 || payload.intervalMinutes > 10080)) {
          showFeedback(settingsError, '更新间隔应为 1 到 10080 分钟。', true);
          autoMinutesInput.focus();
          return;
        }
        settingsSaving = true;
        saveSettings.textContent = '保存中…';
        saveSettings.disabled = closeSettings.disabled = settingsContent.inert = true;
        try {
          const res = await fetchWithAuth('/settings.json', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          if (!res.ok) throw new Error('无法保存设置，请重试。');
          saveSettings.textContent = '应用中…';
          await waitForTask(payload.requestId);
          saveSettings.textContent = '已保存';
          await sleep(800);
          settingsSaving = false;
          settingsDialog.dismiss();
        } catch (err) {
          showFeedback(settingsError, err.message || '保存失败，请重试。', true);
        } finally {
          settingsSaving = false;
          saveSettings.textContent = '保存设置';
          saveSettings.disabled = closeSettings.disabled = settingsContent.inert = false;
        }
      });

      openSettings.addEventListener('click', async () => {
        const dialog = settingsDialog.show();
        if (!dialog) return;
        saveSettings.disabled = true;
        settingsContent.hidden = true;
        showFeedback(settingsError);
        showFeedback(passwordResult);
        showFeedback(settingsLoad, '正在读取设置…');
        try {
          const [res, connection] = await Promise.all([
            fetchWithAuth(`/settings.json?t=${Date.now()}`, { cache: 'no-store' }),
            fetchWithAuth('/connection.json', { cache: 'no-store' })
          ]);
          if (!res.ok || !connection.ok) throw new Error('settings');
          const [data, { environmentUA }] = await Promise.all([res.json(), connection.json()]);
          if (activeDialog !== dialog) return;
          autoEnabledInput.checked = data.autoEnabled !== false;
          builtinEnabledInput.checked = data.builtinEnabled === true;
          autoMinutesInput.value = typeof data.intervalMinutes === 'number' ? data.intervalMinutes : updateIntervalSec / 60;
          autoMinutesInput.disabled = !autoEnabledInput.checked;
          savedSubscriptionUA = data.subscriptionUserAgent || '';
          renderSubscriptionUA(subscriptionUA, savedSubscriptionUA, environmentUA);
          proxyUsernameInput.value = typeof data.proxyUsername === 'string' ? data.proxyUsername : '';
          proxyPasswordInput.value = typeof data.proxyPassword === 'string' ? data.proxyPassword : '';
          showFeedback(settingsLoad);
          settingsContent.hidden = false;
          saveSettings.disabled = false;
        } catch {
          if (activeDialog === dialog) showFeedback(settingsLoad, '读取设置失败，请关闭后重试。', true);
        }
      });

      openAbout.addEventListener('click', () => {
        if (!aboutDialog.show()) return;
        aboutProjectVersionEl.textContent = aboutCoreVersionEl.textContent = '读取中…';
        fetchCoreVersion();
        fetchProjectVersion();
      });

      const bootstrapPortal = async () => {
        await access.waitForSetup();
        const connection = await fetchWithAuth('/connection.json', { cache: 'no-store' });
        if (!connection.ok) throw new Error('无法读取连接信息，请刷新页面。');
        secret = (await connection.json()).secret || '';
        fillConnectionInfo();
        applyLatencyModeUI();
        renderLatency();
        access.showApp();
        fetchLatencyCache(latencyMode);
        const data = await bootstrapSubscriptionsUI();
        if (data && data.loaded) {
          lastSubscriptionsSnapshot = {
            entries: data.entries.slice(),
            active: data.active,
            loaded: true
          };
          applyLastUpdateFromSubscriptions(data.entries, data.active, true);
        }
        fetchStatus();
        const hasSubscriptionInfo = await fetchSubscriptionInfo();
        if (!hasSubscriptionInfo) {
          // 初始化阶段如果后端还没写入流量信息，短周期重试，尽快从 waiting 状态恢复
          for (let i = 0; i < 6; i += 1) {
            await sleep(5000);
            if (await fetchSubscriptionInfo()) {
              break;
            }
          }
        }
        setInterval(fetchStatus, 30000);
        setInterval(fetchSubscriptionInfo, 30000);
        setInterval(renderLastUpdate, 60000);
      };

      bootstrapPortal().catch(() => {
        document.getElementById('access-description').textContent = '无法读取配置，请刷新页面后重试。';
      });
