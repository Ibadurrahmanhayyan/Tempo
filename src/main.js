const { addDaysToDeadlineLocal, escapeHtml, formatDeadlineDisplay, getCountdownMeta, getDefaultNewDeadlineLocal, getInitials, getNotificationKey, getTodayDateKey, parseLocalDateTime, toInputDisplayDateTime } = window.TempoUtils;
let state = window.TempoUtils.getDefaultState();
let csrfToken = '';
let csrfRefreshPromise = null;
let themeMediaQuery = null;
function getThemeStorageKey() { return 'tempo-theme:' + (state.currentUser?.email || 'guest').toLowerCase(); }
function applyThemePreference(preference = 'system') {
  const choice = ['system','light','dark'].includes(preference) ? preference : 'system';
  ui.themePreference = choice;
  themeMediaQuery = themeMediaQuery || window.matchMedia('(prefers-color-scheme: dark)');
  const dark = choice === 'dark' || (choice === 'system' && themeMediaQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', dark);
}
function loadThemePreference() {
  let preference = 'system';
  try { preference = localStorage.getItem(getThemeStorageKey()) || 'system'; } catch (_) {}
  applyThemePreference(preference);
}
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (ui.themePreference === 'system') applyThemePreference('system'); });
async function api(action, method = 'GET', payload = null, csrfRetried = false) {
  const response = await fetch('api/index.php?action=' + encodeURIComponent(action), {
    method, credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: payload ? JSON.stringify(payload) : null,
  });
  let result = {};
  try { result = await response.json(); } catch (_) {}
  if (response.status === 419 && !csrfRetried) {
    if (!csrfRefreshPromise) {
      csrfRefreshPromise = (async () => {
        const csrfResponse = await fetch('api/index.php?action=csrf', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        let csrfResult = {};
        try { csrfResult = await csrfResponse.json(); } catch (_) {}
        if (!csrfResponse.ok || !csrfResult.csrf) {
          throw new Error('Security session unavailable. Reload the page and try again.');
        }
        csrfToken = csrfResult.csrf;
        return csrfToken;
      })().finally(() => { csrfRefreshPromise = null; });
    }
    await csrfRefreshPromise;
    return api(action, method, payload, true);
  }
  if (response.status === 419) throw new Error('Security session changed. Reload the page before trying again.');
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  if (result.csrf) csrfToken = result.csrf;
  return result;
}
function toLocalInputFromUtc(value) {
  const d = new Date(String(value).replace(' ', 'T') + 'Z');
  const pad = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}
function toUtcString(localValue) { return new Date(localValue).toISOString(); }
async function loadServerState() {
  const [cats, data, settings] = await Promise.all([api('categories'), api('reminders'), api('settings')]);
  state.categoryRecords = cats.categories;
  state.categories = cats.categories.map(c => c.name);
  state.reminders = data.reminders.map(r => ({
    id: String(r.id_reminder), idCategory: Number(r.id_category), title: r.name,
    category: r.category, mainNote: r.main_note || '', smallNote: r.small_note || '',
    deadlineLocal: toLocalInputFromUtc(r.deadline),
  }));
  state.importantThresholdDays = Number(settings.settings.important_days);
  state.seenNotificationKeys = [];
}
function displayCategory(name) { return name === 'Umum' ? 'General' : name; }
function getCategoryId(name) {
  const record = (state.categoryRecords || []).find(c => c.name === name);
  return record ? Number(record.id_category) : null;
}
async function loadAndRender() { await loadServerState(); renderApp(); }
async function initializeTempo() {
  try {
    const csrf = await api('csrf'); csrfToken = csrf.csrf;
    const me = await api('me');
    state.isAuthenticated = true;
    state.currentUser = { name: me.user.name, email: me.user.email, initials: getInitials(me.user.name), workspaceLabel: 'Personal space' };
    loadThemePreference();
    await loadServerState();
  } catch (error) {
    state.isAuthenticated = false; state.currentUser = null; state.reminders = []; state.categories = ['Umum'];
    loadThemePreference();
  }
  renderApp();
}



const ui = {
  activeView: 'general', // 'general' | 'important' | 'settings'
  authView: 'login', // 'login' | 'register'
  selectedCategory: 'all',
  searchQuery: '',
  activeModal: null, // null | { type: 'add' } | { type: 'edit', id: string } | { type: 'atur', id: string, tab: 'selesai' | 'extend' } | { type: 'categories' } | { type: 'notifications' }
  toastMessage: null,
  toastTimer: null,
  settingsSavedNotice: false,
  settingsSavedTimer: null,
  themePreference: 'system',
};

const rootEl = document.getElementById('root');

function persist() { /* Data pribadi hanya disimpan melalui API server. */ }

function showToast(message) {
  ui.toastMessage = message;
  if (ui.toastTimer) window.clearTimeout(ui.toastTimer);
  renderToast();
  ui.toastTimer = window.setTimeout(() => {
    ui.toastMessage = null;
    renderToast();
  }, 2600);
}

function getSortedReminders() {
  return [...state.reminders].sort(
    (a, b) =>
      parseLocalDateTime(a.deadlineLocal).getTime() -
      parseLocalDateTime(b.deadlineLocal).getTime()
  );
}

function getImportantReminders(sorted) {
  return sorted.filter(
    (r) => getCountdownMeta(r.deadlineLocal, state.importantThresholdDays).isUrgent
  );
}

function getUnreadNotificationCount(importantReminders) {
  const todayKey = getTodayDateKey();
  const seenSet = new Set(state.seenNotificationKeys);
  return importantReminders.filter(
    (r) => !seenSet.has(getNotificationKey(r, todayKey))
  ).length;
}

function filterReminders(list) {
  const q = ui.searchQuery.trim().toLowerCase();
  return list.filter((r) => {
    const matchesCat = ui.selectedCategory === 'all' || r.category === ui.selectedCategory;
    const matchesQuery =
      !q ||
      r.title.toLowerCase().includes(q) ||
      r.mainNote.toLowerCase().includes(q) ||
      r.smallNote.toLowerCase().includes(q) ||
      r.category.toLowerCase().includes(q);
    return matchesCat && matchesQuery;
  });
}

function renderHeaderActionsHtml(unreadCount, compact = false) {
  const hasUnread = unreadCount > 0;
  const user = state.currentUser;
  const ariaNotif = hasUnread
    ? `Notifications, ${unreadCount} new notifications`
    : 'Notifications';

  const profileHtml = compact
    ? `
      <button
        type="button"
        data-action="open-settings"
        aria-label="Profil ${escapeHtml(user.name)}, open settings"
        class="inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container-lowest border border-light-outline-variant transition-colors duration-120 ease-out hover:border-light-outline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer shrink-0"
      >
        <span class="flex items-center justify-center w-8 h-8 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-md">
          ${escapeHtml(user.initials)}
        </span>
      </button>
    `
    : `
      <button
        type="button"
        data-action="open-settings"
        aria-label="Profil ${escapeHtml(user.name)}, open settings"
        class="flex items-center gap-3 rounded-full bg-light-surface-container-lowest border border-light-outline-variant pl-1.5 pr-4 py-1.5 text-left transition-colors duration-120 ease-out hover:border-light-outline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer min-w-0"
      >
        <div class="flex items-center justify-center w-8 h-8 rounded-full bg-light-surface-container text-light-on-surface shrink-0">
          <span class="font-label text-label-md">${escapeHtml(user.initials)}</span>
        </div>
        <div class="flex flex-col min-w-0">
          <span class="font-label text-label-lg text-light-on-surface leading-tight whitespace-nowrap">
            ${escapeHtml(user.name)}
          </span>
          <span class="font-label text-label-md text-light-on-surface-variant leading-tight whitespace-nowrap">
            ${escapeHtml(user.workspaceLabel)}
          </span>
        </div>
      </button>
    `;

  return `
    <div class="flex items-center gap-2.5 sm:gap-3">
      <button
        type="button"
        data-action="open-notifications"
        aria-label="${escapeHtml(ariaNotif)}"
        class="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant transition-colors duration-120 ease-out hover:bg-light-surface-container-low focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer shrink-0"
      >
        <span class="material-symbols-outlined text-title-md" aria-hidden="true">notifications</span>
        ${hasUnread ? '<span class="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-red-600" aria-hidden="true"></span>' : ''}
      </button>
      ${profileHtml}
    </div>
  `;
}

function renderAuthScreen() {
  const isLogin = ui.authView === 'login';

  rootEl.innerHTML = `
    <main class="min-h-screen flex items-center justify-center p-6 bg-light-surface">
      <section aria-labelledby="auth-heading" class="w-full max-w-sm flex flex-col gap-6">
        <div class="flex items-center justify-center w-11 h-11 rounded-lg bg-light-primary text-light-on-primary shadow-sm">
          <span class="font-headline text-title-md">T</span>
        </div>

        <header class="flex flex-col gap-1.5">
          <h1 id="auth-heading" class="font-headline text-headline-lg text-light-on-surface text-balance">
            ${isLogin ? 'Sign in to Tempo' : 'Create a Tempo account'}
          </h1>
          <p class="font-body text-body-md text-light-on-surface-variant text-pretty">
            ${
              isLogin
                ? 'Manage your personal reminders and deadlines with clarity and peace of mind.'
                : 'Create an account to start tracking your personal reminders and deadlines.'
            }
          </p>
        </header>

        <form id="auth-form" class="flex flex-col gap-3" novalidate>
          ${
            !isLogin
              ? `
            <div>
              <label for="auth-nama" class="sr-only">Full name</label>
              <input
                id="auth-nama"
                type="text"
                placeholder="Full name"
                autocomplete="name"
                class="w-full rounded-lg border-0 bg-light-surface-container px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:bg-light-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-light-primary/20"
              />
            </div>
          `
              : ''
          }

          <div>
            <label for="auth-email" class="sr-only">Email</label>
            <input
              id="auth-email"
              type="email"
              placeholder="name@example.com"
              autocomplete="email"
              class="w-full rounded-lg border-0 bg-light-surface-container px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:bg-light-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-light-primary/20"
            />
          </div>

          <div class="relative flex items-center">
            <label for="auth-password" class="sr-only">Password</label>
            <input
              id="auth-password"
              type="password"
              placeholder="${isLogin ? 'Enter your password' : 'At least 10 characters'}"
              autocomplete="${isLogin ? 'current-password' : 'new-password'}"
              class="w-full rounded-lg border-0 bg-light-surface-container pl-4 pr-11 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:bg-light-surface-container-lowest focus:outline-none focus:ring-2 focus:ring-light-primary/20"
            />
            <button
              type="button"
              id="toggle-password-btn"
              aria-label="Show password"
              class="absolute right-3 inline-flex items-center justify-center w-7 h-7 rounded-full text-light-on-surface-variant hover:text-light-on-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-light-primary cursor-pointer"
            >
              <span class="material-symbols-outlined text-body-md" aria-hidden="true">visibility</span>
            </button>
          </div>

          <p id="auth-error" role="alert" class="hidden font-label text-label-md text-light-error bg-light-error-container/60 rounded-lg px-3.5 py-2.5"></p>

          <button
            type="submit"
            class="mt-2 w-full inline-flex items-center justify-center rounded-full bg-light-primary text-light-on-primary px-5 py-3 transition-colors duration-120 ease-out hover:bg-light-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer whitespace-nowrap"
          >
            <span class="font-label text-label-lg">${isLogin ? 'Sign in' : 'Sign up'}</span>
          </button>
        </form>

        <footer class="flex flex-col gap-2.5 pt-1">
          <p class="font-body text-body-md text-light-on-surface-variant">
            ${isLogin ? 'New to Tempo? ' : 'Already have an account? '}
            <button
              type="button"
              id="switch-auth-mode-btn"
              class="font-label text-light-on-surface hover:underline cursor-pointer"
            >
              ${isLogin ? 'Sign up' : 'Sign in'}
            </button>
          </p>


        </footer>
      </section>
    </main>
  `;

  const toggleBtn = document.getElementById('toggle-password-btn');
  const passwordInput = document.getElementById('auth-password');
  toggleBtn?.addEventListener('click', () => {
    if (!passwordInput) return;
    const isHidden = passwordInput.type === 'password';
    passwordInput.type = isHidden ? 'text' : 'password';
    const icon = toggleBtn.querySelector('.material-symbols-outlined');
    if (icon) icon.textContent = isHidden ? 'visibility_off' : 'visibility';
    toggleBtn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
  });

  document.getElementById('switch-auth-mode-btn')?.addEventListener('click', () => {
    ui.authView = isLogin ? 'register' : 'login';
    renderApp();
  });

  document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('auth-error');
    const showError = (msg) => { if (errorEl) { errorEl.textContent = msg; errorEl.classList.remove('hidden'); } };
    const email = (document.getElementById('auth-email')?.value || '').trim().toLowerCase();
    const password = document.getElementById('auth-password')?.value || '';
    const name = (document.getElementById('auth-nama')?.value || '').trim();
    const submitButton = e.currentTarget.querySelector('button[type="submit"]');
    if (submitButton?.disabled) return;
    if (!email || !password || (!isLogin && !name)) { showError('Enter your name, email, and password.'); return; }
    if (!isLogin && password.length < 10) { showError('Password must be at least 10 characters.'); return; }
    if (submitButton) submitButton.disabled = true;
    try {
      const result = await api(isLogin ? 'login' : 'register', 'POST', isLogin ? { email, password } : { name, email, password });
      if (!isLogin) {
        ui.authView = 'login';
        renderApp();
        showToast('Account created. Please sign in.');
        return;
      }
      state.isAuthenticated = true;
      state.currentUser = { name: result.user.name, email: result.user.email, initials: getInitials(result.user.name), workspaceLabel: 'Personal space' };
      loadThemePreference();
      ui.activeView = 'general'; ui.selectedCategory = 'all';
      await loadServerState(); renderApp();
      showToast('You are signed in.');
    } catch (error) { showError(error.message); }
    finally { if (submitButton) submitButton.disabled = false; }
  });
}

