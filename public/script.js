async function loadTranslations() {
  let translations;
  try {
    const languages = ['pt', 'en', 'es'];
    const entries = await Promise.all(languages.map(async language => {
      const response = await fetch(`locales/${language}.json`);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ao carregar ${language}.json`);
      }
      return [language, await response.json()];
    }));
    translations = Object.fromEntries(entries);
  } catch (error) {
    console.error('Não foi possível carregar as traduções:', error);
    const message = document.createElement('div');
    message.className = 'message error';
    message.textContent = `Não foi possível carregar os arquivos em public/locales/: ${error.message}`;
    document.body.prepend(message);
    return;
  }

  window.APP_TRANSLATIONS = translations;
  initializeApp();
}

loadTranslations();

function initializeApp() {
  'use strict';

  // ─── Sistema de notificações ────────────────────────────────────

  function showNotification(message, type = 'info') {
    const container = document.getElementById('notificationContainer');
    if (!container) return;

    const icons = {
      success: 'fa-check-circle',
      error: 'fa-exclamation-circle',
      warning: 'fa-triangle-exclamation',
      info: 'fa-info-circle'
    };

    const div = document.createElement('div');
    div.className = `notification ${type}`;
    div.innerHTML = `<i class="fas ${icons[type] || icons.info}"></i> ${message}`;
    container.appendChild(div);

    setTimeout(() => {
      div.classList.add('hide');
      setTimeout(() => div.remove(), 400);
    }, 5000);
  }

  // ─── Elementos do DOM ──────────────────────────────────────────
  const container = document.getElementById('channelContainer');
  const fetchBtn = document.getElementById('fetchBtn');
  const loading = document.getElementById('loadingIndicator');
  const progressContainer = document.getElementById('progressContainer');
  const resultsDiv = document.getElementById('results');
  const fileInput = document.getElementById('fileInput');
  const filtersContainer = document.getElementById('filtersContainer');

  const playlistInput = document.getElementById('playlistInput');
  const fetchPlaylistBtn = document.getElementById('fetchPlaylistBtn');
  const playlistProgress = document.getElementById('playlistProgress');
  const playlistResults = document.getElementById('playlistResults');
  const languageSelect = document.getElementById('languageSelect');
  const aboutButton = document.getElementById('aboutButton');
  const aboutDialog = document.getElementById('aboutDialog');
  const aboutCloseButton = document.getElementById('aboutCloseButton');
  const aboutLicenseFrame = document.getElementById('aboutLicenseFrame');
  const appVersionElement = document.getElementById('appVersion');
  const aboutUpdateSection = document.getElementById('aboutUpdateSection');
  const aboutUpdateCheckButton = document.getElementById('aboutUpdateCheckButton');
  const aboutUpdateCheckButtonLabel = aboutUpdateCheckButton?.querySelector('[data-i18n]');
  const aboutUpdateStatus = document.getElementById('aboutUpdateStatus');
  const aboutUpdateDownloads = document.getElementById('aboutUpdateDownloads');
  const aboutUpdateRestartButton = document.getElementById('aboutUpdateRestartButton');
  const aboutUpdateNotes = document.getElementById('aboutUpdateNotes');
  const aboutUpdateNotesText = document.getElementById('aboutUpdateNotesText');

  // ─── Estado ──────────────────────────────────────────────────
  let currentVideos = [];
  let channelsProcessed = [];
  let currentFilter = 'all';
  let currentLanguage = 'pt';
  let lastPlaylistData = null;
  let installedAppVersion = null;
  let updateCheckInProgress = false;
  let updateCheckCancelRequested = false;

  function t(key, values = {}) {
    let message = window.APP_TRANSLATIONS[currentLanguage][key] ||
      window.APP_TRANSLATIONS.pt[key] || key;
    for (const [name, value] of Object.entries(values)) {
      message = message.replaceAll(`{${name}}`, String(value));
    }
    return message;
  }

  function countLabel(count, singularKey, pluralKey) {
    return `${count} ${t(count === 1 ? singularKey : pluralKey)}`;
  }

  function applyStaticTranslations() {
    document.documentElement.lang = currentLanguage === 'pt' ? 'pt-BR' : currentLanguage;
    document.querySelectorAll('[data-i18n]').forEach(element => {
      element.textContent = t(element.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(element => {
      element.placeholder = t(element.dataset.i18nPlaceholder);
    });
    document.querySelectorAll('[data-i18n-title]').forEach(element => {
      element.title = t(element.dataset.i18nTitle);
    });
    document.querySelectorAll('[aria-label][data-i18n-aria-label]').forEach(element => {
      element.setAttribute('aria-label', t(element.dataset.i18nAriaLabel));
    });
    if (updateCheckInProgress) {
      aboutUpdateCheckButtonLabel.textContent = t(
        updateCheckCancelRequested ? 'updateCancelling' : 'updateCancelCheck'
      );
    }
    document.title = t('documentTitle');
    languageSelect.value = currentLanguage;
    const licenseFiles = {
      pt: 'LICENSE.pt-br.txt',
      en: 'LICENSE.en.txt',
      es: 'LICENSE.es.txt'
    };
    aboutLicenseFrame.src = `/${licenseFiles[currentLanguage]}`;
    if (installedAppVersion) {
      appVersionElement.textContent = t('appVersion', { version: installedAppVersion });
    }
  }

  function initializeUpdateChecker() {
    const bridge = window.electronBridge;
    if (
      !bridge?.checkForUpdates
      || !bridge.cancelUpdateCheck
      || !aboutUpdateSection
      || !aboutUpdateCheckButton
      || !aboutUpdateCheckButtonLabel
    ) return;

    aboutUpdateSection.hidden = false;
    bridge.getAppVersion().then(version => {
      installedAppVersion = version;
      appVersionElement.textContent = t('appVersion', { version });
    }).catch(error => {
      console.error('Não foi possível consultar a versão do aplicativo:', error);
    });

    const isDirectInstallAsset = (asset, update) => {
      const linuxInstallTypes = ['pacman', 'appimage', 'deb', 'rpm', 'flatpak'];
      const isLinuxPackage = linuxInstallTypes.includes(asset.type)
        && update.installedPackageType === asset.type;
      const isWindowsPackage = asset.type === 'nsis'
        && update.installedPackageType === null;
      return update.canInstallDirectly
        && bridge.downloadUpdate
        && bridge.installUpdate
        && (isLinuxPackage || isWindowsPackage);
    };

    const downloadUpdate = async packageType => {
      aboutUpdateStatus.textContent = t('updateDownloading');
      await bridge.downloadUpdate(packageType);
    };

    const createInstallButton = packageType => {
      const installButton = document.createElement('button');
      installButton.className = 'about-update-button';
      installButton.type = 'button';
      installButton.textContent = t('updateInstall');
      installButton.addEventListener('click', async () => {
        installButton.disabled = true;
        aboutUpdateCheckButton.disabled = true;
        aboutUpdateDownloads.hidden = true;
        const installMessage = packageType === 'nsis'
          ? t('updateWindowsInstalling')
          : t('updateInstalling');
        aboutUpdateStatus.textContent = installMessage;
        try {
          const result = await bridge.installUpdate();
          if (result.restarting) return;
          aboutUpdateStatus.textContent = t('updateInstallComplete', {
            version: result.version,
          });
          aboutUpdateCheckButton.hidden = true;
          aboutUpdateRestartButton.hidden = false;
        } catch (error) {
          console.error('Não foi possível instalar a atualização:', error);
          aboutUpdateStatus.textContent = t('updateInstallFailed', {
            message: error.message,
          });
          aboutUpdateDownloads.hidden = false;
          installButton.disabled = false;
        } finally {
          aboutUpdateCheckButton.disabled = false;
        }
      });
      return installButton;
    };

    const runUpdateCheck = async () => {
      if (updateCheckInProgress) return;
      updateCheckInProgress = true;
      updateCheckCancelRequested = false;
      aboutUpdateCheckButton.disabled = false;
      aboutUpdateCheckButtonLabel.textContent = t('updateCancelCheck');
      aboutUpdateStatus.hidden = false;
      aboutUpdateStatus.textContent = t('updateChecking');
      aboutUpdateDownloads.replaceChildren();
      aboutUpdateDownloads.hidden = true;
      aboutUpdateNotes.hidden = true;

      try {
        const update = await bridge.checkForUpdates();
        installedAppVersion = update.currentVersion;
        appVersionElement.textContent = t('appVersion', { version: update.currentVersion });
        if (!update.hasUpdate) {
          aboutUpdateStatus.textContent = update.currentIsNewer
            ? t('updateInstalledAhead', {
              version: update.currentVersion,
              latestVersion: update.latestVersion,
            })
            : t('updateLatest', { version: update.currentVersion });
          return;
        }

        aboutUpdateStatus.textContent = t('updateAvailable', { version: update.latestVersion });
        if (update.releaseNotes) {
          aboutUpdateNotesText.textContent = update.releaseNotes;
          aboutUpdateNotes.hidden = false;
        }

        if (!update.assets.length) {
          aboutUpdateStatus.textContent = t('updatePackageMissing', { version: update.latestVersion });
          return;
        }

        const directAsset = update.assets.find(asset => isDirectInstallAsset(asset, update));
        if (directAsset) {
          aboutUpdateCheckButton.hidden = true;
          try {
            await downloadUpdate(directAsset.type);
          } catch (error) {
            console.error('Não foi possível baixar a atualização:', error);
            aboutUpdateCheckButton.hidden = false;
            aboutUpdateStatus.textContent = t('updateDownloadFailed', {
              message: error.message,
            });
            return;
          }
          aboutUpdateDownloads.replaceChildren(createInstallButton(directAsset.type));
          aboutUpdateDownloads.hidden = false;
          aboutUpdateStatus.textContent = t('updateDownloadReady');
          return;
        }

        for (const asset of update.assets) {
          const downloadButton = document.createElement('button');
          downloadButton.className = 'about-update-button';
          downloadButton.type = 'button';
          downloadButton.textContent = t('updateDownload', { format: asset.format });
          downloadButton.addEventListener('click', async () => {
            downloadButton.disabled = true;
            aboutUpdateCheckButton.disabled = true;
            try {
              await bridge.openUpdateDownload(asset.downloadUrl);
              aboutUpdateStatus.textContent = t('updateDownloadOpened');
            } catch (error) {
              console.error('Não foi possível abrir o instalador da atualização:', error);
              aboutUpdateStatus.textContent = t('updateOpenDownloadFailed');
            } finally {
              downloadButton.disabled = false;
              aboutUpdateCheckButton.disabled = false;
            }
          });
          aboutUpdateDownloads.appendChild(downloadButton);
        }
        aboutUpdateDownloads.hidden = false;
      } catch (error) {
        if (error.name === 'AbortError') {
          aboutUpdateStatus.textContent = t('updateCheckCancelled');
        } else {
          console.error('Não foi possível verificar atualizações:', error);
          aboutUpdateStatus.textContent = t('updateError');
        }
      } finally {
        updateCheckInProgress = false;
        updateCheckCancelRequested = false;
        aboutUpdateCheckButton.disabled = false;
        aboutUpdateCheckButtonLabel.textContent = t('updateCheck');
      }
    };

    aboutUpdateCheckButton.addEventListener('click', async () => {
      if (!updateCheckInProgress) {
        await runUpdateCheck();
        return;
      }
      if (updateCheckCancelRequested) return;

      updateCheckCancelRequested = true;
      aboutUpdateCheckButton.disabled = true;
      aboutUpdateCheckButtonLabel.textContent = t('updateCancelling');
      aboutUpdateStatus.textContent = t('updateCancelling');
      try {
        const cancelled = await bridge.cancelUpdateCheck();
        if (!cancelled) {
          updateCheckCancelRequested = false;
          aboutUpdateStatus.textContent = t('updateCancelUnavailable');
          aboutUpdateCheckButton.disabled = false;
          aboutUpdateCheckButtonLabel.textContent = t('updateCancelCheck');
        }
      } catch (error) {
        console.error('Não foi possível cancelar a verificação de atualização:', error);
        updateCheckCancelRequested = false;
        aboutUpdateStatus.textContent = t('updateCancelFailed', { message: error.message });
        aboutUpdateCheckButton.disabled = false;
        aboutUpdateCheckButtonLabel.textContent = t('updateCancelCheck');
      }
    });

    aboutUpdateRestartButton.addEventListener('click', async () => {
      aboutUpdateRestartButton.disabled = true;
      try {
        await bridge.restartApp();
      } catch (error) {
        console.error('Não foi possível reiniciar o aplicativo:', error);
        aboutUpdateStatus.textContent = t('updateRestartFailed', { message: error.message });
        aboutUpdateRestartButton.disabled = false;
      }
    });

    const initializeUpdateState = async () => {
      let startupState;
      try {
        startupState = await bridge.getUpdateStartupState();
      } catch (error) {
        console.error('Não foi possível consultar o estado da atualização:', error);
        return;
      }

      if (startupState.status === 'installed') {
        const version = await bridge.getAppVersion();
        installedAppVersion = version;
        appVersionElement.textContent = t('appVersion', { version });
        aboutUpdateStatus.hidden = false;
        aboutUpdateStatus.textContent = t('updateInstallComplete', { version });
        aboutUpdateCheckButton.hidden = true;
        aboutUpdateDownloads.hidden = true;
        aboutUpdateRestartButton.hidden = false;
        aboutDialog.showModal();
      } else if (startupState.status === 'failed') {
        aboutUpdateStatus.hidden = false;
        aboutUpdateStatus.textContent = t('updateInstallFailedGeneric');
        aboutDialog.showModal();
      }
    };

    void initializeUpdateState();
  }

  function setLanguage(language) {
    currentLanguage = Object.hasOwn(window.APP_TRANSLATIONS, language) ? language : 'pt';
    localStorage.setItem('extrator-de-videos-language', currentLanguage);
    applyStaticTranslations();
    updateChannelBadges();
    if (currentVideos.length > 0) {
      renderResults(currentVideos, channelsProcessed);
    }
    if (lastPlaylistData) {
      renderPlaylistResults(lastPlaylistData);
    }
    if (window.electronBridge) {
      window.electronBridge.setMenuLanguage(currentLanguage).catch(error => {
        console.error('Não foi possível atualizar o idioma dos menus:', error);
        showNotification(t('menuUpdateFailed'), 'error');
      });
    }
  }

  // ─── Mapeamentos ──────────────────────────────────────────────
  const tabIconMap = {
    videos: 'fa-video',
    live: 'fa-broadcast',
    shorts: 'fa-film',
    podcasts: 'fa-microphone'
  };

  const typeIconMap = {
    video: 'fa-video',
    live: 'fa-broadcast',
    short: 'fa-film',
    podcast: 'fa-microphone'
  };

  const subjectIconMap = {
    literatura: 'fa-book',
    religiao: 'fa-pray',
    filosofia: 'fa-brain',
    cinema: 'fa-film',
    educacao: 'fa-graduation-cap',
    economia: 'fa-chart-line',
    politica: 'fa-landmark',
    negocios: 'fa-briefcase',
    autoajuda: 'fa-heart',
    psicologia: 'fa-brain',
    tecnologia: 'fa-microchip',
    saude: 'fa-heartbeat',
    arte: 'fa-palette',
    games: 'fa-gamepad',
    viagem: 'fa-plane',
    entretenimento: 'fa-tv',
    ciencia: 'fa-flask',
    outros: 'fa-tag'
  };

  // ─── Funções auxiliares ──────────────────────────────────────

  function extractChannelName(url) {
    if (!url) return t('unknownChannel');
    const match = url.match(/youtube\.com\/@([^/?]+)/);
    if (match) return '@' + match[1];
    const match2 = url.match(/youtube\.com\/channel\/([^/?]+)/);
    if (match2) return `${t('unknownChannel')} ${match2[1].slice(0, 8)}`;
    return t('unknownChannel');
  }

  function getTabLabel(tab) {
    const map = { videos: 'video', live: 'live', shorts: 'shorts', podcasts: 'podcasts' };
    return map[tab] ? t(map[tab]) : tab;
  }

  function getTabTag(tab) {
    return getTabLabel(tab);
  }

  function getTabIcon(tab) {
    return tabIconMap[tab] || 'fa-circle';
  }

  function getTypeLabel(type) {
    return t(`type_${type}`);
  }

  function getTypeIcon(type) {
    return typeIconMap[type] || 'fa-circle';
  }

  function getSubjectLabel(subject) {
    return t(`subject_${subject}`);
  }

  function getSubjectIcon(subject) {
    return subjectIconMap[subject] || 'fa-tag';
  }

  // ─── Funções de abas ──────────────────────────────────────────

  window.switchTab = function(tab) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-content').forEach(el => {
      el.classList.toggle('active', el.id === 'tab-' + tab);
    });
  };

  // ─── Adicionar / Remover canais ──────────────────────────────

  window.addChannel = function(url = '', tab = 'videos') {
    const rows = container.querySelectorAll('.channel-row');
    for (const row of rows) {
      const rowUrl = row.querySelector('.channel-url').value.trim();
      const rowTab = row.querySelector('.channel-tab').value;
      if (rowUrl === url && rowTab === tab) return;
    }

    container.appendChild(createChannelRow(url, tab));
  };

  function createChannelRow(url, tab) {
    const div = document.createElement('div');
    div.className = 'channel-row';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'channel-url';
    input.dataset.i18nPlaceholder = 'channelPlaceholder';
    input.placeholder = t('channelPlaceholder');
    input.value = url;

    const select = document.createElement('select');
    select.className = 'channel-tab';
    for (const [value, key] of [['videos', 'video'], ['live', 'live'], ['shorts', 'shorts'], ['podcasts', 'podcasts']]) {
      const option = document.createElement('option');
      option.value = value;
      option.dataset.i18n = key;
      option.textContent = t(key);
      option.selected = tab === value;
      select.appendChild(option);
    }

    const badge = document.createElement('span');
    badge.className = 'channel-badge';
    badge.innerHTML = '<i class="fas fa-hashtag"></i> ';
    const displayName = document.createElement('span');
    displayName.className = 'display-name';
    displayName.textContent = url ? extractChannelName(url) : t('newChannel');
    badge.appendChild(displayName);

    const removeButton = document.createElement('button');
    removeButton.className = 'remove-btn';
    removeButton.dataset.i18nTitle = 'removeChannel';
    removeButton.title = t('removeChannel');
    removeButton.innerHTML = '<i class="fas fa-times"></i>';
    removeButton.addEventListener('click', () => window.removeChannel(removeButton));

    div.append(input, select, badge, removeButton);
    return div;
  };

  window.removeChannel = function(btn) {
    const row = btn.closest('.channel-row');
    if (container.children.length <= 1) {
      showNotification(t('keepOneChannel'), 'warning');
      return;
    }
    row.remove();
  };

  function getChannels() {
    const rows = container.querySelectorAll('.channel-row');
    const channels = [];
    rows.forEach(row => {
      const url = row.querySelector('.channel-url').value.trim();
      const tab = row.querySelector('.channel-tab').value;
      if (url && (url.includes('youtube.com') || url.includes('youtu.be') || url.startsWith('UC'))) {
        let fullUrl = url;
        if (url.startsWith('UC') && !url.includes('youtube.com')) {
          fullUrl = `https://www.youtube.com/channel/${url}`;
        }
        channels.push({ url: fullUrl, tab });
      }
    });
    return channels;
  }

  function updateChannelBadges() {
    const rows = container.querySelectorAll('.channel-row');
    rows.forEach(row => {
      const url = row.querySelector('.channel-url').value.trim();
      const displaySpan = row.querySelector('.display-name');
      if (displaySpan) {
        displaySpan.textContent = url ? extractChannelName(url) : t('newChannel');
      }
    });
  }

  container.addEventListener('input', (e) => {
    if (e.target.classList.contains('channel-url')) {
      const row = e.target.closest('.channel-row');
      const displaySpan = row.querySelector('.display-name');
      if (displaySpan) {
        displaySpan.textContent = e.target.value ? extractChannelName(e.target.value) : t('newChannel');
      }
    }
  });

  // ─── Limpar tudo (canais) ──────────────────────────────────────

  window.clearAll = function() {
    resultsDiv.innerHTML = '';
    progressContainer.style.display = 'none';
    progressContainer.innerHTML = '';
    filtersContainer.style.display = 'none';
    currentVideos = [];
    channelsProcessed = [];
    currentFilter = 'all';
    const rows = container.querySelectorAll('.channel-row');
    rows.forEach((row, idx) => {
      if (idx === 0) {
        row.querySelector('.channel-url').value = 'https://www.youtube.com/@OficialAkita';
        row.querySelector('.channel-tab').value = 'videos';
        row.querySelector('.display-name').textContent = '@OficialAkita';
      } else {
        row.remove();
      }
    });
  };

  // ─── Importar JSON ────────────────────────────────────────────

  window.importJSON = function() {
    fileInput.click();
  };

  window.handleFile = function(event) {
    const file = event.target.files[0];
    if (!file) return;
    file.text().then(text => {
      const data = JSON.parse(text);
      const tabMap = { video: 'videos', videos: 'videos', live: 'live', shorts: 'shorts', podcast: 'podcasts', podcasts: 'podcasts' };
      const existing = new Set();
      container.querySelectorAll('.channel-row').forEach(row => {
        existing.add(`${row.querySelector('.channel-tab').value}:${row.querySelector('.channel-url').value.trim()}`);
      });
      const fragment = document.createDocumentFragment();
      let addedCount = 0;

      if (!data || Array.isArray(data) || typeof data !== 'object') {
        throw new Error(t('invalidJsonObject'));
      }

      for (const [key, ids] of Object.entries(data)) {
        const tab = tabMap[key];
        if (!tab || !Array.isArray(ids)) continue;
        for (const id of ids) {
          if (typeof id !== 'string' || !id.trim()) continue;
          const cleanId = id.trim();
          const url = cleanId.startsWith('UC') && !cleanId.includes('youtube.com')
            ? `https://www.youtube.com/channel/${cleanId}`
            : cleanId;
          const uniqueKey = `${tab}:${url}`;
          if (existing.has(uniqueKey)) continue;
          existing.add(uniqueKey);
          fragment.appendChild(createChannelRow(url, tab));
          addedCount++;
        }
      }
      container.appendChild(fragment);
      updateChannelBadges();
      showNotification(`✅ ${t('importedChannels', { count: addedCount })}`, 'success');
    }).catch(err => {
      showNotification(`❌ ${t('jsonReadError')}`, 'error');
      console.error(err);
    });
    fileInput.value = '';
  };

  // ─── Progresso (canais) ──────────────────────────────────────

  function renderProgress(channelCount) {
    progressContainer.style.display = 'flex';
    progressContainer.innerHTML = `
      <div class="progress-item">
        <span id="progress-summary">${t('searchingChannels', {
          channelCount: countLabel(channelCount, 'channelOne', 'channelMany')
        })}</span>
        <span class="status-badge loading" id="progress-status">${t('processing')}</span>
        <div class="progress-bar" role="progressbar" aria-label="${t('progressAria')}" aria-valuemin="0" aria-valuemax="100"><div class="fill" id="progress-fill"></div></div>
        <span class="count" id="progress-count">${countLabel(0, 'videoOne', 'videoMany')}</span>
      </div>
    `;
  }

  function updateProgress(status, detail, percent = 0, videoCount = null) {
    const badge = document.getElementById('progress-status');
    const fill = document.getElementById('progress-fill');
    const summary = document.getElementById('progress-summary');
    const count = document.getElementById('progress-count');
    if (badge) {
      badge.textContent = t(status);
      badge.className = `status-badge ${status === 'completed' ? 'done' : status === 'error' ? 'error' : 'loading'}`;
    }
    if (fill) {
      fill.style.width = `${Math.min(percent, 100)}%`;
      fill.parentElement.classList.toggle('is-indeterminate', status !== 'completed' && status !== 'error');
      fill.parentElement.setAttribute('aria-valuenow', String(Math.min(percent, 100)));
    }
    if (summary) summary.textContent = detail;
    if (count && videoCount !== null) count.textContent = countLabel(videoCount, 'videoOne', 'videoMany');
  }

  async function readChannelFetchStream(response) {
    if (!response.body) throw new Error(t('noBrowserStream'));

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    const videos = [];
    let completed = false;

    while (true) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value || new Uint8Array(), { stream: !done });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() || '';
      if (done && pending.trim()) lines.push(pending);

      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === 'progress') {
          updateProgress('processing', event.detail, event.percent, event.videoCount);
        } else if (event.type === 'videos' && Array.isArray(event.videos)) {
          videos.push(...event.videos);
        } else if (event.type === 'done') {
          if (Array.isArray(event.videos)) {
            videos.push(...event.videos);
          }
          completed = true;
        } else if (event.type === 'error') {
          throw new Error(event.error || t('error'));
        }
      }

      if (done) break;
    }

    if (!completed) throw new Error(t('requestEndedEarly'));
    return videos;
  }

  // ─── Filtros (canais) ──────────────────────────────────────────

  function renderFilters(videos) {
    const subjects = new Set();
    videos.forEach(v => {
      if (v.subject) subjects.add(v.subject);
    });
    const subjectArray = Array.from(subjects).sort();

    if (subjectArray.length === 0) {
      filtersContainer.style.display = 'none';
      return;
    }

    filtersContainer.style.display = 'block';
    const containerEl = filtersContainer.querySelector('div');
    containerEl.innerHTML = `
      <span style="font-weight:600; color:var(--text-secondary);"><i class="fas fa-filter"></i> ${t('filter')}</span>
      <button class="filter-btn${currentFilter === 'all' ? ' active' : ''}" data-filter="all" onclick="setFilter('all')">${t('all')}</button>
    `;

    subjectArray.forEach(subject => {
      const btn = document.createElement('button');
      btn.className = `filter-btn${currentFilter === subject ? ' active' : ''}`;
      btn.dataset.filter = subject;
      btn.innerHTML = `<i class="fas ${getSubjectIcon(subject)}"></i> ${getSubjectLabel(subject)}`;
      btn.onclick = () => setFilter(subject);
      containerEl.appendChild(btn);
    });
  }

  window.setFilter = function(filter) {
    currentFilter = filter;
    const btns = filtersContainer.querySelectorAll('.filter-btn');
    btns.forEach(btn => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    applyFilter();
  };

  function applyFilter() {
    if (!currentVideos || currentVideos.length === 0) return;
    let filtered = currentVideos;
    if (currentFilter !== 'all') {
      filtered = currentVideos.filter(v => v.subject === currentFilter);
    }
    renderVideoGrid(filtered);
  }

  // ─── Renderizar grid de vídeos (canais) ──────────────────────

  function renderVideoGrid(videos) {
    const grid = resultsDiv.querySelector('.video-grid');
    const loadMoreContainer = resultsDiv.querySelector('.load-more-container');
    if (!grid || !loadMoreContainer) return;

    grid.replaceChildren();
    loadMoreContainer.replaceChildren();
    if (!videos || videos.length === 0) {
      grid.innerHTML = `<div class="message warning">${t('noVideosForFilter')}</div>`;
      return;
    }

    let renderedCount = 0;
    const pageSize = 100;
    const renderNextPage = () => {
      const fragment = document.createDocumentFragment();
      const page = videos.slice(renderedCount, renderedCount + pageSize);
      page.forEach(video => {
        const card = document.createElement('div');
        card.className = 'video-card fade-in';
        const image = document.createElement('img');
        image.src = video.thumbnail || '';
        image.alt = video.title || t('untitledVideo');
        image.loading = 'lazy';
        const info = document.createElement('div');
        info.className = 'video-info';
        const title = document.createElement('a');
        title.href = video.url || '#';
        title.target = '_blank';
        title.rel = 'noopener noreferrer';
        title.textContent = video.title || t('untitledVideo');
        const channel = document.createElement('div');
        channel.className = 'channel-name';
        channel.textContent = extractChannelName(video.url) || t('unknownChannel');
        const tags = document.createElement('div');
        tags.className = 'video-tags';
        if (video.type) tags.appendChild(createVideoTag(getTypeIcon(video.type), getTypeLabel(video.type), video.type));
        if (video.subject) tags.appendChild(createVideoTag(getSubjectIcon(video.subject), getSubjectLabel(video.subject)));
        if (video.language) tags.appendChild(createVideoTag('fa-language', video.language.toUpperCase()));
        info.append(title, channel, tags);
        card.append(image, info);
        fragment.appendChild(card);
      });
      grid.appendChild(fragment);
      renderedCount += page.length;
      loadMoreContainer.replaceChildren();
      if (renderedCount < videos.length) {
        const button = document.createElement('button');
        button.className = 'btn-secondary';
        button.textContent = t('loadMore', { shown: renderedCount, total: videos.length });
        button.addEventListener('click', renderNextPage);
        loadMoreContainer.appendChild(button);
      }
    };
    renderNextPage();
  }

  function createVideoTag(icon, label, type) {
    const tag = document.createElement('span');
    tag.className = type ? 'tag type-tag' : 'tag';
    if (type) tag.dataset.type = type;
    const iconElement = document.createElement('i');
    iconElement.className = `fas ${icon}`;
    tag.append(iconElement, document.createTextNode(` ${label}`));
    return tag;
  }

  function renderResults(videos, channelsInfo) {
    if (!videos || videos.length === 0) {
      resultsDiv.innerHTML = `<div class="message warning">${t('noVideosFound')}</div>`;
      return;
    }
    currentVideos = videos;

    let summaryHtml = '';
    if (channelsInfo && channelsInfo.length > 0) {
      const items = channelsInfo.map(info => {
        const name = info.name || t('unknownChannel');
        const tabs = info.tabs || [];
        const count = info.count || 0;
        const thumb = info.thumbnail || '';
        const tabsHtml = tabs.map(t => `
          <span class="tab-tag">
            <i class="fas ${getTabIcon(t)}"></i>
            ${getTabTag(t)}
          </span>
        `).join('');
        return `
          <div class="channel-summary-item">
            <div class="ch-icon">
              ${thumb ? `<img src="${thumb}" alt="${name}" />` : `<i class="fas fa-user"></i>`}
            </div>
            <span class="ch-name" title="${name}">${name}</span>
            <div class="ch-tabs">${tabsHtml}</div>
            <span class="ch-count">${countLabel(count, 'videoOne', 'videoMany')}</span>
          </div>
        `;
      }).join('');
      summaryHtml = `<div class="channels-summary">${items}</div>`;
    }

    renderFilters(videos);

    resultsDiv.innerHTML = `
      <div class="results-header">
        <h2><i class="fas fa-video" style="color:var(--primary);"></i> ${countLabel(videos.length, 'videoOne', 'videoMany')}</h2>
        <div class="actions">
          <button class="btn-secondary" onclick="copyChannelLinks()"><i class="fas fa-copy"></i> ${t('copyLinks')}</button>
          <button class="btn-secondary" onclick="copyJSON()"><i class="fas fa-code"></i> ${t('copyJSON')}</button>
          <button class="btn-secondary" onclick="downloadJSON()"><i class="fas fa-download"></i> ${t('downloadJSON')}</button>
        </div>
      </div>
      ${summaryHtml}
      <div class="video-grid"></div>
      <div class="load-more-container"></div>
    `;

    const filteredVideos = currentFilter === 'all'
      ? videos
      : videos.filter(video => video.subject === currentFilter);
    renderVideoGrid(filteredVideos);
  }

  // ─── Copiar links dos canais (NOVO) ──────────────────────────

  window.copyChannelLinks = function() {
    if (!currentVideos.length) {
      showNotification(t('noVideosToCopy'), 'warning');
      return;
    }
    const links = currentVideos.map(v => v.url).join('\n');
    navigator.clipboard.writeText(links)
      .then(() => showNotification(`✅ ${t('linksCopiedCount', {
        linkCount: countLabel(currentVideos.length, 'linkOne', 'linkMany')
      })}`, 'success'))
      .catch(() => showNotification(`❌ ${t('copyFailed')}`, 'error'));
  };

  // ─── Copiar / Baixar JSON (canais) ────────────────────────────

  window.copyJSON = function() {
    if (!currentVideos.length) {
      showNotification(t('noVideosToCopy'), 'warning');
      return;
    }
    navigator.clipboard.writeText(JSON.stringify(currentVideos))
      .then(() => showNotification(`✅ ${t('jsonCopied')}`, 'success'))
      .catch(() => showNotification(`❌ ${t('copyFailed')}`, 'error'));
  };

  window.downloadJSON = function() {
    if (!currentVideos.length) {
      showNotification(t('noVideosToDownload'), 'warning');
      return;
    }
    const blob = new Blob([JSON.stringify(currentVideos)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'videos.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    showNotification(`📥 ${t('jsonDownloaded', {
      videoCount: countLabel(currentVideos.length, 'videoOne', 'videoMany')
    })}`, 'success');
  };

  // ─── Buscar vídeos (canais) ────────────────────────────────────

  async function fetchVideos() {
    const channels = getChannels();
    if (channels.length === 0) {
      showNotification(t('addValidChannel'), 'warning');
      return;
    }

    resultsDiv.innerHTML = '';
    currentVideos = [];
    channelsProcessed = [];
    filtersContainer.style.display = 'none';
    renderProgress(channels.length);

    fetchBtn.disabled = true;
    loading.style.display = 'inline';

    try {
      const response = await fetch('/fetch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/x-ndjson',
          'Accept-Language': currentLanguage
        },
        body: JSON.stringify({ channels })
      });

      if (!response.ok) {
        let msg = t('httpError', { status: response.status });
        try {
          const errData = await response.json();
          if (errData.error) msg += `: ${errData.error}`;
        } catch (_) {}
        throw new Error(msg);
      }

      const data = await readChannelFetchStream(response);
      if (Array.isArray(data)) {
        const channelMap = {};
        data.forEach(v => {
          const name = extractChannelName(v.url);
          if (!channelMap[name]) {
            channelMap[name] = { name: name, count: 0, tabs: [], thumbnail: null };
          }
          channelMap[name].count++;
          if (!channelMap[name].thumbnail) {
            channelMap[name].thumbnail = v.thumbnail;
          }
        });

        const channelKeys = Object.keys(channelMap);
        channels.forEach(ch => {
          const inputName = extractChannelName(ch.url);
          let foundKey = channelMap[inputName] ? inputName : null;
          if (!foundKey && channelKeys.length <= 500) {
            for (const key of channelKeys) {
              if (key.includes(inputName) || inputName.includes(key)) {
                foundKey = key;
                break;
              }
            }
          }
          if (!foundKey) {
            foundKey = inputName;
            if (!channelMap[foundKey]) {
              channelMap[foundKey] = { name: foundKey, count: 0, tabs: [], thumbnail: null };
              channelKeys.push(foundKey);
            }
          }
          if (!channelMap[foundKey].tabs.includes(ch.tab)) {
            channelMap[foundKey].tabs.push(ch.tab);
          }
        });

        channelsProcessed = Object.values(channelMap).sort((a, b) => b.count - a.count);

        updateProgress('completed', t('videosFoundInChannels', {
          videoCount: countLabel(data.length, 'videoOne', 'videoMany'),
          channelCount: countLabel(channels.length, 'channelOne', 'channelMany')
        }), 100, data.length);

        renderResults(data, channelsProcessed);
        showNotification(`✅ ${t('videosFound', {
          videoCount: countLabel(data.length, 'videoOne', 'videoMany')
        })}`, 'success');
      } else {
        throw new Error(t('invalidServerResponse'));
      }
    } catch (error) {
      updateProgress('error', t('searchFailed', { message: error.message }));
      resultsDiv.innerHTML = `<div class="message error">❌ ${error.message}</div>`;
      showNotification(`❌ ${error.message}`, 'error');
    } finally {
      fetchBtn.disabled = false;
      loading.style.display = 'none';
      setTimeout(() => {
        progressContainer.style.display = 'none';
      }, 3000);
    }
  }

  fetchBtn.addEventListener('click', fetchVideos);

  // ─── Buscar Playlist (sem título, com "Copiar links") ────────

  async function fetchPlaylist() {
    const url = playlistInput.value.trim();
    if (!url) {
      showNotification(t('playlistLinkRequired'), 'warning');
      return;
    }

    if (!url.includes('youtube.com') && !url.includes('youtu.be')) {
      showNotification(t('invalidYouTubeUrl'), 'error');
      return;
    }

    playlistResults.innerHTML = '';
    lastPlaylistData = null;
    window._playlistLinks = null;
    playlistProgress.style.display = 'block';
    fetchPlaylistBtn.disabled = true;

    try {
      const response = await fetch('/fetch-playlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': currentLanguage },
        body: JSON.stringify({ playlistUrl: url })
      });

      if (!response.ok) {
        let msg = t('httpError', { status: response.status });
        try {
          const errData = await response.json();
          if (errData.error) msg += `: ${errData.error}`;
        } catch (_) {}
        throw new Error(msg);
      }

      const data = await response.json();

      if (data.error) {
        throw new Error(data.error);
      }

      if (!data.videos || !Array.isArray(data.videos) || data.videos.length === 0) {
        playlistResults.innerHTML = `<div class="message warning">${t('noPlaylistVideos')}</div>`;
        showNotification(t('noPlaylistVideos'), 'warning');
        return;
      }

      lastPlaylistData = data;
      renderPlaylistResults(data);
      showNotification(`✅ ${t('playlistVideosFound', {
        videoCount: countLabel(data.videos.length, 'videoOne', 'videoMany')
      })}`, 'success');

    } catch (error) {
      playlistResults.innerHTML = `<div class="message error">❌ ${error.message}</div>`;
      showNotification(`❌ ${error.message}`, 'error');
    } finally {
      playlistProgress.style.display = 'none';
      fetchPlaylistBtn.disabled = false;
    }
  }

  function renderPlaylistResults(data) {
    const totalDuration = data.duration || '0min';
    const playlistTitle = data.title || t('playlist');
    const sanitizedVideos = data.videos.map((video, index) => {
      let title = video.title || t('untitledVideo');
      if (title.toLowerCase() === playlistTitle.toLowerCase()) {
        title = t('videoFallback', { number: index + 1 });
      }
      const escaped = playlistTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`^${escaped}\\s*[-:|–]\\s*`, 'i');
      if (regex.test(title)) {
        title = title.replace(regex, '').trim();
        if (!title || title.toLowerCase() === playlistTitle.toLowerCase()) {
          title = t('videoFallback', { number: index + 1 });
        }
      }
      return { ...video, title };
    });
    const grid = sanitizedVideos.map((video, index) => `
      <div class="playlist-video-card fade-in">
        <a href="${video.url || '#'}" target="_blank">
          <img src="${video.thumbnail || ''}" alt="${video.title || t('videoFallback', { number: index + 1 })}" loading="lazy" />
        </a>
        <div class="playlist-video-info">
          <a href="${video.url || '#'}" target="_blank" class="video-title">${video.title || t('untitledVideo')}</a>
          <span class="video-index">#${index + 1}</span>
        </div>
      </div>
    `).join('');

    playlistResults.innerHTML = `
      <div class="playlist-header">
        <div>
          <h2><i class="fas fa-list" style="color:var(--primary);"></i> ${t('playlist')}</h2>
          <p style="color:var(--text-secondary); font-size:0.9rem; margin-top:0.2rem;">
            <i class="fas fa-clock"></i> ${t('playlistDuration')} ${totalDuration} · ${countLabel(sanitizedVideos.length, 'videoOne', 'videoMany')}
          </p>
        </div>
        <div class="actions">
          <button class="btn-secondary" onclick="copyPlaylistLinks()"><i class="fas fa-copy"></i> ${t('copyLinks')}</button>
        </div>
      </div>
      <div class="playlist-video-grid">${grid}</div>
    `;

    window._playlistLinks = sanitizedVideos.map(video => video.url).join('\n');
  }

  // ─── Copiar links da playlist ─────────────────────────────────

  window.copyPlaylistLinks = function() {
    const links = window._playlistLinks;
    if (!links) {
      showNotification(t('noPlaylistLinkToCopy'), 'warning');
      return;
    }
    navigator.clipboard.writeText(links)
      .then(() => showNotification(`✅ ${t('playlistLinksCopied')}`, 'success'))
      .catch(() => showNotification(`❌ ${t('copyFailed')}`, 'error'));
  };

  fetchPlaylistBtn.addEventListener('click', fetchPlaylist);

  playlistInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') fetchPlaylist();
  });

  // ─── Verifica saúde do servidor ──────────────────────────────

  window.addEventListener('load', () => {
    fetch('/health')
      .then(r => r.json())
      .then(() => console.log('✅ Servidor OK'))
      .catch(() => {
        const msg = `⚠️ ${t('serverNotFound')}`;
        resultsDiv.innerHTML = `<div class="message warning">${msg}</div>`;
        showNotification(msg, 'warning');
      });
  });

  languageSelect.addEventListener('change', () => setLanguage(languageSelect.value));
  aboutButton.addEventListener('click', () => aboutDialog.showModal());
  aboutCloseButton.addEventListener('click', () => aboutDialog.close());
  aboutDialog.addEventListener('cancel', event => {
    event.preventDefault();
  });
  setLanguage(localStorage.getItem('extrator-de-videos-language') || 'pt');
  initializeUpdateChecker();

}