function renderReminderCardHtml(reminder) {
  const countdown = getCountdownMeta(reminder.deadlineLocal, state.importantThresholdDays);
  const formattedDeadline = formatDeadlineDisplay(reminder.deadlineLocal);
  const countdownColorClass = countdown.isOverdue
    ? 'text-light-error'
    : countdown.isUrgent
      ? 'text-on-warning-container'
      : 'text-light-on-surface-variant';

  return `
    <article
      role="button"
      tabindex="0"
      data-reminder-id="${escapeHtml(reminder.id)}"
      aria-label="${escapeHtml(reminder.title)}, ${escapeHtml(displayCategory(reminder.category))}, deadline ${escapeHtml(formattedDeadline)}"
      class="reminder-card h-full flex flex-col justify-between gap-4 rounded-3xl bg-light-surface-container-lowest border border-light-outline-variant p-4 sm:p-6 shadow-none transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-light-outline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer text-left"
    >
      <header class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2.5">
          <span class="inline-flex items-center rounded-full bg-light-surface-container-low text-light-on-surface px-3 py-1 font-label text-label-md whitespace-nowrap">
            ${escapeHtml(displayCategory(reminder.category))}
          </span>
        </div>
      </header>

      <div class="flex flex-col gap-1 min-w-0">
        <h3 class="font-title text-title-md text-light-on-surface break-words">
          ${escapeHtml(reminder.title)}
        </h3>
        ${
          reminder.mainNote
            ? `<p class="font-title text-title-md text-light-on-surface tabular-nums break-words">${escapeHtml(reminder.mainNote)}</p>`
            : ''
        }
        ${
          reminder.smallNote
            ? `<p class="font-body text-body-md text-light-on-surface-variant text-pretty break-words">${escapeHtml(reminder.smallNote)}</p>`
            : ''
        }
      </div>

      <footer class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-2.5 border-t border-light-outline-variant/60">
        <div class="flex items-center gap-1.5 sm:gap-2 ${countdownColorClass}">
          <span class="material-symbols-outlined text-body-md" aria-hidden="true">schedule</span>
          <span class="font-label text-label-md tabular-nums whitespace-nowrap">
            ${escapeHtml(countdown.label)}
          </span>
        </div>

        <div class="flex items-center gap-2 sm:gap-2.5 text-light-on-surface-variant">
          <span class="font-label text-label-md tabular-nums">
            Deadline: ${escapeHtml(formattedDeadline)}
          </span>
          <span class="inline-flex items-center justify-center w-6 h-6 rounded-full bg-light-surface-container text-light-on-surface font-label text-label-sm shrink-0">
            ${escapeHtml(state.currentUser.initials)}
          </span>
        </div>
      </footer>
    </article>
  `;
}

function renderFilterChipsHtml() {
  const allPressed = ui.selectedCategory === 'all';
  const chips = [
    `
      <button
        type="button"
        data-category="all"
        aria-pressed="${allPressed}"
        class="category-chip inline-flex items-center justify-center rounded-full px-4 py-1.5 transition-colors duration-120 ease-out cursor-pointer whitespace-nowrap shrink-0 ${
          allPressed
            ? 'bg-light-primary text-light-on-primary'
            : 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low'
        }"
      >
        <span class="font-label text-label-lg">All</span>
      </button>
    `,
    ...state.categories.map((cat) => {
      const isSelected = ui.selectedCategory === cat;
      return `
        <button
          type="button"
          data-category="${escapeHtml(cat)}"
          aria-pressed="${isSelected}"
          class="category-chip inline-flex items-center justify-center rounded-full px-4 py-1.5 transition-colors duration-120 ease-out cursor-pointer whitespace-nowrap shrink-0 ${
            isSelected
              ? 'bg-light-primary text-light-on-primary'
              : 'bg-light-surface-container-lowest text-light-on-surface border border-light-outline-variant hover:bg-light-surface-container-low'
          }"
        >
          <span class="font-label text-label-lg">${escapeHtml(displayCategory(cat))}</span>
        </button>
      `;
    }),
    `
      <button
        type="button"
        data-action="open-categories"
        class="inline-flex items-center justify-center gap-1.5 rounded-full bg-light-surface-container-lowest text-light-on-surface-variant border border-dashed border-light-outline-variant px-4 py-1.5 transition-colors duration-120 ease-out hover:border-light-outline hover:text-light-on-surface cursor-pointer whitespace-nowrap shrink-0"
      >
        <span class="material-symbols-outlined text-body-md" aria-hidden="true">add</span>
        <span class="font-label text-label-lg">Categories</span>
      </button>
    `,
  ];
  return chips.join('');
}

function renderReminderListIntoContainer() {
  const container = document.getElementById('reminder-list-container');
  if (!container) return;

  const sorted = getSortedReminders();
  const baseList = ui.activeView === 'important' ? getImportantReminders(sorted) : sorted;
  const visible = filterReminders(baseList);
  const isFiltered = ui.selectedCategory !== 'all' || ui.searchQuery.trim().length > 0;
  const isImportant = ui.activeView === 'important';

  if (visible.length > 0) {
    container.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 items-stretch">
        ${visible.map(renderReminderCardHtml).join('')}
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="py-8 sm:py-10 flex flex-col items-center text-center gap-3">
        <span class="material-symbols-outlined text-4xl text-light-on-surface-variant" aria-hidden="true">
          ${isImportant && !isFiltered ? 'task_alt' : 'search_off'}
        </span>
        <div class="flex flex-col gap-1 max-w-sm">
          <h2 class="font-title text-title-md text-light-on-surface">
            ${
              isFiltered
                ? 'No reminders match your search'
                : isImportant
                  ? 'No reminders nearing their deadline'
                  : 'No reminders yet'
            }
          </h2>
          <p class="font-body text-body-md text-light-on-surface-variant text-pretty">
            ${
              isFiltered
                ? 'Try a different search term or choose another category.'
                : isImportant
                  ? `Reminders due within ${state.importantThresholdDays} days will appear here automatically.`
                  : 'Add a note and its deadline.'
            }
          </p>
        </div>
        ${
          isFiltered
            ? `
          <button
            type="button"
            data-action="reset-filters"
            class="mt-1 rounded-full border border-light-outline-variant px-5 py-2 font-label text-label-lg text-light-on-surface hover:bg-light-surface-container-low cursor-pointer"
          >
            Reset filterss
          </button>
        `
            : ''
        }
      </div>
    `;
  }

  const openReminderCard = (card) => {
    const id = card.getAttribute('data-reminder-id');
    if (!id) return;
    const isImportantCard = Boolean(card.closest('[aria-label="Important reminders"]'));
    ui.activeModal = isImportantCard
      ? { type: 'atur', id, tab: 'selesai' }
      : { type: 'edit', id };
    renderModal();
  };

  // Delegasi menjaga aksi card tetap aktif setelah daftar difilter atau dirender ulang.
  container.onclick = (event) => {
    const card = event.target instanceof Element ? event.target.closest('.reminder-card') : null;
    if (card && container.contains(card)) openReminderCard(card);
  };
  container.onkeydown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const card = event.target instanceof Element ? event.target.closest('.reminder-card') : null;
    if (!card || !container.contains(card)) return;
    event.preventDefault();
    openReminderCard(card);
  };
  container.querySelector('[data-action="reset-filters"]')?.addEventListener('click', () => {
    ui.selectedCategory = 'all';
    ui.searchQuery = '';
    renderApp();
  });

  container.querySelector('[data-action="open-add"]')?.addEventListener('click', () => {
    ui.activeModal = { type: 'add' };
    renderModal();
  });
}

function renderSettingsViewHtml() {
  const user = state.currentUser;
  return `
    <section aria-label="Account settings and preferences" class="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6 items-stretch">
      <article class="h-full flex flex-col justify-between gap-6 rounded-3xl bg-light-surface-container-lowest border border-light-outline-variant p-5 sm:p-6 shadow-none">
        <div class="flex flex-col gap-5">
          <div class="flex flex-col gap-1 pb-4 border-b border-light-outline-variant"><h2 class="font-headline text-headline-md text-light-on-surface">Account information</h2></div>
          <div class="flex items-center gap-4">
            <div class="flex items-center justify-center w-12 h-12 rounded-full bg-light-surface-container text-light-on-surface shrink-0"><span class="font-title text-title-md">${escapeHtml(user.initials)}</span></div>
            <div class="flex flex-col gap-0.5 min-w-0"><span class="font-title text-title-md text-light-on-surface truncate">${escapeHtml(user.name)}</span><span class="font-body text-body-md text-light-on-surface-variant truncate">${escapeHtml(user.email)}</span></div>
          </div>
          <div class="flex flex-col divide-light-outline-variant divide-y">
            <div class="flex flex-wrap items-center justify-between gap-2 py-3.5"><span class="font-body text-body-md text-light-on-surface-variant">Workspace</span><span class="font-label text-label-lg text-light-on-surface">${escapeHtml(user.workspaceLabel)}</span></div>
            <div class="flex flex-wrap items-center justify-between gap-2 py-3.5"><span class="font-body text-body-md text-light-on-surface-variant">Data summary</span><span class="font-label text-label-lg text-light-on-surface tabular-nums">${state.reminders.length} reminders · ${state.categories.length} categories</span></div>
          </div>
        </div>
        <footer class="flex items-center justify-end pt-2"><button type="button" id="logout-btn" class="w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-light-error text-light-on-error px-5 py-2.5 transition-colors duration-120 ease-out hover:bg-light-on-error-container cursor-pointer whitespace-nowrap"><span class="font-label text-label-lg">Sign out</span></button></footer>
      </article>
      <article class="h-full flex flex-col justify-between gap-6 rounded-3xl bg-light-surface-container-lowest border border-light-outline-variant p-5 sm:p-6 shadow-none">
        <div class="flex flex-col gap-6">
          <div class="flex flex-col gap-1"><h2 class="font-headline text-headline-md text-light-on-surface">Important reminder window</h2><p class="font-body text-body-md text-light-on-surface-variant">Choose how soon before a deadline reminders appear in Important.</p></div>
          <div class="flex flex-col gap-2"><label for="important-threshold-trigger" class="font-label text-label-lg text-light-on-surface">Show when time remaining</label>${renderCustomDropdownHtml('important-threshold', 'Show when time remaining', String(state.importantThresholdDays), [
            { value: '3', label: '3 days before deadline' }, { value: '5', label: '5 days before deadline' }, { value: '7', label: '7 days before deadline' }, { value: '14', label: '14 days before deadline' }
          ])}</div>
          <div class="flex flex-col gap-1 pt-4 border-t border-light-outline-variant"><h2 class="font-headline text-headline-md text-light-on-surface">Appearance</h2></div>
          <div class="flex flex-col gap-2"><label for="theme-preference-trigger" class="font-label text-label-lg text-light-on-surface">Customize your Theme</label>${renderCustomDropdownHtml('theme-preference', 'Theme', ui.themePreference, [{ value: 'system', label: 'System' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }])}</div>
        </div>
        <footer class="flex items-center justify-end pt-2"><button type="button" id="save-settings-btn" class="w-full sm:w-auto inline-flex items-center justify-center rounded-full bg-light-primary text-light-on-primary px-5 py-2.5 transition-colors duration-120 ease-out hover:bg-light-primary-container cursor-pointer whitespace-nowrap"><span id="save-settings-label" class="font-label text-label-lg">${ui.settingsSavedNotice ? 'Settings saved' : 'Save settings'}</span></button></footer>
      </article>
    </section>
  `;
}
function renderToast() {
  const toastRoot = document.getElementById('toast-root');
  if (!toastRoot) return;
  if (!ui.toastMessage) {
    toastRoot.innerHTML = '';
    return;
  }
  toastRoot.innerHTML = `
    <div
      role="status"
      aria-live="polite"
      class="fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 md:bottom-6 z-40 rounded-full bg-sidebar-pill text-on-sidebar-pill px-5 py-2.5 shadow-lg font-label text-label-md text-center"
    >
      ${escapeHtml(ui.toastMessage)}
    </div>
  `;
}

function openNotificationsModal() {
  const sorted = getSortedReminders();
  const important = getImportantReminders(sorted);
  const todayKey = getTodayDateKey();
  const todayKeys = important.map((r) => getNotificationKey(r, todayKey));
  if ('Notification' in window && important.length) {
    const notifyDevice = async () => {
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      if (permission === 'granted') {
        important.forEach(r => new Notification('Tempo · ' + r.title, { body: getCountdownMeta(r.deadlineLocal, state.importantThresholdDays).label + ' · ' + formatDeadlineDisplay(r.deadlineLocal), tag: 'tempo-' + r.id }));
      }
    };
    notifyDevice().catch(() => {});
  }
  if (todayKeys.length > 0) {
    const merged = new Set([
      ...state.seenNotificationKeys.filter((k) => k.startsWith(`${todayKey}|`)),
      ...todayKeys,
    ]);
    state.seenNotificationKeys = Array.from(merged);
    persist();
  }
  ui.activeModal = { type: 'notifications' };
  refreshNotificationBadges();
  renderModal();
}

function refreshNotificationBadges() {
  const sorted = getSortedReminders();
  const important = getImportantReminders(sorted);
  const unreadCount = getUnreadNotificationCount(important);

  const mobileActions = document.getElementById('mobile-header-actions');
  if (mobileActions) {
    mobileActions.innerHTML = renderHeaderActionsHtml(unreadCount, true);
    wireHeaderActionEvents(mobileActions);
  }
  const desktopActions = document.getElementById('desktop-header-actions');
  if (desktopActions) {
    desktopActions.innerHTML = renderHeaderActionsHtml(unreadCount, false);
    wireHeaderActionEvents(desktopActions);
  }
}

function wireHeaderActionEvents(container) {
  container.querySelector('[data-action="open-notifications"]')?.addEventListener('click', () => {
    openNotificationsModal();
  });
  container.querySelector('[data-action="open-settings"]')?.addEventListener('click', () => {
    ui.activeView = 'settings';
    ui.selectedCategory = 'all';
    ui.searchQuery = '';
    renderApp();
  });
}




function renderCustomDropdownHtml(id, label, selectedValue, options) {
  const selected = options.find((option) => String(option.value) === String(selectedValue)) || options[0];
  return `
    <div class="relative" data-custom-dropdown="${id}">
      <input type="hidden" id="${id}" value="${escapeHtml(String(selected?.value ?? ''))}">
      <button type="button" id="${id}-trigger" aria-label="${escapeHtml(label)}" aria-haspopup="listbox" aria-expanded="false" class="flex w-full items-center justify-between gap-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 text-left font-body text-body-md text-light-on-surface transition-colors hover:border-light-outline focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 cursor-pointer">
        <span id="${id}-selected-label" class="truncate">${escapeHtml(selected?.label ?? '')}</span>
        <span class="material-symbols-outlined shrink-0 text-title-md text-light-on-surface-variant transition-transform" data-dropdown-chevron="${id}" aria-hidden="true">expand_more</span>
      </button>
      <div id="${id}-menu" role="listbox" aria-label="${escapeHtml(label)}" class="hidden absolute left-0 top-full z-40 mt-2 max-h-60 w-full overflow-y-auto rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-1.5 shadow-lg">
        ${options.map((option) => {
          const active = String(option.value) === String(selected?.value);
          return `<button type="button" role="option" aria-selected="${active}" data-custom-option="${id}" data-value="${escapeHtml(String(option.value))}" data-label="${escapeHtml(option.label)}" class="flex w-full items-center justify-between gap-3 rounded-lg px-3.5 py-2.5 text-left font-body text-body-md transition-colors ${active ? 'bg-light-surface-container-low text-light-on-surface font-semibold' : 'text-light-on-surface hover:bg-light-surface-container-low'} cursor-pointer"><span>${escapeHtml(option.label)}</span><span class="material-symbols-outlined ${active ? '' : 'invisible'} text-title-md text-light-primary" data-option-check aria-hidden="true">check</span></button>`;
        }).join('')}
      </div>
    </div>
  `;
}

function wireCustomDropdown(id) {
  const wrapper = document.querySelector(`[data-custom-dropdown="${id}"]`);
  const valueField = document.getElementById(id);
  const trigger = document.getElementById(`${id}-trigger`);
  const label = document.getElementById(`${id}-selected-label`);
  const menu = document.getElementById(`${id}-menu`);
  const chevron = wrapper?.querySelector(`[data-dropdown-chevron="${id}"]`);
  if (!wrapper || !valueField || !trigger || !label || !menu) return;
  const setOpen = (open) => {
    menu.classList.toggle('hidden', !open);
    trigger.setAttribute('aria-expanded', String(open));
    chevron?.classList.toggle('rotate-180', open);
  };
  trigger.addEventListener('click', () => setOpen(menu.classList.contains('hidden')));
  wrapper.addEventListener('focusout', (event) => {
    if (!wrapper.contains(event.relatedTarget)) setOpen(false);
  });
  wrapper.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { setOpen(false); trigger.focus(); }
  });
  menu.querySelectorAll(`[data-custom-option="${id}"]`).forEach((optionButton) => {
    optionButton.addEventListener('click', () => {
      valueField.value = optionButton.dataset.value || '';
      label.textContent = optionButton.dataset.label || '';
      menu.querySelectorAll('[data-custom-option]').forEach((item) => {
        const active = item === optionButton;
        item.setAttribute('aria-selected', String(active));
        item.classList.toggle('bg-light-surface-container-low', active);
        item.classList.toggle('font-semibold', active);
        item.querySelector('[data-option-check]')?.classList.toggle('invisible', !active);
      });
      valueField.dispatchEvent(new Event('change', { bubbles: true }));
      setOpen(false);
      trigger.focus();
    });
  });
}

function renderDateTimeFieldHtml(id, label, localValue, helperText) {
  const displayValue = toInputDisplayDateTime(localValue);
  const timeValue = String(localValue || '').split('T')[1]?.slice(0, 5) || '17:00';
  const [initialHour, initialMinute] = timeValue.split(':').map(Number);
  const timeOptionClass = (active) => active ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface hover:bg-light-surface-container-lowest';
  return `
    <div class="flex flex-col gap-1.5">
      <label for="${id}-display" class="font-label text-label-lg text-light-on-surface">${label}</label>
      <div class="relative">
        <input id="${id}-display" type="text" readonly aria-haspopup="dialog" aria-expanded="false" placeholder="Choose date and time" value="${escapeHtml(displayValue)}" class="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 pr-12 font-body text-body-md text-light-on-surface tabular-nums transition-colors hover:border-light-outline focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 cursor-pointer">
        <span class="material-symbols-outlined pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-title-md text-light-on-surface-variant" aria-hidden="true">calendar_month</span>
      </div>
      <input id="${id}" type="hidden" value="${escapeHtml(localValue)}">
      <div id="${id}-calendar" role="group" aria-label="Calendar for ${label}" class="hidden rounded-2xl border border-light-outline-variant bg-light-surface-container-lowest p-4">
        <div class="flex items-center justify-between gap-3 mb-3">
          <button type="button" data-calendar-prev="${id}" aria-label="Previous month" class="inline-flex h-9 w-9 items-center justify-center rounded-full text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface cursor-pointer"><span class="material-symbols-outlined" aria-hidden="true">chevron_left</span></button>
          <div id="${id}-month" class="font-title text-title-md font-semibold text-light-on-surface capitalize"></div>
          <button type="button" data-calendar-next="${id}" aria-label="Next month" class="inline-flex h-9 w-9 items-center justify-center rounded-full text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface cursor-pointer"><span class="material-symbols-outlined" aria-hidden="true">chevron_right</span></button>
        </div>
        <div class="grid grid-cols-7 gap-1 text-center font-label text-label-md text-light-on-surface-variant mb-1">
          <span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span>
        </div>
        <div id="${id}-days" class="grid grid-cols-7 gap-1"></div>
        <div class="mt-4 flex items-center justify-between gap-3 border-t border-light-outline-variant pt-3">
          <span class="font-label text-label-lg text-light-on-surface">Hour</span>
          <button id="${id}-time-trigger" type="button" aria-expanded="false" aria-controls="${id}-time-picker" class="inline-flex min-w-28 items-center justify-between gap-3 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3 py-2 font-body text-body-md text-light-on-surface tabular-nums transition-colors hover:border-light-outline focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 cursor-pointer">
            <span id="${id}-time-label">${String(initialHour).padStart(2, '0')}:${String(initialMinute).padStart(2, '0')}</span>
            <span class="material-symbols-outlined text-title-md text-light-on-surface-variant" aria-hidden="true">schedule</span>
          </button>
        </div>
        <div id="${id}-time-picker" class="hidden mt-2 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-3">
          <div class="grid grid-cols-2 gap-3">
            <div>
              <p class="mb-2 font-label text-label-md text-light-on-surface-variant">Hour</p>
              <div id="${id}-hours" class="grid max-h-36 grid-cols-4 gap-1 overflow-y-auto rounded-lg bg-light-surface-container-lowest p-1">
                ${Array.from({ length: 24 }, (_, hour) => '<button type="button" data-time-hour="' + hour + '" class="flex h-8 items-center justify-center rounded-md font-label text-label-md tabular-nums transition-colors ' + (hour === initialHour ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface hover:bg-light-surface-container-low') + ' cursor-pointer">' + String(hour).padStart(2, '0') + '</button>').join('')}
              </div>
            </div>
            <div>
              <p class="mb-2 font-label text-label-md text-light-on-surface-variant">Minute</p>
              <div id="${id}-minutes" class="grid max-h-36 grid-cols-4 gap-1 overflow-y-auto rounded-lg bg-light-surface-container-lowest p-1">
                ${Array.from({ length: 60 }, (_, minute) => '<button type="button" data-time-minute="' + minute + '" class="flex h-8 items-center justify-center rounded-md font-label text-label-md tabular-nums transition-colors ' + (minute === initialMinute ? 'bg-light-primary text-light-on-primary' : 'text-light-on-surface hover:bg-light-surface-container-low') + ' cursor-pointer">' + String(minute).padStart(2, '0') + '</button>').join('')}
              </div>
            </div>
          </div>
          <div class="mt-3 flex justify-end">
            <button type="button" id="${id}-time-done" class="rounded-full bg-light-primary px-4 py-2 font-label text-label-lg text-light-on-primary hover:bg-light-primary-container cursor-pointer">Done choosing time</button>
          </div>
        </div>
        <div class="mt-3 flex justify-end">
          <button type="button" data-calendar-done="${id}" class="rounded-full bg-light-primary px-4 py-2 font-label text-label-lg text-light-on-primary hover:bg-light-primary-container cursor-pointer">Done</button>
        </div>
      </div>
      ${helperText ? `<span class="font-label text-label-md text-light-on-surface-variant">${helperText}</span>` : ''}
    </div>
  `;
}

function wireCalendarPicker(inputId) {
  const display = document.getElementById(`${inputId}-display`);
  const valueField = document.getElementById(inputId);
  const panel = document.getElementById(`${inputId}-calendar`);
  const monthLabel = document.getElementById(`${inputId}-month`);
  const daysGrid = document.getElementById(`${inputId}-days`);
  const timeTrigger = document.getElementById(`${inputId}-time-trigger`);
  const timeLabel = document.getElementById(`${inputId}-time-label`);
  const timePicker = document.getElementById(`${inputId}-time-picker`);
  const hoursGrid = document.getElementById(`${inputId}-hours`);
  const minutesGrid = document.getElementById(`${inputId}-minutes`);
  const timeDone = document.getElementById(`${inputId}-time-done`);
  if (!display || !valueField || !panel || !monthLabel || !daysGrid || !timeTrigger || !timeLabel || !timePicker || !hoursGrid || !minutesGrid || !timeDone) return;

  let selected = parseLocalDateTime(valueField.value);
  if (Number.isNaN(selected.getTime())) selected = new Date();
  let selectedHour = selected.getHours();
  let selectedMinute = selected.getMinutes();
  let visibleMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

  const updateValue = () => {
    selected.setHours(selectedHour, selectedMinute, 0, 0);
    valueField.value = `${dateKey(selected)}T${pad(selectedHour)}:${pad(selectedMinute)}`;
    display.value = toInputDisplayDateTime(valueField.value);
    timeLabel.textContent = `${pad(selectedHour)}:${pad(selectedMinute)}`;
  };

  const renderDays = () => {
    monthLabel.textContent = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(visibleMonth);
    const firstDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1);
    const offset = (firstDay.getDay() + 6) % 7;
    const start = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1 - offset);
    const todayKey = dateKey(new Date());
    daysGrid.innerHTML = Array.from({ length: 42 }, (_, index) => {
      const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const key = dateKey(day);
      const inMonth = day.getMonth() === visibleMonth.getMonth();
      const isSelected = key === dateKey(selected);
      const isToday = key === todayKey;
      const dayClass = isSelected
        ? 'bg-light-primary text-light-on-primary'
        : isToday
          ? 'border border-light-outline text-light-on-surface'
          : inMonth
            ? 'text-light-on-surface hover:bg-light-surface-container-low'
            : 'text-light-on-surface-variant/50 hover:bg-light-surface-container-low';
      return `<button type="button" data-calendar-day="${key}" aria-pressed="${isSelected}" class="mx-auto flex h-9 w-9 items-center justify-center rounded-full font-label text-label-lg tabular-nums transition-colors ${dayClass} cursor-pointer">${day.getDate()}</button>`;
    }).join('');
  };

  const setOpen = (open) => {
    panel.classList.toggle('hidden', !open);
    display.setAttribute('aria-expanded', String(open));
    if (open) {
      renderDays();
      panel.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  };

  display.addEventListener('click', () => setOpen(panel.classList.contains('hidden')));
  display.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setOpen(panel.classList.contains('hidden'));
    }
  });
  panel.querySelector(`[data-calendar-prev="${inputId}"]`)?.addEventListener('click', () => {
    visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() - 1, 1);
    renderDays();
  });
  panel.querySelector(`[data-calendar-next="${inputId}"]`)?.addEventListener('click', () => {
    visibleMonth = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 1);
    renderDays();
  });
  daysGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-calendar-day]');
    if (!button) return;
    const [year, month, day] = button.dataset.calendarDay.split('-').map(Number);
    selected = new Date(year, month - 1, day, selected.getHours(), selected.getMinutes(), 0, 0);
    visibleMonth = new Date(year, month - 1, 1);
    updateValue();
    renderDays();
  });
  const renderTimeSelection = () => {
    hoursGrid.querySelectorAll('[data-time-hour]').forEach((button) => {
      const active = Number(button.dataset.timeHour) === selectedHour;
      button.classList.toggle('bg-light-primary', active);
      button.classList.toggle('text-light-on-primary', active);
      button.classList.toggle('text-light-on-surface', !active);
      button.setAttribute('aria-pressed', String(active));
    });
    minutesGrid.querySelectorAll('[data-time-minute]').forEach((button) => {
      const active = Number(button.dataset.timeMinute) === selectedMinute;
      button.classList.toggle('bg-light-primary', active);
      button.classList.toggle('text-light-on-primary', active);
      button.classList.toggle('text-light-on-surface', !active);
      button.setAttribute('aria-pressed', String(active));
    });
    timeLabel.textContent = String(selectedHour).padStart(2, '0') + ':' + String(selectedMinute).padStart(2, '0');
  };
  timeTrigger.addEventListener('click', () => {
    const open = timePicker.classList.contains('hidden');
    timePicker.classList.toggle('hidden', !open);
    timeTrigger.setAttribute('aria-expanded', String(open));
    if (open) timePicker.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  hoursGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-time-hour]');
    if (!button) return;
    selectedHour = Number(button.dataset.timeHour);
    updateValue(); renderTimeSelection();
  });
  minutesGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-time-minute]');
    if (!button) return;
    selectedMinute = Number(button.dataset.timeMinute);
    updateValue(); renderTimeSelection();
  });
  timeDone.addEventListener('click', () => {
    timePicker.classList.add('hidden');
    timeTrigger.setAttribute('aria-expanded', 'false');
  });
  panel.querySelector(`[data-calendar-done="${inputId}"]`)?.addEventListener('click', () => setOpen(false));
  renderDays();
}
function renderModal() {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;
  const modal = ui.activeModal;
  if (!modal) {
    modalRoot.innerHTML = '';
    return;
  }

  let labelledBy = 'modal-title';
  let bodyHtml = '';
  const isFormModal = modal.type === 'add' || modal.type === 'edit';

  if (modal.type === 'add' || modal.type === 'edit') {

    const isEdit = modal.type === 'edit';
    const existing = isEdit ? state.reminders.find((r) => r.id === modal.id) : null;
    if (isEdit && !existing) {
      ui.activeModal = null;
      modalRoot.innerHTML = '';
      return;
    }

    labelledBy = isEdit ? 'edit-reminder-title' : 'tambah-reminder-title';
    const initTitle = existing ? existing.title : '';
    const initCategory =
      existing && state.categories.includes(existing.category) ? existing.category : 'Umum';
    const initMainNote = existing ? existing.mainNote : '';
    const initSmallNote = existing ? existing.smallNote : '';
    const initDeadlineLocal = existing
      ? existing.deadlineLocal
      : getDefaultNewDeadlineLocal(3);

    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="${labelledBy}" class="font-headline text-headline-md text-light-on-surface">
            ${isEdit ? 'Edit reminder' : 'Add reminder'}
          </h2>
          ${
            !isEdit
              ? '<p class="font-body text-body-md text-light-on-surface-variant">Add a note and its deadline.</p>'
              : ''
          }
        </div>
        <button
          type="button"
          data-modal-close
          aria-label="Close dialog"
          class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer shrink-0"
        >
          <span class="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
        </button>
      </header>

      <form id="reminder-modal-form" class="min-h-0 flex-1 overflow-y-auto modal-form-scroll flex flex-col gap-5 pr-1" novalidate>
        <div class="flex flex-col gap-1.5">
          <label for="reminder-input-nama" class="font-label text-label-lg text-light-on-surface">
            Reminder name *
          </label>
          <input
            id="reminder-input-nama"
            type="text"
            value="${escapeHtml(initTitle)}"
            placeholder="e.g. Pay the internet bill"
            class="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant transition-colors focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 hover:border-light-outline"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label for="reminder-input-kategori-trigger" class="font-label text-label-lg text-light-on-surface">
            Categories
          </label>
          ${renderCustomDropdownHtml("reminder-input-kategori", "Categories", initCategory, state.categories.map((cat) => ({ value: cat, label: displayCategory(cat) })))}
        </div>

        <div class="flex flex-col gap-1.5">
          <label for="reminder-input-utama" class="font-label text-label-lg text-light-on-surface">
            Main note ·
            <span class="text-light-on-surface-variant font-normal">will be shown in bold</span>
          </label>
          <input
            id="reminder-input-utama"
            type="text"
            value="${escapeHtml(initMainNote)}"
            placeholder="e.g. $59/month"
            class="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant tabular-nums transition-colors focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 hover:border-light-outline"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label for="reminder-input-kecil" class="font-label text-label-lg text-light-on-surface">
            Short note
          </label>
          <textarea
            id="reminder-input-kecil"
            rows="3"
            maxlength="140"
            placeholder="Short note (max. 140 characters)"
            class="rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant transition-colors focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 hover:border-light-outline"
          >${escapeHtml(initSmallNote)}</textarea>
          <span id="small-note-counter" class="font-label text-label-md text-light-on-surface-variant tabular-nums">
            ${initSmallNote.length}/140 characters
          </span>
        </div>

        ${renderDateTimeFieldHtml("reminder-input-deadline", "Deadline *", initDeadlineLocal, isEdit ? "This date and time determine the countdown." : "This date and time determine the countdown and Important list.")}\r\n\r\n        <p id="modal-form-error" role="alert" class="hidden font-label text-label-md text-light-error bg-light-error-container/60 rounded-lg px-3.5 py-2"></p>

        <footer class="sticky bottom-0 flex flex-col-reverse sm:flex-row sm:items-center gap-2.5 sm:gap-3 mt-2 -mx-1 px-1 pt-4 pb-1 border-t border-light-outline-variant bg-light-surface-container-lowest/95 backdrop-blur-sm ${
          isEdit ? 'sm:justify-between' : 'sm:justify-end'
        }">
          ${
            isEdit
              ? `
            <button
              type="button"
              id="delete-reminder-btn"
              class="w-full sm:w-auto rounded-full border border-light-error-container bg-light-surface-container-lowest text-light-error px-5 py-2.5 hover:bg-light-error-container transition-colors duration-120 ease-out cursor-pointer whitespace-nowrap"
            >
              <span class="font-label text-label-lg">Delete reminder</span>
            </button>
          `
              : ''
          }
          <div class="flex flex-col-reverse sm:flex-row sm:items-center gap-2.5 sm:gap-3 sm:ml-auto">
            <button
              type="button"
              data-modal-close
              class="w-full sm:w-auto rounded-full border border-light-outline-variant px-5 py-2.5 text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-120 ease-out cursor-pointer whitespace-nowrap"
            >
              <span class="font-label text-label-lg">Cancel</span>
            </button>
            <button
              type="submit"
              class="w-full sm:w-auto rounded-full bg-light-primary text-light-on-primary px-5 py-2.5 hover:bg-light-primary-container transition-colors duration-120 ease-out cursor-pointer whitespace-nowrap"
            >
              <span class="font-label text-label-lg">
                ${isEdit ? 'Save changes' : 'Save reminder'}
              </span>
            </button>
          </div>
        </footer>
      </form>
    `;
  } else if (modal.type === 'atur') {
    const reminder = state.reminders.find((r) => r.id === modal.id);
    if (!reminder) {
      ui.activeModal = null;
      modalRoot.innerHTML = '';
      return;
    }

    labelledBy = 'atur-reminder-title';
    const countdown = getCountdownMeta(reminder.deadlineLocal, state.importantThresholdDays);
    const formattedDeadline = formatDeadlineDisplay(reminder.deadlineLocal);
    const suggestedLocal = addDaysToDeadlineLocal(reminder.deadlineLocal, 5);

    const isExtend = modal.tab === 'extend';

    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="atur-reminder-title" class="font-headline text-headline-md text-light-on-surface">
            Manage reminder
          </h2>
          <p class="font-body text-body-md text-light-on-surface-variant">
            Choose an action for this reminder nearing its deadline.
          </p>
        </div>
        <button
          type="button"
          data-modal-close
          aria-label="Close dialog"
          class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer shrink-0"
        >
          <span class="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
        </button>
      </header>

      <article class="flex flex-col gap-2 rounded-2xl bg-light-surface-container-low border border-light-outline-variant/80 p-4 sm:p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-label text-label-md text-light-on-surface-variant tabular-nums">
            ${escapeHtml(displayCategory(reminder.category))} · ${escapeHtml(countdown.label)}
          </span>
          <button
            type="button"
            id="atur-edit-detail-btn"
            class="font-label text-label-md text-light-on-surface hover:underline cursor-pointer"
          >
            Edit detailss
          </button>
        </div>
        <div class="flex flex-col gap-0.5 min-w-0">
          <h3 class="font-title text-title-md text-light-on-surface break-words">
            ${escapeHtml(reminder.title)}
          </h3>
          ${
            reminder.mainNote
              ? `<p class="font-title text-title-md text-light-on-surface tabular-nums break-words">${escapeHtml(reminder.mainNote)}</p>`
              : ''
          }
          ${
            reminder.smallNote
              ? `<p class="font-body text-body-md text-light-on-surface-variant break-words">${escapeHtml(reminder.smallNote)}</p>`
              : ''
          }
        </div>
        <p class="font-body text-body-md text-light-on-surface-variant pt-1 tabular-nums">
          Deadline: <strong class="font-semibold text-light-on-surface">${escapeHtml(formattedDeadline)}</strong>
        </p>
      </article>

      <div role="tablist" aria-label="Choose a reminder action" class="grid grid-cols-2 gap-1 rounded-xl bg-light-surface-container-low p-1">
        <button
          type="button"
          role="tab"
          data-atur-tab="selesai"
          aria-selected="${!isExtend}"
          class="rounded-lg py-2.5 transition-all duration-150 ease-out cursor-pointer ${
            !isExtend
              ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm'
              : 'text-light-on-surface-variant hover:text-light-on-surface'
          }"
        >
          <span class="font-label text-label-lg">Done</span>
        </button>
        <button
          type="button"
          role="tab"
          data-atur-tab="extend"
          aria-selected="${isExtend}"
          class="rounded-lg py-2.5 transition-all duration-150 ease-out cursor-pointer ${
            isExtend
              ? 'bg-light-surface-container-lowest text-light-on-surface shadow-sm'
              : 'text-light-on-surface-variant hover:text-light-on-surface'
          }"
        >
          <span class="font-label text-label-lg">Extend</span>
        </button>
      </div>

      ${
        isExtend
          ? `
        ${renderDateTimeFieldHtml("extend-deadline-input", "New deadline", suggestedLocal, "Choose a new reminder deadline date and time.")}\r\n      `
          : ''
      }

      <p class="font-body text-body-md text-light-on-surface-variant">
        ${
          !isExtend
            ? 'Mark as done. The reminder will disappear from General and Important.'
            : 'Extend the deadline to keep this reminder active.'
        }
      </p>

      <p id="modal-form-error" role="alert" class="hidden font-label text-label-md text-light-error bg-light-error-container/60 rounded-lg px-3.5 py-2"></p>

      <button
        type="button"
        id="atur-submit-btn"
        class="w-full inline-flex items-center justify-center rounded-full bg-light-primary text-light-on-primary px-5 py-3 transition-colors duration-120 ease-out hover:bg-light-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary cursor-pointer"
      >
        <span class="font-label text-label-lg">
          ${!isExtend ? 'Mark as done' : 'Extend deadline'}
        </span>
      </button>
    `;
  } else if (modal.type === 'confirm') {
    labelledBy = 'confirm-title';
    const isCategoryDelete = modal.action === 'delete-category';
    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex items-start gap-3.5">
          <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-light-error-container text-light-error">
            <span class="material-symbols-outlined text-title-md" aria-hidden="true">${isCategoryDelete ? 'folder_delete' : 'delete'}</span>
          </div>
          <div class="flex flex-col gap-1">
            <h2 id="confirm-title" class="font-headline text-headline-md text-light-on-surface">${isCategoryDelete ? 'Delete category?' : 'Delete reminder?'}</h2>
            <p class="font-body text-body-md text-light-on-surface-variant">${isCategoryDelete ? 'Category “' + escapeHtml(modal.categoryName) + '” will be deleted. Its reminders will move to General.' : 'This reminder will be removed from your list and cannot be restored in the app.'}</p>
          </div>
        </div>
        <button type="button" data-modal-close aria-label="Close confirmation" class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </header>
      <footer class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 border-t border-light-outline-variant pt-4">
        <button type="button" data-modal-close class="w-full sm:w-auto rounded-full border border-light-outline-variant px-5 py-2.5 text-light-on-surface hover:bg-light-surface-container-low cursor-pointer"><span class="font-label text-label-lg">Cancel</span></button>
        <button type="button" data-confirm-action class="w-full sm:w-auto rounded-full bg-light-error px-5 py-2.5 text-light-on-error hover:bg-light-on-error-container cursor-pointer"><span class="font-label text-label-lg">${isCategoryDelete ? 'Delete category' : 'Delete reminder'}</span></button>
      </footer>
    `;
  } else if (modal.type === 'rename-category') {
    labelledBy = 'rename-category-title';
    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="rename-category-title" class="font-headline text-headline-md text-light-on-surface">Rename category</h2>
          <p class="font-body text-body-md text-light-on-surface-variant">Enter a new name for “${escapeHtml(modal.oldName)}”.</p>
        </div>
        <button type="button" data-modal-close aria-label="Close category rename dialog" class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>
      </header>
      <form id="rename-category-form" class="flex flex-col gap-4" novalidate>
        <div class="flex flex-col gap-1.5">
          <label for="rename-category-input" class="font-label text-label-lg text-light-on-surface">Category name</label>
          <input id="rename-category-input" type="text" maxlength="50" value="${escapeHtml(modal.oldName)}" class="w-full rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 font-body text-body-md text-light-on-surface focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10">
          <p id="rename-category-error" role="alert" class="hidden rounded-lg bg-light-error-container/60 px-3.5 py-2 font-label text-label-md text-light-error"></p>
        </div>
        <footer class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 border-t border-light-outline-variant pt-4">
          <button type="button" data-modal-close class="w-full sm:w-auto rounded-full border border-light-outline-variant px-5 py-2.5 text-light-on-surface hover:bg-light-surface-container-low cursor-pointer"><span class="font-label text-label-lg">Cancel</span></button>
          <button type="submit" class="w-full sm:w-auto rounded-full bg-light-primary px-5 py-2.5 text-light-on-primary hover:bg-light-primary-container cursor-pointer"><span class="font-label text-label-lg">Save name</span></button>
        </footer>
      </form>
    `;
  } else if (modal.type === 'categories') {
    labelledBy = 'kategori-title';
    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="kategori-title" class="font-headline text-headline-md text-light-on-surface">
            Manage categories
          </h2>
          <p class="font-body text-body-md text-light-on-surface-variant">
            Categories help organize your reminders.
          </p>
        </div>
        <button
          type="button"
          data-modal-close
          aria-label="Close category manager"
          class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer shrink-0"
        >
          <span class="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
        </button>
      </header>

      <div class="flex flex-col gap-4">
        <form id="add-category-form" class="flex flex-col gap-2" novalidate>
          <label for="new-category-input" class="font-label text-label-lg text-light-on-surface">
            Add a new category
          </label>
          <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <input
              id="new-category-input"
              type="text"
              placeholder="For example: School"
              class="flex-1 min-w-0 rounded-xl border border-light-outline-variant bg-light-surface-container-low px-4 py-3 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant transition-colors focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/10 hover:border-light-outline"
            />
            <button
              type="submit"
              class="rounded-full bg-light-primary text-light-on-primary px-5 py-2.5 hover:bg-light-primary-container transition-colors duration-120 ease-out cursor-pointer shrink-0"
            >
              <span class="font-label text-label-lg">Add</span>
            </button>
          </div>
          <p id="category-error" role="alert" class="hidden font-label text-label-md text-light-error"></p>
        </form>

        <div id="category-list" class="flex flex-col gap-2.5 max-h-60 overflow-y-auto">
          ${renderCategoryListItemsHtml()}
        </div>
      </div>

      <footer class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mt-1 pt-4 border-t border-light-outline-variant">
        <span class="font-label text-label-md text-light-on-surface-variant">
          Reminders from a deleted category will be moved to General.
        </span>
        <button
          type="button"
          data-modal-close
          class="w-full sm:w-auto rounded-full border border-light-outline-variant px-5 py-2.5 sm:py-2 text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-120 ease-out cursor-pointer shrink-0"
        >
          <span class="font-label text-label-lg">Done</span>
        </button>
      </footer>
    `;
  } else if (modal.type === 'notifications') {
    labelledBy = 'notif-title';
    const urgentReminders = getImportantReminders(getSortedReminders());

    bodyHtml = `
      <header class="flex items-start justify-between gap-4">
        <div class="flex flex-col gap-1">
          <h2 id="notif-title" class="font-headline text-headline-md text-light-on-surface">
            Notifications
          </h2>
          <p class="font-body text-body-md text-light-on-surface-variant">
            Summary of reminders nearing their deadlines.
          </p>
        </div>
        <button
          type="button"
          data-modal-close
          aria-label="Close notifications"
          class="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer shrink-0"
        >
          <span class="material-symbols-outlined text-title-md" aria-hidden="true">close</span>
        </button>
      </header>

      <div class="flex flex-col gap-3 max-h-96 overflow-y-auto">
        ${
          urgentReminders.length > 0
            ? urgentReminders
                .map((r) => {
                  const countdown = getCountdownMeta(
                    r.deadlineLocal,
                    state.importantThresholdDays
                  );
                  const formattedDeadline = formatDeadlineDisplay(r.deadlineLocal);
                  return `
                    <button
                      type="button"
                      data-notif-id="${escapeHtml(r.id)}"
                      class="notif-item flex items-start sm:items-center gap-3.5 sm:gap-4 rounded-xl border border-light-outline-variant p-3.5 sm:p-4 text-left transition-colors duration-120 ease-out hover:border-light-outline hover:bg-light-surface-container-low/40 cursor-pointer"
                    >
                      <div class="flex items-center justify-center w-10 h-10 rounded-full shrink-0 ${
                        countdown.isOverdue
                          ? 'bg-light-error-container text-light-on-error-container'
                          : 'bg-warning-container text-on-warning-container'
                      }">
                        <span class="material-symbols-outlined text-title-md" aria-hidden="true">schedule</span>
                      </div>
                      <div class="flex flex-col gap-0.5 min-w-0">
                        <h3 class="font-title text-title-md text-light-on-surface break-words">
                          ${escapeHtml(r.title)}
                        </h3>
                        <p class="font-body text-body-md text-light-on-surface-variant tabular-nums">
                          ${escapeHtml(countdown.label)} · ${escapeHtml(formattedDeadline)}
                        </p>
                        <span class="font-label text-label-md text-light-on-surface-variant">
                          ${escapeHtml(displayCategory(r.category))}
                        </span>
                      </div>
                    </button>
                  `;
                })
                .join('')
            : `
              <div class="rounded-xl border border-light-outline-variant p-6 text-center flex flex-col items-center gap-1.5">
                <span class="font-title text-title-md text-light-on-surface">
                  You are all caught up
                </span>
                <span class="font-body text-body-md text-light-on-surface-variant">
                  No reminders due within the next ${state.importantThresholdDays} days.
                </span>
              </div>
            `
        }
      </div>
    `;
  }

  modalRoot.innerHTML = `
    <div
      id="modal-backdrop"
      class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-light-on-surface/25 backdrop-blur-[1px] overflow-y-auto"
    >
      <section
        id="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="${labelledBy}"
        class="w-full max-w-xl ${isFormModal ? 'max-h-[90vh] overflow-hidden' : 'max-h-[92vh] overflow-y-auto'} rounded-2xl bg-light-surface-container-lowest border border-light-outline-variant p-5 sm:p-7 shadow-2xl flex flex-col gap-5 my-auto"
      >
        ${bodyHtml}
      </section>
    </div>
  `;

  const closeModal = () => {
    ui.activeModal = modal.returnTo || null;
    renderModal();
  };

  document.getElementById('modal-backdrop')?.addEventListener('click', (e) => {
    if (e.target === e.currentTarget) closeModal();
  });
  modalRoot.querySelectorAll('[data-modal-close]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  if (modal.type === 'add' || modal.type === 'edit') {
    wireCustomDropdown('reminder-input-kategori');
    wireCalendarPicker('reminder-input-deadline');
    const isEdit = modal.type === 'edit';
    const smallNoteEl = document.getElementById('reminder-input-kecil');
    const counterEl = document.getElementById('small-note-counter');
    smallNoteEl?.addEventListener('input', () => {
      if (smallNoteEl.value.length > 140) {
        smallNoteEl.value = smallNoteEl.value.slice(0, 140);
      }
      if (counterEl) {
        counterEl.textContent = `${smallNoteEl.value.length}/140 karakter`;
      }
    });

    document.getElementById('delete-reminder-btn')?.addEventListener('click', () => {
      ui.activeModal = { type: 'confirm', action: 'delete-reminder', id: modal.id, returnTo: { type: 'edit', id: modal.id } };
      renderModal();
    });

    document.getElementById('reminder-modal-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errorEl = document.getElementById('modal-form-error');
      const showError = (msg) => {
        if (!errorEl) return;
        errorEl.textContent = msg;
        errorEl.classList.remove('hidden');
      };

      const title = (document.getElementById('reminder-input-nama')?.value || '').trim();
      if (!title) {
        showError('Reminder name is required.');
        return;
      }

      const deadlineRaw = document.getElementById('reminder-input-deadline')?.value || '';
      const parsedDeadline = deadlineRaw ? parseLocalDateTime(deadlineRaw) : null;
      if (!parsedDeadline || Number.isNaN(parsedDeadline.getTime())) {
        showError('Choose a valid deadline date and time.');
        return;
      }

      const category = document.getElementById('reminder-input-kategori')?.value || 'Umum';
      const mainNote = (document.getElementById('reminder-input-utama')?.value || '').trim();
      const smallNote = (document.getElementById('reminder-input-kecil')?.value || '')
        .trim()
        .slice(0, 140);

      const idCategory = getCategoryId(category);
      if (!idCategory) { showError('Invalid category. Reload the page and try again.'); return; }
      const payload = { id_category: idCategory, name: title, main_note: mainNote, small_note: smallNote, deadline: toUtcString(parsedDeadline) };
      try {
        if (isEdit) await api('reminders', 'PATCH', { ...payload, id_reminder: Number(modal.id) });
        else await api('reminders', 'POST', payload);
        await loadServerState(); ui.activeModal = null; renderApp(); showToast(isEdit ? 'Reminder changes saved.' : 'New reminder added.');
      } catch (error) { showError(error.message); }
    });
  } else if (modal.type === 'confirm') {
    modalRoot.querySelector('[data-confirm-action]')?.addEventListener('click', async () => {
      try {
        if (modal.action === 'delete-reminder') {
          await api('reminders', 'DELETE', { id_reminder: Number(modal.id) });
          await loadAndRender();
          ui.activeModal = null;
          renderApp();
          showToast('Reminder deleted.');
          return;
        }
        if (modal.action === 'delete-category') {
          await api('categories', 'DELETE', { id_category: Number(modal.id) });
          if (ui.selectedCategory === modal.categoryName) ui.selectedCategory = 'all';
          await loadServerState();
          ui.activeModal = modal.returnTo || { type: 'categories' };
          renderApp();
          showToast(`Category “${displayCategory(modal.categoryName)}” deleted. Its reminders were moved to General.`);
        }
      } catch (error) {
        showToast(error.message);
      }
    });
  } else if (modal.type === 'rename-category') {
    document.getElementById('rename-category-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = document.getElementById('rename-category-input');
      const errorEl = document.getElementById('rename-category-error');
      const nextName = (input?.value || '').trim();
      const showError = (message) => { if (errorEl) { errorEl.textContent = message; errorEl.classList.remove('hidden'); } };
      if (!nextName || nextName.toLowerCase() === 'umum') { showError('Invalid category name.'); return; }
      if (nextName === modal.oldName) { ui.activeModal = modal.returnTo || { type: 'categories' }; renderModal(); return; }
      try {
        await api('categories', 'PATCH', { id_category: Number(modal.categoryId), name: nextName });
        if (ui.selectedCategory === modal.oldName) ui.selectedCategory = nextName;
        await loadServerState();
        ui.activeModal = modal.returnTo || { type: 'categories' };
        renderApp();
        showToast('Category name updated.');
      } catch (error) {
        showError(error.message);
      }
    });
  } else if (modal.type === 'atur') {
    document.getElementById('atur-edit-detail-btn')?.addEventListener('click', () => {
      ui.activeModal = { type: 'edit', id: modal.id };
      renderModal();
    });

    modalRoot.querySelectorAll('[data-atur-tab]').forEach((tabBtn) => {
      tabBtn.addEventListener('click', () => {
        const nextTab = tabBtn.getAttribute('data-atur-tab');
        if (nextTab === 'selesai' || nextTab === 'extend') {
          ui.activeModal = { type: 'atur', id: modal.id, tab: nextTab };
          renderModal();
        }
      });
    });

    if (modal.tab === 'extend') {
      wireCalendarPicker('extend-deadline-input');

    }

    document.getElementById('atur-submit-btn')?.addEventListener('click', () => {
      if (modal.tab === 'selesai') {
        api('reminders', 'PATCH', { id_reminder: Number(modal.id), action: 'done' }).then(async () => {
          await loadAndRender(); ui.activeModal = null; renderApp(); showToast('Reminder marked as done.');
        }).catch(error => showToast(error.message));
        return;
      }

      const extendRaw = document.getElementById('extend-deadline-input')?.value || '';
      const parsed = extendRaw ? parseLocalDateTime(extendRaw) : null;
      if (!parsed || Number.isNaN(parsed.getTime())) {
        const errorEl = document.getElementById('modal-form-error');
        if (errorEl) {
          errorEl.textContent =
            'Choose a valid new deadline date and time.';
          errorEl.classList.remove('hidden');
        }
        return;
      }

      api('reminders', 'PATCH', { id_reminder: Number(modal.id), action: 'extend', deadline: toUtcString(parsed) }).then(async () => {
        await loadAndRender(); ui.activeModal = null; renderApp(); showToast('Reminder deadline extended.');
      }).catch(error => {
        const errorEl = document.getElementById('modal-form-error');
        if (errorEl) { errorEl.textContent = error.message; errorEl.classList.remove('hidden'); }
      });
    });
  } else if (modal.type === 'categories') {
    wireCategoryModalEvents();
  } else if (modal.type === 'notifications') {
    modalRoot.querySelectorAll('.notif-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-notif-id');
        if (!id) return;
        ui.activeModal = { type: 'atur', id, tab: 'selesai' };
        renderModal();
      });
    });
  }
}

function renderCategoryListItemsHtml() {
  return state.categories.map((cat) => {
    const isDefault = cat === 'Umum';
    const count = state.reminders.filter((r) => r.category === cat).length;
    return `<div class="flex items-center justify-between gap-3 rounded-xl border border-light-outline-variant px-4 py-3.5"><span class="font-body text-body-md text-light-on-surface min-w-0 break-words"><strong class="font-semibold">${escapeHtml(displayCategory(cat))}</strong> · <span class="text-light-on-surface-variant tabular-nums">${isDefault ? 'default category' : `${count} reminders`}</span></span>${isDefault ? '<span class="font-label text-label-md text-light-on-surface-variant whitespace-nowrap shrink-0">Cannot be changed</span>' : `<div class="flex gap-3"><button type="button" data-rename-category="${escapeHtml(cat)}" class="font-label text-label-md text-light-primary hover:underline cursor-pointer">Rename</button><button type="button" data-delete-category="${escapeHtml(cat)}" class="font-label text-label-md text-light-error hover:underline cursor-pointer">Delete</button></div>`}</div>`;
  }).join('');
}
function wireCategoryModalEvents() {
  const form = document.getElementById('add-category-form');
  const input = document.getElementById('new-category-input');
  const errEl = document.getElementById('category-error');
  const listEl = document.getElementById('category-list');

  listEl?.querySelectorAll('[data-delete-category]').forEach((btn) => btn.addEventListener('click', () => {
    const name = btn.getAttribute('data-delete-category');
    const id = getCategoryId(name);
    if (!id || name === 'Umum') return;
    ui.activeModal = { type: 'confirm', action: 'delete-category', id, categoryName: name, returnTo: { type: 'categories' } };
    renderModal();
  }));

  listEl?.querySelectorAll('[data-rename-category]').forEach((btn) => btn.addEventListener('click', () => {
    const oldName = btn.getAttribute('data-rename-category');
    const id = getCategoryId(oldName);
    if (!id || oldName === 'Umum') return;
    ui.activeModal = { type: 'rename-category', categoryId: id, oldName, returnTo: { type: 'categories' } };
    renderModal();
  }));

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = (input?.value || '').trim();
    if (!name || name.toLowerCase() === 'umum') {
      if (errEl) { errEl.textContent = 'Invalid category name.'; errEl.classList.remove('hidden'); }
      return;
    }
    try {
      await api('categories', 'POST', { name });
      await loadServerState();
      ui.activeModal = { type: 'categories' };
      renderApp();
      showToast(`Category “${name}” added.`);
    } catch (error) {
      if (errEl) { errEl.textContent = error.message; errEl.classList.remove('hidden'); }
    }
  });
}

function wireFilterChipEvents() {
  const chipsContainer = document.getElementById('filter-chips-group');
  if (!chipsContainer) return;

  chipsContainer.querySelectorAll('.category-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      ui.selectedCategory = chip.getAttribute('data-category') || 'all';
      chipsContainer.innerHTML = renderFilterChipsHtml();
      wireFilterChipEvents();
      renderReminderListIntoContainer();
    });
  });

  chipsContainer.querySelector('[data-action="open-categories"]')?.addEventListener('click', () => {
    ui.activeModal = { type: 'categories' };
    renderModal();
  });
}

function renderApp() {
  if (!state.isAuthenticated) {
    renderAuthScreen();
    return;
  }

  const sorted = getSortedReminders();
  const important = getImportantReminders(sorted);
  const unreadCount = getUnreadNotificationCount(important);

  const pageTitle =
    ui.activeView === 'general'
      ? 'General'
      : ui.activeView === 'important'
        ? 'Important'
        : 'Settings';

  const importantAriaLabel =
    important.length > 0
      ? `Important, ${important.length} reminders nearing their deadline`
      : 'Important';

  rootEl.innerHTML = `
    <div class="min-h-screen flex flex-col md:flex-row bg-light-surface text-light-on-surface">
      <aside
        aria-label="Main navigation"
        class="md:w-24 lg:w-28 shrink-0 flex md:flex-col items-center justify-between md:justify-start gap-4 md:gap-6 px-4 pt-4 pb-2 sm:px-6 sm:pt-5 md:px-5 md:py-8 md:fixed md:inset-y-0 md:z-10 bg-light-surface"
      >
        <button
          type="button"
          data-nav-view="general"
          aria-label="Tempo home"
          class="flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-light-primary text-light-on-primary shadow-sm  cursor-pointer shrink-0"
        >
          <span class="font-headline text-title-lg">T</span>
        </button>

        <div id="mobile-header-actions" class="md:hidden">
          ${renderHeaderActionsHtml(unreadCount, true)}
        </div>

        <nav
          aria-label="Workspace menu"
          class="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 md:static md:translate-x-0 md:z-auto flex md:flex-col items-center gap-2 sm:gap-3 md:gap-4 rounded-full bg-sidebar-pill p-1.5 sm:p-2 shadow-xl md:shadow-lg"
        >
          <button
            type="button"
            id="sidebar-add-btn"
            title="Add reminder"
            aria-label="Add a new reminder"
            class="group relative flex items-center justify-center w-11 h-11 rounded-full bg-light-on-surface-variant/35 text-on-sidebar-pill transition-colors duration-120 ease-out hover:bg-light-on-surface-variant/55 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-sidebar-pill cursor-pointer"
          >
            <span class="material-symbols-outlined text-title-md" aria-hidden="true">add</span>
          </button>

          <button
            type="button"
            data-nav-view="general"
            title="General"
            aria-label="General"
            ${ui.activeView === 'general' ? 'aria-current="page"' : ''}
            class="group relative flex items-center justify-center w-11 h-11 rounded-full transition-colors duration-120 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-sidebar-pill cursor-pointer ${
              ui.activeView === 'general'
                ? 'bg-on-sidebar-pill text-sidebar-pill shadow-sm'
                : 'text-sidebar-pill-muted hover:text-on-sidebar-pill hover:bg-light-on-surface-variant/20'
            }"
          >
            <span class="material-symbols-outlined text-title-md ${ui.activeView === 'general' ? 'material-symbols-filled' : ''}" aria-hidden="true">grid_view</span>
          </button>

          <button
            type="button"
            data-nav-view="important"
            title="${important.length > 0 ? `Important (${important.length})` : 'Important'}"
            aria-label="${escapeHtml(importantAriaLabel)}"
            ${ui.activeView === 'important' ? 'aria-current="page"' : ''}
            class="group relative flex items-center justify-center w-11 h-11 rounded-full transition-colors duration-120 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-sidebar-pill cursor-pointer ${
              ui.activeView === 'important'
                ? 'bg-on-sidebar-pill text-sidebar-pill shadow-sm'
                : 'text-sidebar-pill-muted hover:text-on-sidebar-pill hover:bg-light-on-surface-variant/20'
            }"
          >
            <span class="material-symbols-outlined text-title-md ${ui.activeView === 'important' ? 'material-symbols-filled' : ''}" aria-hidden="true">schedule</span>
          </button>

          <button
            type="button"
            data-nav-view="settings"
            title="Settings"
            aria-label="Settings"
            ${ui.activeView === 'settings' ? 'aria-current="page"' : ''}
            class="group relative flex items-center justify-center w-11 h-11 rounded-full transition-colors duration-120 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-sidebar-pill cursor-pointer ${
              ui.activeView === 'settings'
                ? 'bg-on-sidebar-pill text-sidebar-pill shadow-sm'
                : 'text-sidebar-pill-muted hover:text-on-sidebar-pill hover:bg-light-on-surface-variant/20'
            }"
          >
            <span class="material-symbols-outlined text-title-md ${ui.activeView === 'settings' ? 'material-symbols-filled' : ''}" aria-hidden="true">settings</span>
          </button>
        </nav>
      </aside>

      <main class="flex-1 min-w-0 px-4 pb-24 pt-2 sm:px-6 sm:pb-24 sm:pt-4 md:py-8 md:pr-8 lg:pr-12 md:ml-24 lg:ml-28">
        <div class="max-w-5xl mx-auto flex flex-col gap-6 sm:gap-8">
          <header class="flex items-start justify-between gap-4">
            <div class="flex flex-col gap-1.5 min-w-0">
              <h1 class="font-headline text-display-lg-mobile md:text-display-lg text-light-on-surface">
                ${pageTitle}
              </h1>
            </div>
            <div id="desktop-header-actions" class="hidden md:block shrink-0">
              ${renderHeaderActionsHtml(unreadCount, false)}
            </div>
          </header>

          ${
            ui.activeView === 'settings'
              ? renderSettingsViewHtml()
              : `
            <div class="flex flex-col gap-8">
              ${
                ui.activeView === 'important'
                  ? `
                <section
                  aria-label="Important deadline summary"
                  class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-3xl bg-light-surface-container-lowest border border-light-outline-variant px-4 py-4 sm:px-6 shadow-none"
                >
                  <div class="flex items-start sm:items-center gap-3.5 sm:gap-4">
                    <div class="flex items-center justify-center w-10 h-10 rounded-full bg-light-error text-light-on-error shrink-0">
                      <span class="material-symbols-outlined text-title-md" aria-hidden="true">priority_high</span>
                    </div>
                    <div class="flex flex-col gap-0.5 min-w-0">
                      <h2 class="font-title text-title-md text-light-on-surface">
                        Needs attention within ${state.importantThresholdDays} days
                      </h2>
                      <p class="font-body text-body-md text-light-on-surface-variant text-pretty">
                        This list updates automatically based on each reminder deadline.
                      </p>
                    </div>
                  </div>
                  <span class="inline-flex items-center justify-center rounded-full bg-light-error text-light-on-error px-4 py-1.5 font-label text-label-lg tabular-nums self-start sm:self-center shrink-0 whitespace-nowrap">
                    ${important.length} reminders
                  </span>
                </section>
              `
                  : ''
              }

              <section
                aria-label="${ui.activeView === 'important' ? 'Important reminders' : 'All reminders'}"
                class="flex flex-col gap-5"
              >
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div id="filter-chips-group" role="group" aria-label="Category filters" class="flex flex-wrap items-center gap-2.5">
                    ${renderFilterChipsHtml()}
                  </div>

                  <form id="search-form" role="search" class="relative flex items-center w-full sm:w-64 shrink-0">
                    <span class="material-symbols-outlined text-title-md text-light-on-surface-variant absolute left-3.5 pointer-events-none" aria-hidden="true">search</span>
                    <input
                      id="search-input"
                      type="search"
                      value="${escapeHtml(ui.searchQuery)}"
                      aria-label="${ui.activeView === 'important' ? 'Search important reminders' : 'Search reminders'}"
                      placeholder="Search reminders..."
                      class="w-full rounded-full bg-light-surface-container-lowest border border-light-outline-variant pl-10 pr-4 py-2 font-body text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:border-light-primary focus:outline-none focus:ring-0"
                    />
                  </form>
                </div>

                <div id="reminder-list-container"></div>
              </section>
            </div>
          `
          }
        </div>
      </main>

      <div id="modal-root"></div>
      <div id="toast-root"></div>
    </div>
  `;

  // Wire Sidebar navigation & quick add
  rootEl.querySelectorAll('[data-nav-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetView = btn.getAttribute('data-nav-view');
      if (targetView === 'general' || targetView === 'important' || targetView === 'settings') {
        ui.activeView = targetView;
        ui.selectedCategory = 'all';
        ui.searchQuery = '';
        renderApp();
      }
    });
  });

  document.getElementById('sidebar-add-btn')?.addEventListener('click', () => {
    ui.activeModal = { type: 'add' };
    renderModal();
  });

  // Wire Header actions (mobile & desktop)
  const mobileActions = document.getElementById('mobile-header-actions');
  if (mobileActions) wireHeaderActionEvents(mobileActions);
  const desktopActions = document.getElementById('desktop-header-actions');
  if (desktopActions) wireHeaderActionEvents(desktopActions);

  // Wire View-specific events
  if (ui.activeView === 'settings') {
    wireCustomDropdown('important-threshold');
    wireCustomDropdown('theme-preference');
    document.getElementById('logout-btn')?.addEventListener('click', async () => {
      try { await api('logout','POST',{}); } catch (_) {}
      state.isAuthenticated=false;state.currentUser=null;state.reminders=[];state.categories=['Umum'];ui.authView='login';renderApp();
    });
    document.getElementById('save-settings-btn')?.addEventListener('click', async () => {
      const days=Number(document.getElementById('important-threshold')?.value||5);
      try {
        await api('settings','PUT',{important_days:days});
        ui.themePreference = document.getElementById('theme-preference')?.value || 'system';
        try { localStorage.setItem(getThemeStorageKey(), ui.themePreference); } catch (_) {}
        applyThemePreference(ui.themePreference);
        await loadServerState(); refreshNotificationBadges();
        ui.settingsSavedNotice=true;const label=document.getElementById('save-settings-label');if(label)label.textContent='Settings saved';
        if(ui.settingsSavedTimer)window.clearTimeout(ui.settingsSavedTimer);
        ui.settingsSavedTimer=window.setTimeout(()=>{ui.settingsSavedNotice=false;const current=document.getElementById('save-settings-label');if(current)current.textContent='Save settings';},1500);
      } catch(error) { showToast(error.message); }
    });
  } else {
    wireFilterChipEvents();

    const searchForm = document.getElementById('search-form');
    searchForm?.addEventListener('submit', (e) => e.preventDefault());

    const searchInput = document.getElementById('search-input');
    searchInput?.addEventListener('input', () => {
      ui.searchQuery = searchInput.value;
      renderReminderListIntoContainer();
    });

    renderReminderListIntoContainer();
  }

  renderModal();
  renderToast();
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && ui.activeModal) {
    ui.activeModal = ui.activeModal.returnTo || null;
    renderModal();
  }
});

initializeTempo();









