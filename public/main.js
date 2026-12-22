const SUPABASE_URL = 'https://hlasqurthnnhmszojrce.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_w6wowhTeTPXuDiZTgSjCgA_pw_5UuQO';
const SUPABASE_STATE_ENDPOINT = `${SUPABASE_URL}/rest/v1/dashboard_state`;
const SUPABASE_AI_FUNCTION_ENDPOINT = `${SUPABASE_URL}/functions/v1/seguranca-viaria-ia`;
const DEFAULT_LOGO_SRC = 'dgranel-mark.png';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

const BASE_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
let mesesLabels = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul'];
let activeYear = null;
let calendarVersion = null;
let legacyCalendar = null;
let unresolvedCalendar = false;
let editingPeriod = null;

let currentData = [];
let sectors = [];
let customCharts = [];
let kpiCards = [];
let defaultChartConfigs = {};
let editingDefaultChartId = null;
let chart1Inst = null, chart2Inst = null, chart3Inst = null, chart4Inst = null, modalChartInst = null;
let chartConfigPreview = null;
let dynamicChartInstances = {};
let showDataLabels = false;
let selectedDashboardMonths = null;
let currentTheme = 'dark';
let sharedTheme = 'dark'; // Compatibilidade do snapshot: preferência pessoal não altera este campo.
function preferredTheme() {
    return window.DGranelTheme?.preferred() ?? 'light';
}
let customLogoSrc = null;
let lastSupabaseSavedAt = null;
let supabaseReady = false;
let supabaseStateLoaded = false;
let developerModeClickCount = 0;
let developerModeClickTimer = null;
let detailModalIndex = null;
let detailModalIndicatorId = null;
let dashboards = [];
let activeDashboardId = null;
let currentSession = null;
let appInitialized = false;
let initialHomeOpened = false;
let hasUnsavedChanges = false;
let isSavingState = false;
let stateRevision = 0;
let supabaseSaveQueue = Promise.resolve();
const pendingTracker=new PendingState.Tracker();
let sharedViewPreferences={activeDashboardId:null,zoomGraficos:{}};
let sessionEpoch=0;
function projectPersistedState(){
    return PendingState.clone({indicadores:currentData,setores:sectors,graficos:customCharts,graficosPadrao:defaultChartConfigs,kpis:kpiCards,dashboards,
        activeDashboardId:dashboards.some(d=>d.id===sharedViewPreferences.activeDashboardId)?sharedViewPreferences.activeDashboardId:dashboards[0]?.id??null,
        mesesLabels,...(calendarVersion ? {calendarVersion} : {}),...(legacyCalendar ? {calendarioLegado:legacyCalendar} : {}),
        showDataLabels,zoomGraficos:sharedViewPreferences.zoomGraficos,theme:sharedTheme,logo:customLogoSrc});
}
function inspectPendingState(){return pendingTracker.inspect(projectPersistedState());}
function refreshPendingState(){
    const state=inspectPendingState();hasUnsavedChanges=state.loaded&&state.changes.length>0;
    window.PendingChangesUI?.update(state);return state;
}
function confirmPersistedSnapshot(data,version){pendingTracker.accept(data,version);refreshPendingState();window.OnePage?.refresh();}
function personalViewKey(){return `dgranel.view.${currentSession?.user?.id||'local'}`;}
function savePersonalView(){try{localStorage.setItem(personalViewKey(),JSON.stringify({activeDashboardId,zoomGraficos:chartZoomState}));}catch{}}
function restorePersonalView(){
    try{const v=JSON.parse(localStorage.getItem(personalViewKey())||'null');if(!v)return;
        if(dashboards.some(d=>d.id===v.activeDashboardId))activeDashboardId=v.activeDashboardId;
        for(const [id,value]of Object.entries(v.zoomGraficos||{}))if(typeof value==='number'&&Number.isFinite(value))chartZoomState[id]=Math.min(CHART_ZOOM_MAX,Math.max(CHART_ZOOM_MIN,value));
    }catch{}
}
let intelligenceRenderRevision = 0;
let intelligenceVisibleLimit = 24;
let revealObserver = null;
const observedRevealElements = new WeakSet();

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

const renderTableDebounced = debounce(renderTable, 300);

Chart.register(ChartDataLabels);
Chart.defaults.animation = false;
Chart.defaults.plugins.datalabels = {
    display: ctx => showDataLabels && ctx.dataset.data[ctx.dataIndex] != null,
    color: () => document.body.classList.contains('light-theme') ? '#111827' : '#f8fafc',
    anchor: 'end',
    align: 'bottom',
    clamp: true,
    font: { size: 10, weight: 'bold' },
    formatter: (value, context) => {
        const dataset = context?.dataset || {};
        return formatChartValue(value, resolveChartUnit(dataset));
    }
};

const CHART_ZOOM_MIN = 0.25;
const CHART_ZOOM_MAX = 4;
const CHART_ZOOM_STEP = 0.25;
const chartZoomState = {};

function chartPxPerLabel(chart) {
    const datasets = chart.data.datasets || [];
    const hasBars = datasets.some(dataset => (dataset.type || chart.config.type) === 'bar');
    return hasBars ? 50 + datasets.length * 80 : 130;
}

// Sem zoom salvo, o gráfico se ajusta à largura do painel (sem barra de rolagem).
function chartEffectiveZoom(chart) {
    const saved = chartZoomState[chart.canvas.id];
    if (saved) return saved;
    const scroller = chart.canvas.closest('.chart-scroller');
    const labels = (chart.data.labels || []).length || 1;
    const width = scroller?.clientWidth || 0;
    return width ? Math.min(1, width / (labels * chartPxPerLabel(chart))) : 1;
}

function applyChartScrollWidth(chart, doResize = true) {
    const inner = chart.canvas.closest('.chart-scroll-inner');
    if (!inner) return;
    const scroller = inner.parentElement;
    const zoom = chartEffectiveZoom(chart);
    const labels = (chart.data.labels || []).length || 1;
    inner.style.width = scroller.clientWidth ? `${Math.max(scroller.clientWidth, labels * chartPxPerLabel(chart) * zoom)}px` : '';
    if (doResize) chart.resize();
}

function wrapCanvasForScroll(canvas) {
    if (canvas.closest('.chart-scroll-inner')) return;
    const box = document.createElement('div');
    box.className = 'chart-scroll-box';
    box.innerHTML = `
        <div class="chart-zoom-bar">
            <span class="chart-zoom-hint">Ctrl + roda do mouse = zoom</span>
            <button type="button" data-z="out" title="Diminuir zoom" aria-label="Diminuir zoom">−</button>
            <span class="chart-zoom-label">100%</span>
            <button type="button" data-z="in" title="Aumentar zoom" aria-label="Aumentar zoom">+</button>
            <button type="button" data-z="reset" title="Ajustar à tela" aria-label="Ajustar à tela">↺</button>
        </div>
        <div class="chart-scroller"><div class="chart-scroll-inner"></div></div>`;
    canvas.parentElement.insertBefore(box, canvas);
    const inner = box.querySelector('.chart-scroll-inner');
    const scroller = box.querySelector('.chart-scroller');
    const label = box.querySelector('.chart-zoom-label');
    inner.appendChild(canvas);

    const current = () => {
        const chart = Chart.getChart(canvas);
        return chart ? chartEffectiveZoom(chart) : (chartZoomState[canvas.id] || 1);
    };
    const zoomText = () => chartZoomState[canvas.id] ? `${Math.round(chartZoomState[canvas.id] * 100)}%` : 'Ajustado';
    const setZoom = (value, reset = false) => {
        window.DGranelMotion?.finishChart(canvas.id);
        const centerRatio = (scroller.scrollLeft + scroller.clientWidth / 2) / (inner.scrollWidth || 1);
        // "Ajustar à tela" remove o zoom salvo e volta a acompanhar a largura do painel.
        if (reset) delete chartZoomState[canvas.id];
        else chartZoomState[canvas.id] = Math.min(CHART_ZOOM_MAX, Math.max(CHART_ZOOM_MIN, Math.round(value * 100) / 100));
        savePersonalView();
        const chart = Chart.getChart(canvas);
        if (chart) applyChartScrollWidth(chart);
        label.textContent = zoomText();
        scroller.scrollLeft = reset ? 0 : centerRatio * inner.scrollWidth - scroller.clientWidth / 2;
    };

    label.textContent = zoomText();
    box.querySelector('[data-z="in"]').onclick = () => setZoom(current() + CHART_ZOOM_STEP);
    box.querySelector('[data-z="out"]').onclick = () => setZoom(current() - CHART_ZOOM_STEP);
    box.querySelector('[data-z="reset"]').onclick = () => setZoom(1, true);
    scroller.addEventListener('wheel', event => {
        if (!event.ctrlKey) return;
        event.preventDefault();
        setZoom(current() + (event.deltaY < 0 ? CHART_ZOOM_STEP : -CHART_ZOOM_STEP));
    }, { passive: false });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => {
        if (chartZoomState[canvas.id]) return;
        const chart = Chart.getChart(canvas);
        if (!chart || Math.abs((parseFloat(inner.style.width) || 0) - scroller.clientWidth) < 2) return;
        applyChartScrollWidth(chart);
    }).observe(scroller);
}

Chart.register({
    id: 'scrollZoomWrapper',
    beforeInit(chart) {
        const type = chart.config.type;
        const id = chart.canvas.id || '';
        if (chart.options.indexAxis === 'y' || ['radar', 'doughnut', 'pie', 'polarArea'].includes(type)) return;
        if (!/^(chart[1-4]|canvas_.+)$/.test(id)) return;
        wrapCanvasForScroll(chart.canvas);
    },
    afterInit(chart) {
        if (!chart.canvas.closest('.chart-scroll-inner')) return;
        applyChartScrollWidth(chart, false);
        const label = chart.canvas.closest('.chart-scroll-box')?.querySelector('.chart-zoom-label');
        if (label) label.textContent = chartZoomState[chart.canvas.id] ? `${Math.round(chartZoomState[chart.canvas.id] * 100)}%` : 'Ajustado';
    }
});

// CARREGAMENTO INICIAL
document.addEventListener('DOMContentLoaded', async () => {
    setupRevealObserver();
    // V3: topbar estável; ações críticas não desaparecem na rolagem.
    applyTheme(preferredTheme());
    updateLastSaveStatus();
    setInterval(updateLastSaveStatus, 60 * 1000);
    updateDeveloperModeLockIcon();
    setupAuthForm();
    document.getElementById('saveStateButton').addEventListener('click', saveCurrentState);
    document.getElementById('dashboardYear')?.addEventListener('change', event => selectDashboardYear(Number(event.target.value)));
    document.getElementById('resolveCalendar')?.addEventListener('click', () => {
        const dialog = document.getElementById('calendarDialog');
        document.getElementById('legacyCalendarYear').value = '';
        document.getElementById('legacyCalendarError').textContent = '';
        dialog.showModal();
    });
    document.getElementById('legacyCalendarForm')?.addEventListener('submit', event => {
        event.preventDefault();
        try {
            confirmLegacyCalendar(document.getElementById('legacyCalendarYear').value);
            document.getElementById('calendarDialog').close();
        } catch (error) { document.getElementById('legacyCalendarError').textContent = error.message; }
    });
    document.getElementById('dashboardMonthOptions')?.addEventListener('change', event => {
        if (event.target.type !== 'checkbox') return;
        window.DGranelMotion?.finishVisibleCharts();
        const availableMonths = getDashboardMonthLabels();
        const checkedMonths = [...document.querySelectorAll('#dashboardMonthOptions input:checked')]
            .map(input => input.value);
        selectedDashboardMonths = checkedMonths.length === availableMonths.length ? null : checkedMonths;
        updateDashboardMonthSummary(availableMonths);
        renderSelectedPeriod();
    });
    document.getElementById('selectAllDashboardMonths')?.addEventListener('click', () => {
        window.DGranelMotion?.finishVisibleCharts();
        selectedDashboardMonths = null;
        renderDashboardMonthFilter();
        renderSelectedPeriod();
    });
    document.getElementById('clearDashboardMonths')?.addEventListener('click', () => {
        window.DGranelMotion?.finishVisibleCharts();
        selectedDashboardMonths = [];
        renderDashboardMonthFilter();
        renderSelectedPeriod();
    });
    ['intelligenceSectorFilter', 'intelligenceIndicatorFilter', 'intelligencePeriodFilter', 'intelligenceSeverityFilter', 'intelligenceCategoryFilter']
        .forEach(id => document.getElementById(id)?.addEventListener('change', () => {
            intelligenceVisibleLimit = 24;
            if (id === 'intelligenceSectorFilter') {
                const indicatorFilter = document.getElementById('intelligenceIndicatorFilter');
                if (indicatorFilter) indicatorFilter.value = 'TODOS';
            }
            renderIntelligenceDashboard();
        }));
    document.getElementById('intelligenceLoadMore')?.addEventListener('click', () => {
        intelligenceVisibleLimit += 24;
        renderIntelligenceDashboard();
    });
    ['governanceSearch', 'governanceSectorFilter', 'governanceDirectionFilter'].forEach(id => {
        const element = document.getElementById(id);
        element?.addEventListener(id === 'governanceSearch' ? 'input' : 'change', renderGovernanceDashboard);
    });

    const { data } = await supabaseClient.auth.getSession();
    await handleAuthSession(data.session);

    supabaseClient.auth.onAuthStateChange((_event, session) => {
        handleAuthSession(session);
    });
});

function initSmartNavbar() {
    const header = document.querySelector('header');
    if (!header) return;

    const lastScrollBySource = new Map([[window, window.scrollY]]);
    const scrollAnchorBySource = new Map([[window, window.scrollY]]);
    const scrollDirectionBySource = new Map();
    const pendingScrollBySource = new Map();
    let scrollUpdatePending = false;
    const scrollThresholdDown = 10;
    const scrollThresholdUp = 600;

    const processScroll = (source, currentScrollY) => {
        const activeElement = document.activeElement;
        const activeInput = activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(activeElement.tagName);
        if (header.matches(':hover') || (activeInput && header.contains(activeElement))) {
            header.classList.remove('nav-hidden');
            lastScrollBySource.set(source, currentScrollY);
            scrollAnchorBySource.set(source, currentScrollY);
            scrollDirectionBySource.delete(source);
            return;
        }

        const lastScrollY = lastScrollBySource.get(source) ?? 0;
        if (currentScrollY <= 30) {
            header.classList.remove('nav-hidden');
            scrollAnchorBySource.set(source, currentScrollY);
            scrollDirectionBySource.delete(source);
        } else if (currentScrollY !== lastScrollY) {
            const direction = currentScrollY > lastScrollY ? 'down' : 'up';
            if (scrollDirectionBySource.get(source) !== direction) {
                scrollDirectionBySource.set(source, direction);
                scrollAnchorBySource.set(source, lastScrollY);
            }

            const scrollAnchor = scrollAnchorBySource.get(source) ?? lastScrollY;
            if (direction === 'down' && currentScrollY >= scrollAnchor + scrollThresholdDown) {
                header.classList.add('nav-hidden');
            } else if (direction === 'up' && currentScrollY <= scrollAnchor - scrollThresholdUp) {
                header.classList.remove('nav-hidden');
            }
        }
        lastScrollBySource.set(source, currentScrollY);
    };

    const queueScrollUpdate = (source, currentScrollY) => {
        pendingScrollBySource.set(source, currentScrollY);
        if (scrollUpdatePending) return;
        scrollUpdatePending = true;
        window.requestAnimationFrame(() => {
            pendingScrollBySource.forEach((position, source) => processScroll(source, position));
            pendingScrollBySource.clear();
            scrollUpdatePending = false;
        });
    };

    window.addEventListener('scroll', () => {
        queueScrollUpdate(window, window.scrollY);
    }, { passive: true });
    document.addEventListener('scroll', event => {
        if (event.target === document) return;
        const container = event.target;
        if (typeof container?.scrollTop === 'number') {
            queueScrollUpdate(container, container.scrollTop);
        }
    }, { passive: true, capture: true });

    window.addEventListener('mousemove', event => {
        if (event.clientY <= 20 && header.classList.contains('nav-hidden')) {
            header.classList.remove('nav-hidden');
        }
    }, { passive: true });

    header.addEventListener('focusin', () => header.classList.remove('nav-hidden'));
    header.addEventListener('focusout', () => {
        if (!header.matches(':focus-within')) return;
        header.classList.remove('nav-hidden');
    });

    window.resetSmartNavbar = () => {
        header.classList.remove('nav-hidden');
        lastScrollBySource.forEach((_position, source) => {
            const currentPosition = source === window ? window.scrollY : source.scrollTop || 0;
            lastScrollBySource.set(source, currentPosition);
            scrollAnchorBySource.set(source, currentPosition);
            scrollDirectionBySource.delete(source);
        });
    };
}

function resetNavbarOnTabChange() {
    window.resetSmartNavbar?.();
    document.querySelector('header')?.classList.remove('nav-hidden');
}

function setupRevealObserver() {
    if (revealObserver || !('IntersectionObserver' in window)) return;

    revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const element = entry.target;
            element.classList.remove('reveal-pending');
            element.classList.add('reveal-visible');
            revealObserver.unobserve(element);
            element.addEventListener('transitionend', event => {
                if (event.propertyName === 'opacity') element.style.transitionDelay = '';
            }, { once: true });
            element.querySelectorAll('[data-count-to]').forEach(animateKpiCount);
        });
    }, { threshold: 0.12, rootMargin: '0px 0px -36px 0px' });
}

function initPXStyleAnimations(root = document) {
    setupRevealObserver();
    const elements = [
        ...(root.matches?.('.glass-card, .kpi-card') ? [root] : []),
        ...root.querySelectorAll('.glass-card, .kpi-card')
    ];
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    elements.forEach((element, index) => {
        if (observedRevealElements.has(element)) return;
        observedRevealElements.add(element);

        if (reduceMotion || !revealObserver) {
            element.classList.add('reveal-visible');
            element.querySelectorAll('[data-count-to]').forEach(animateKpiCount);
            return;
        }

        element.classList.add('reveal-pending');
        element.style.transitionDelay = `${Math.min(index * 55, 330)}ms`;
        revealObserver.observe(element);
    });
}

function animateKpiCount(element) {
    const target = Number(element.dataset.countTo);
    if (!Number.isFinite(target)) return;
    if (document.body.classList.contains('workspace-v3') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        element.textContent = `${target.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}${element.dataset.countUnit || ''}`;
        return;
    }

    const startedAt = performance.now();
    const duration = 850;
    const step = timestamp => {
        const progress = Math.min((timestamp - startedAt) / duration, 1);
        const easedProgress = 1 - Math.pow(1 - progress, 3);
        const value = target * easedProgress;
        element.textContent = `${value.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}${element.dataset.countUnit || ''}`;
        if (progress < 1) window.requestAnimationFrame(step);
    };
    window.requestAnimationFrame(step);
}

function setupAuthForm() {
    document.getElementById('authForm')?.addEventListener('submit', event => {
        event.preventDefault();
        signInUser();
    });
    document.getElementById('signupButton')?.addEventListener('click', signUpUser);
}

function showAuthMessage(text, isError = true) {
    const message = document.getElementById('authMessage');
    if (!message) return;
    message.textContent = text;
    message.className = `min-h-5 text-xs ${isError ? 'text-rose-400' : 'text-emerald-400'}`;
}

function updateLastSaveStatus(timestamp = lastSupabaseSavedAt) {
    const tag = document.getElementById('lastSavedTag');
    if (!tag) return;

    const savedAt = new Date(timestamp);
    if (!Number.isFinite(timestamp) || Number.isNaN(savedAt.getTime())) {
        tag.textContent = 'Ainda não sincronizado';
        return;
    }

    const elapsedMinutes = Math.floor(Math.max(0, Date.now() - savedAt.getTime()) / 60000);
    const elapsedLabel = elapsedMinutes === 0
        ? 'Agora'
        : elapsedMinutes < 60
            ? `há ${elapsedMinutes} min`
            : elapsedMinutes < 1440
                ? `há ${Math.floor(elapsedMinutes / 60)} h`
                : `há ${Math.floor(elapsedMinutes / 1440)} d`;
    const time = savedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    tag.textContent = `${elapsedLabel} · ${time}`;
}

function getAuthCredentials() {
    const email = document.getElementById('authEmail').value.trim().toLowerCase();
    const password = document.getElementById('authPassword').value;

    if (!email.endsWith('@dgranel.com.br')) throw new Error('DOMAIN_NOT_ALLOWED');
    if (password.length < 8) throw new Error('PASSWORD_TOO_SHORT');
    return { email, password };
}

async function signInUser() {
    try {
        const { email, password } = getAuthCredentials();
        const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
        if (error) throw error;
        showAuthMessage('Login realizado com sucesso.', false);
    } catch (error) {
        showAuthMessage(error.message === 'DOMAIN_NOT_ALLOWED'
            ? 'Use um e-mail corporativo @dgranel.com.br.'
            : error.message === 'PASSWORD_TOO_SHORT'
                ? 'A senha deve possuir pelo menos 8 caracteres.'
                : 'Não foi possível realizar o login.');
    }
}

async function signUpUser() {
    try {
        const { email, password } = getAuthCredentials();
        const { error } = await supabaseClient.auth.signUp({
            email,
            password,
            options: { emailRedirectTo: window.location.origin }
        });
        if (error) throw error;
        showAuthMessage('Cadastro realizado. Verifique seu e-mail para confirmar a conta.', false);
    } catch (error) {
        showAuthMessage(error.message === 'DOMAIN_NOT_ALLOWED' || error.message?.includes('dgranel.com.br')
            ? 'Apenas e-mails @dgranel.com.br podem criar contas.'
            : 'Não foi possível criar a conta.');
    }
}

async function signOutUser() {
    const { error } = await supabaseClient.auth.signOut();
    if (error) console.error('Erro ao encerrar sessão:', error);
}

async function handleAuthSession(session) {
    if(currentSession?.user?.id!==session?.user?.id||!session){sessionEpoch++;pendingTracker.clear();appInitialized=false;window.PendingChangesUI?.clear();}
    if(currentSession?.user?.id!==session?.user?.id){
        activeYear = calendarVersion = legacyCalendar = editingPeriod = null;
        unresolvedCalendar = false;
        selectedDashboardMonths = null;
        window.resetAIConversation?.();
        window.closeWorkspaceSearch?.();
        window.OnePage?.reset();
    }
    currentSession = session;
    document.body.classList.toggle('authenticated', Boolean(session));

    if (!session) {
        activeYear = calendarVersion = legacyCalendar = editingPeriod = null;
        unresolvedCalendar = false;
        selectedDashboardMonths = null;
        document.getElementById('importPreviewDialog')?.close();
        window.DGranelPresentation?.setReading(false);
        window.resetManagementReport?.();
        appInitialized = false;
        supabaseStateLoaded = false;
        supabaseReady = false;
        currentData = [];
        Object.keys(chartZoomState).forEach(key => delete chartZoomState[key]);
        hasUnsavedChanges=false;updateSaveButton();
        return;
    }

    if (appInitialized) return;
    appInitialized = true;
    currentData = [];
    hasUnsavedChanges = false;
    sectors = [];
    customCharts = [];
    kpiCards = [];
    defaultChartConfigs = {};
    dashboards = [{ id: 'dashboard_main', name: 'Geral', widgets: getDefaultDashboardWidgets() }];
    activeDashboardId = dashboards[0].id;
    showDataLabels = false;
    currentTheme = preferredTheme();
    customLogoSrc = null;
    applyTheme(currentTheme);
    setupDragAndDrop();
    const readingEpoch = sessionEpoch;
    window.DGranelPresentation?.setReading(true);
    try {
        await carregarDadosCompartilhados();
    } finally {
        if (readingEpoch === sessionEpoch) window.DGranelPresentation?.setReading(false);
    }
    updateSaveButton();
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function fireThemedAlert(options) {
    return Swal.fire({
        ...options,
        background: 'var(--ds-surface)',
        color: 'var(--ds-text)',
        confirmButtonColor: options.icon === 'error' ? 'var(--ds-error)' : 'var(--ds-primary)'
    });
}

function showAlert(title, text, icon = 'info') {
    if (window.DGranelPresentation && (icon === 'success' || /^(Cabeçalho não encontrado|Nenhum dado válido|Erro na validação)$/.test(title))) {
        window.DGranelPresentation.toast(title, text, icon);
        return;
    }
    return fireThemedAlert({
        title,
        text,
        icon
    });
}

function downloadChart(chartCanvasId, fileName) {
    const canvas = document.getElementById(chartCanvasId);
    if (!canvas) return;
    window.DGranelMotion?.finishChart(chartCanvasId);

    const safeFileName = String(fileName || 'grafico').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_') + (activeYear ? '-' + activeYear : '');
    const card = canvas.closest('.glass-card') || canvas.closest('article') || canvas.parentElement;
    if (canvas.hidden) {
        const table=card.querySelector('.dashboard-chart-table table');
        if (!table) return;
        const cell=value=>'"'+(/^\s*[=+\-@]|^[\t\r\n]/.test(value) && !/^-\d+(?:[.,]\d+)*$/.test(value) ? "'"+value:value).replaceAll('"','""')+'"';
        const csv=Array.from(table.rows,row=>Array.from(row.cells,c=>cell(c.textContent)).join(';')).join('\r\n');
        reportDownloadBlob(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}),safeFileName+'.csv');
        return;
    }
    const titleText = card?.querySelector('h3, h4')?.textContent.trim() || '';
    const descText = card?.querySelector('p')?.textContent.trim() || '';
    const hasHeader = Boolean(titleText);
    const scale = canvas.width / (canvas.clientWidth || canvas.width || 1);
    const padding = Math.round(20 * scale);
    const titleFontSize = Math.max(1, Math.round(16 * scale));
    const descFontSize = Math.max(1, Math.round(12 * scale));
    const titleLineHeight = Math.round(20 * scale);
    const descLineHeight = Math.round(16 * scale);
    const titleX = padding + Math.round(14 * scale);
    const maxTextWidth = Math.max(1, canvas.width - titleX - padding);

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = canvas.width;
    const context = tempCanvas.getContext('2d');
    if (!context) return;

    const wrapText = (text, font) => {
        if (!text) return [];
        context.font = font;
        const lines = [];
        let line = '';
        text.split(/\s+/).forEach(word => {
            const candidate = line ? `${line} ${word}` : word;
            if (line && context.measureText(candidate).width > maxTextWidth) {
                lines.push(line);
                line = word;
            } else {
                line = candidate;
            }
        });
        if (line) lines.push(line);
        return lines;
    };

    const titleFont = `bold ${titleFontSize}px Inter, sans-serif`;
    const descFont = `${descFontSize}px Inter, sans-serif`;
    const titleLines = hasHeader ? wrapText(titleText, titleFont) : [];
    const descLines = descText ? wrapText(descText, descFont) : [];
    const headerPaddingTop = Math.round(14 * scale);
    const headerPaddingBottom = Math.round(14 * scale);
    const descGap = descLines.length ? Math.round(4 * scale) : 0;
    const headerHeight = hasHeader
        ? headerPaddingTop + titleLines.length * titleLineHeight + descGap + descLines.length * descLineHeight + headerPaddingBottom
        : 0;
    tempCanvas.height = canvas.height + headerHeight;

    const isLight = document.body.classList.contains('light-theme');
    context.fillStyle = isLight ? '#ffffff' : '#070D1E';
    context.fillRect(0, 0, tempCanvas.width, tempCanvas.height);

    if (hasHeader) {
        const dotRadius = Math.max(1, Math.round(5 * scale));
        const firstTitleBaseline = headerPaddingTop + titleFontSize;
        context.beginPath();
        context.arc(padding, firstTitleBaseline - Math.round(5 * scale), dotRadius, 0, 2 * Math.PI);
        context.fillStyle = '#f59e0b';
        context.fill();

        context.font = titleFont;
        context.fillStyle = isLight ? '#172033' : '#ffffff';
        context.textBaseline = 'alphabetic';
        titleLines.forEach((line, index) => {
            context.fillText(line, titleX, firstTitleBaseline + index * titleLineHeight, maxTextWidth);
        });

        if (descLines.length) {
            context.font = descFont;
            context.fillStyle = isLight ? '#64748b' : '#94a3b8';
            const descStartY = firstTitleBaseline + titleLines.length * titleLineHeight + descGap;
            descLines.forEach((line, index) => {
                context.fillText(line, padding, descStartY + index * descLineHeight, maxTextWidth);
            });
        }
    }

    context.drawImage(canvas, 0, headerHeight);

    const link = document.createElement('a');
    link.download = `${safeFileName}.png`;
    link.href = tempCanvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();

    fireThemedAlert({
        title: 'Download Concluído!',
        text: 'O gráfico foi salvo com cabeçalho, título e tema atual.',
        icon: 'success',
        timer: 2000,
        showConfirmButton: false
    });
}

document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled || document.body.classList.contains('workspace-v3')) return;

    button.classList.remove('icon-click-feedback');
    void button.offsetWidth;
    button.classList.add('icon-click-feedback');
    button.addEventListener('animationend', () => {
        button.classList.remove('icon-click-feedback');
    }, { once: true });
});

function applyTheme(theme) {
    const previous=currentTheme;
    const isLight = theme === 'light';
    currentTheme = isLight ? 'light' : 'dark';
    document.body.classList.toggle('light-theme', isLight);
    document.documentElement.dataset.theme=currentTheme;
    document.documentElement.style.colorScheme=currentTheme;
    const button = document.getElementById('themeToggleBtn');
    if (!button) return;

    button.title = isLight ? 'Tema claro — ativar escuro' : 'Tema escuro — ativar claro';
    button.setAttribute('aria-label', button.title);
    button.dataset.theme=currentTheme;
    const icon = document.getElementById('themeToggleIcon');
    if (icon) {
        icon.className = 'theme-current-icon';
        icon.innerHTML = `<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="${isLight?'M12 3V1m0 22v-2M3 12H1m22 0h-2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0':'M20.5 14A9 9 0 0 1 10 3.5 9 9 0 1 0 20.5 14Z'}"/></svg>`;
    }
    if(previous!==currentTheme){
        window.DGranelMotion?.themeChanged(icon);
        window.DGranelHome?.themeChanged();
    }
}

function getDefaultDashboardWidgets() {
    return [];
}

function loadStoredDashboards() {
    dashboards = [{ id: 'dashboard_main', name: 'Geral', widgets: getDefaultDashboardWidgets() }];

    dashboards = dashboards.map((dashboard, index) => ({
        id: dashboard.id || `dashboard_${index + 1}`,
        name: dashboard.name || `Dashboard ${index + 1}`,
        widgets: Array.isArray(dashboard.widgets) ? dashboard.widgets : []
    }));
    activeDashboardId = dashboards[0].id;
    if (!dashboards.some(dashboard => dashboard.id === activeDashboardId)) activeDashboardId = dashboards[0].id;

    const defaultDashboard = dashboards[0];
    customCharts.forEach(chart => {
        if (!defaultDashboard.widgets.some(widget => widget.type === 'custom-chart' && widget.ref === chart.id)) {
            defaultDashboard.widgets.push({ id: `widget_${chart.id}`, type: 'custom-chart', ref: chart.id });
        }
    });
}

function saveDashboards() {
    markStateDirty();
}

function getActiveDashboard() {
    return dashboards.find(dashboard => dashboard.id === activeDashboardId) || dashboards[0];
}

function dashboardHasWidget(type, ref) {
    return Boolean(getActiveDashboard()?.widgets?.some(widget => widget.type === type && widget.ref === ref));
}

function renderDashboardTabs() {
    const container = document.getElementById('dashboardTabs');
    const activeDashboard = getActiveDashboard();
    if (!container || !activeDashboard) return;

    activeDashboardId = activeDashboard.id;
    container.replaceChildren();
    dashboards.forEach(dashboard => {
        const button = document.createElement('button');
        button.className = `dashboard-tab ${dashboard.id === activeDashboardId ? 'active' : ''} shrink-0 flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-xl border border-slate-700 text-slate-300 transition`;
        button.addEventListener('click', () => selectDashboard(dashboard.id));

        const icon = document.createElement('i');
        icon.className = 'fa-solid fa-table-columns';
        const name = document.createElement('span');
        name.textContent = dashboard.name;
        button.append(icon, name);

        const rename = document.createElement('i');
        rename.className = 'fa-solid fa-pen text-[10px] opacity-70 hover:opacity-100';
        rename.title = 'Renomear dashboard';
        rename.addEventListener('click', event => {
            event.stopPropagation();
            renameDashboard(dashboard.id);
        });
        button.appendChild(rename);

        if (dashboards.length > 1) {
            const remove = document.createElement('i');
            remove.className = 'fa-solid fa-xmark text-[10px] opacity-70 hover:text-rose-400';
            remove.title = 'Excluir dashboard';
            remove.addEventListener('click', event => {
                event.stopPropagation();
                deleteDashboard(dashboard.id);
            });
            button.appendChild(remove);
        }

        container.appendChild(button);
    });
}

function selectDashboard(id) {
    if (!dashboards.some(dashboard => dashboard.id === id)) return;
    const previousIndex = dashboards.findIndex(dashboard => dashboard.id === activeDashboardId);
    const nextIndex = dashboards.findIndex(dashboard => dashboard.id === id);
    const direction = nextIndex >= previousIndex ? 'next' : 'previous';
    activeDashboardId = id;
    savePersonalView();
    renderDashboardTabs();
    renderKPIs();
    renderCharts();
    renderDynamicCharts();
    animateDashboardTransition(direction);
}

function animateDashboardTransition(direction) {
    const dashboardView = document.getElementById('view-dashboard');
    if (!dashboardView) return;
    dashboardView.classList.remove('dashboard-slide-next', 'dashboard-slide-previous');
    void dashboardView.offsetWidth;
    dashboardView.classList.add(direction === 'previous' ? 'dashboard-slide-previous' : 'dashboard-slide-next');
}

function createDashboard() {
    const name = prompt('Nome do novo dashboard:', `Dashboard ${dashboards.length + 1}`)?.trim();
    if (!name) return;

    const dashboard = { id: `dashboard_${Date.now()}`, name, widgets: [] };
    dashboards.push(dashboard);
    activeDashboardId = dashboard.id;
    saveDashboards();
    renderDashboardTabs();
    renderKPIs();
    renderCharts();
    renderDynamicCharts();
    animateDashboardTransition('next');
}

function renameDashboard(id) {
    const dashboard = dashboards.find(item => item.id === id);
    if (!dashboard) return;
    const name = prompt('Novo nome do dashboard:', dashboard.name)?.trim();
    if (!name) return;

    dashboard.name = name;
    saveDashboards();
    renderDashboardTabs();
}

function deleteDashboard(id) {
    if (dashboards.length === 1) return;

    fireThemedAlert({
        title: 'Excluir Dashboard?',
        text: 'Este dashboard e seus widgets serão removidos. Esta ação não pode ser desfeita.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#f43f5e',
        cancelButtonColor: '#1e293b',
        confirmButtonText: '<i class="fa-solid fa-trash"></i> Sim, excluir',
        cancelButtonText: 'Cancelar',
        background: '#111C38',
        color: '#f8fafc'
    }).then(result => {
        if (!result.isConfirmed) return;

        dashboards = dashboards.filter(dashboard => dashboard.id !== id);
        if (activeDashboardId === id) activeDashboardId = dashboards[0].id;
        saveDashboards();
        renderDashboardTabs();
        renderKPIs();
        renderCharts();
        renderDynamicCharts();

        fireThemedAlert({
            title: 'Dashboard excluído!',
            text: 'O dashboard e seus widgets foram removidos.',
            icon: 'success',
            background: '#111C38',
            color: '#f8fafc',
            confirmButtonColor: '#EAB308'
        });
    });
}

function addWidgetToDashboard() {
    const dashboard = getActiveDashboard();
    if (!dashboard) return;

    const choice = prompt('Digite o widget: KPI, gráfico ou gráfico padrão (1-4).')?.trim().toLowerCase();
    if (!choice) return;

    if (choice === 'kpi' || choice === 'balão') {
        openKpiModal();
        return;
    }
    if (choice.includes('gráfico') || choice.includes('grafico')) {
        openChartModal();
        return;
    }
    if (!['1', '2', '3', '4'].includes(choice)) {
        showAlert('Opção inválida', 'Escolha KPI, gráfico ou um número de gráfico padrão entre 1 e 4.', 'warning');
        return;
    }

    const widget = { id: `widget_chart${choice}_${Date.now()}`, type: 'default-chart', ref: `chart${choice}` };
    if (!dashboard.widgets.some(item => item.type === widget.type && item.ref === widget.ref)) dashboard.widgets.push(widget);
    saveDashboards();
    renderDashboardTabs();
    renderCharts();
}

function toggleTheme() {
    const nextTheme = document.body.classList.contains('light-theme') ? 'dark' : 'light';
    applyTheme(nextTheme);
    try { localStorage.setItem('dgranel.theme',nextTheme); } catch {}
    Object.values(Chart.instances||{}).forEach(chart=>chart.update());
}

function handleDeveloperModeClick() {
    developerModeClickCount += 1;
    clearTimeout(developerModeClickTimer);
    developerModeClickTimer = setTimeout(() => {
        developerModeClickCount = 0;
    }, 2500);

    if (developerModeClickCount === 5) {
        developerModeClickCount = 0;
        toggleDeveloperMode();
    }
}

function toggleDeveloperMode() {
    const isEnabled = document.body.classList.toggle('developer-mode');
    const status = isEnabled ? 'Ativado' : 'Desativado';
    updateDeveloperModeLockIcon(isEnabled);
    console.log(`Modo Desenvolvedor ${status}`);
    switchTab(isEnabled ? 'audit' : 'dashboard');
    showAlert(`Modo Desenvolvedor ${status}`, '', 'info');
}

function updateDeveloperModeLockIcon(isEnabled = document.body.classList.contains('developer-mode')) {
    const icon = document.getElementById('developerModeLockIcon');
    const tab = document.getElementById('tab-audit');
    if (!icon || !tab) return;

    icon.classList.toggle('fa-lock', !isEnabled);
    icon.classList.toggle('fa-lock-open', isEnabled);
    icon.classList.toggle('text-rose-400', !isEnabled);
    icon.classList.toggle('text-emerald-400', isEnabled);
    tab.title = isEnabled ? 'Modo Administrador ativo' : 'Acesso restrito ao Modo Administrador';
    tab.setAttribute('aria-label', tab.title);
}

// ================= LÓGICA DE GERENCIAMENTO DE LOGO =================
function handleLogoError(img) {
    img.onerror = null;
    img.parentElement.innerHTML = `
        <div class="w-full h-full flex items-center justify-center font-black text-slate-950 text-xl tracking-tighter bg-amber-400 rounded-[10px]">D'</div>
        <div class="absolute inset-0 bg-slate-950/80 text-amber-400 text-[9px] font-bold uppercase tracking-tighter flex items-center justify-center text-center opacity-0 group-hover:opacity-100 transition-opacity p-1 select-none">Alterar<br>Logo</div>
    `;
}

function handleLogoUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
        showAlert('Arquivo inválido', 'Por favor, selecione um arquivo de imagem válido (PNG, JPG, SVG, WebP, etc).', 'warning');
        return;
    }

    const reader = new FileReader();
    reader.onload = function(e) {
        const base64Image = e.target.result;
        setDashboardLogo(base64Image);
        markStateDirty();
    };
    reader.readAsDataURL(file);
}

function setDashboardLogo(src) {
    customLogoSrc = src;
    const logoImg = document.getElementById('dashboardLogo');
    if (logoImg) {
        logoImg.src = src;
    } else {
        const container = document.querySelector('.relative.group.cursor-pointer');
        if (container) {
            container.innerHTML = `
                <img id="dashboardLogo" src="${escapeHtml(src)}" alt="D'Granel Logo" class="h-full w-full object-cover rounded-[10px]" onerror="handleLogoError(this)">
                <div class="absolute inset-0 bg-slate-950/80 text-amber-400 text-[9px] font-bold uppercase tracking-tighter flex items-center justify-center text-center opacity-0 group-hover:opacity-100 transition-opacity p-1 select-none">Alterar<br>Logo</div>
            `;
        }
    }
    const homeLogo = document.getElementById('homeDashboardLogo');
    if (homeLogo) homeLogo.src = src;
    document.getElementById('removeLogoBtn')?.classList.remove('hidden');
}

function resetLogo() {
    customLogoSrc = null;
    
    const logoInput = document.getElementById('logoInput');
    if (logoInput) logoInput.value = '';

    const logoImg = document.getElementById('dashboardLogo');
    if (logoImg) {
        logoImg.src = DEFAULT_LOGO_SRC;
    } else {
        setDashboardLogo(DEFAULT_LOGO_SRC);
    }
    const homeLogo = document.getElementById('homeDashboardLogo');
    if (homeLogo) homeLogo.src = DEFAULT_LOGO_SRC;

    document.getElementById('removeLogoBtn')?.classList.add('hidden');
    markStateDirty();
}

function loadSavedLogo() {
    if (customLogoSrc) setDashboardLogo(customLogoSrc);
}

// Calendário do snapshot. Meses antigos sem ano só ganham uma competência após confirmação.
function loadCalendar(data, indicators) {
    const labels = Array.isArray(data.mesesLabels) ? data.mesesLabels : BASE_MONTHS.slice(0, Math.max(7, ...indicators.map(i => i.valores?.length ?? 0)));
    const resolved = Competencies.normalize(labels, Competencies.identify(indicators));
    mesesLabels = resolved.months;
    currentData = resolved.items;
    unresolvedCalendar = resolved.unresolved;
    calendarVersion = resolved.unresolved ? null : 2;
    legacyCalendar = data.calendarioLegado ?? (!resolved.unresolved && !PendingState.equal(labels, resolved.months) ? resolved.mapping : null);
    if (activeYear === null) {
        const now = Competencies.localYear();
        const years = mesesLabels.map(label => Competencies.parse(label)?.year).filter(year => year && year <= now);
        activeYear = unresolvedCalendar ? 2026 : (years.length ? Math.max(...years) : now);
    }
}

function confirmLegacyCalendar(input) {
    if (!supabaseReady || !supabaseStateLoaded || !unresolvedCalendar) return;
    const year = Competencies.yearNumber(input);
    if (!year) throw Error('Informe o ano de origem com quatro dígitos.');
    const undated = mesesLabels.map(label => Competencies.parse(label)).filter(label => label?.year === null);
    if (new Set(undated.map(label => label.month)).size !== undated.length) throw Error('Há meses sem ano repetidos. Confira cada posição na origem e use o mapeamento da migração.');
    const resolved = Competencies.normalize(mesesLabels, currentData, year);
    legacyCalendar = resolved.mapping;
    mesesLabels = resolved.months;
    currentData = resolved.items;
    calendarVersion = 2;
    unresolvedCalendar = false;
    activeYear = year;
    selectedDashboardMonths = null;
    markStateDirty();
    initSystem();
    window.refreshReportFilters?.();
}

function renderPeriodSelector() {
    const select = document.getElementById('dashboardYear');
    if (!select || activeYear === null) return;
    const now = Competencies.localYear();
    const storedYears = mesesLabels.map(label => Competencies.parse(label)?.year).filter(Boolean);
    const years = [...new Set([...storedYears, activeYear, now, now + 1, Math.max(now, ...storedYears) + 1])];
    select.replaceChildren(...years.filter(year => year <= 9999).sort((a, b) => a - b).map(year => new Option(
        unresolvedCalendar && year === 2026 ? '2026 (a confirmar)' : String(year), year,
        false, year === activeYear
    )));
    const notice = document.getElementById('calendarNotice');
    if (notice) notice.hidden = !unresolvedCalendar;
}

function selectDashboardYear(year) {
    if (!Competencies.yearNumber(year) || year === activeYear) return;
    activeYear = year;
    selectedDashboardMonths = null;
    renderPeriodSelector();
    renderDashboardMonthFilter();
    window.refreshReportFilters?.();
    window.OnePage?.refresh();
    renderSelectedPeriod();
}

function renderSelectedPeriod() {
    renderKPIs();
    renderTableHeader();
    renderTable();
    updateJSONEditor();
    if (!document.getElementById('view-dashboard')?.classList.contains('hidden')) {
        renderCharts();
        renderDynamicCharts();
    }
    renderIntelligenceDashboard();
    refreshPeriodAlerts();
    window.resetAIConversation?.();
    window.refreshOperationalUI?.();
    if (detailModalIndex !== null) refreshDetailModal(detailModalIndex);
}

function indicatorWritesReady() {
    if (supabaseStateLoaded && supabaseReady && !unresolvedCalendar) return true;
    showAlert('Edição indisponível', unresolvedCalendar
        ? 'Confirme o ano do calendário legado com a fonte antes de alterar os valores.'
        : 'Carregue a base compartilhada antes de alterar os indicadores.', 'warning');
    return false;
}

function syncSectorsFromData() {
    const dataSectors = currentData.map(item => item.setor).filter(Boolean);
    sectors = [...new Set(dataSectors)].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function populateSectorSelect(selectedSector = '', syncWithData = true) {
    const options=syncWithData?[...new Set([...sectors,...currentData.map(i=>i.setor).filter(Boolean)])]:sectors;
    const select = document.getElementById('editSetor');
    if (!select) return;

    select.innerHTML = '<option value="">Selecione um setor</option>';
    options.forEach(sector => {
        const option = document.createElement('option');
        option.value = sector;
        option.textContent = sector;
        option.selected = sector === selectedSector;
        select.appendChild(option);
    });
}

function createSector() {
    const name = prompt('Digite o nome do novo setor:');
    const sectorName = name?.trim();
    if (!sectorName) return;

    const existingSector = sectors.find(sector => sector.toLocaleLowerCase() === sectorName.toLocaleLowerCase());
    if (existingSector) {
        populateSectorSelect(existingSector);
        return;
    }

    sectors.push(sectorName);
    sectors.sort((a, b) => a.localeCompare(b, 'pt-BR'));
    markStateDirty();
    populateSectorSelect(sectorName, false);
}

function loadStoredCharts() {
    customCharts = [];
}

function loadStoredKpis() {
    kpiCards = [];
}

function saveKpis() {
    markStateDirty();
}

function loadStoredDefaultCharts() {
    defaultChartConfigs = {};
}

function normalizeChartSpan(value, fallback = 6) {
    const span = Number(value);
    return Number.isInteger(span) && span >= 3 && span <= 12 ? span : fallback;
}

function getDefaultChartConfig(chartId) {
    const findIndicator = text => currentData.findIndex(item => item.indicador.includes(text));
    const defaults = {
        chart1: { title: 'Documentação, score, acidentes e multas', desc: 'Resultados por competência com a unidade de cada indicador.', type: 'table', ind1: findIndicator('% CRLV LIBERADOS'), ind2: findIndicator('SCORE'), ind3: findIndicator('Total de acidentes'), ind4: findIndicator('Multas Cobradas Motoristas') },
        chart2: { title: 'Evolução da frota ativa', desc: 'Cavalos mecânicos e semirreboques por competência.', type: 'line', ind1: findIndicator('cavalo mecânico'), ind2: findIndicator('semirreboques') },
        chart3: { title: 'Indicadores percentuais', desc: 'Resultados ordenados na última competência do recorte.', type: 'rank', ind1: findIndicator('% CRLV LIBERADOS'), ind2: findIndicator('Cronotacógrafo'), ind3: findIndicator('40% de desconto') },
        chart4: { title: 'Evolução de acidentes e excesso de velocidade', desc: 'Séries descritivas com escalas independentes.', type: 'line', axisMode:'independent', ind1: findIndicator('velocidade permitida'), ind2: findIndicator('Total de acidentes') }
    };
    const saved = defaultChartConfigs[chartId];
    const usualSpan = { chart1: 8, chart3: 4 }[chartId] ?? 6;
    return { ...defaults[chartId], ...saved, span: normalizeChartSpan(saved?.layoutSpan, usualSpan) };
}

function resolveChartUnit(dataset = {}) {
    const rawUnit = dataset.unit || dataset.label || '';
    const unitText = String(rawUnit || '').trim();
    if (!unitText) return '';
    if (unitText.includes('R$')) return 'R$';
    if (unitText.includes('%')) return '%';
    return unitText;
}

function formatChartValue(value, unit = '') {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '-';
    const numeric = Number(value);
    const minDecimals = unit === 'R$' ? 2 : Number.isInteger(numeric) ? 0 : 2;
    const formatted = numeric.toLocaleString('pt-BR', {
        minimumFractionDigits: minDecimals,
        maximumFractionDigits: 2
    });
    if (unit === 'R$') return `R$ ${formatted}`;
    if (unit === '%') return `${formatted}%`;
    return formatted;
}

function openDefaultChartModal(chartId) {
    editingDefaultChartId = chartId;
    const config = { ...getDefaultChartConfig(chartId), id: `default_${chartId}` };
    customCharts.push(config);
    openChartModal(config.id);
    customCharts = customCharts.filter(chart => chart.id !== config.id);
}

function deleteDefaultChart(chartId) {
    fireThemedAlert({
        title: 'Excluir Gráfico?',
        text: 'Este gráfico padrão será removido do dashboard. Esta ação pode ser desfeita recriando sua configuração.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#f43f5e',
        cancelButtonColor: '#1e293b',
        confirmButtonText: '<i class="fa-solid fa-trash"></i> Sim, excluir',
        cancelButtonText: 'Cancelar',
        background: '#111C38',
        color: '#f8fafc'
    }).then(result => {
        if (!result.isConfirmed) return;

        defaultChartConfigs[chartId] = { ...getDefaultChartConfig(chartId), deleted: true };
        markStateDirty();
        renderCharts();

        fireThemedAlert({
            title: 'Gráfico excluído!',
            text: 'O gráfico padrão foi removido.',
            icon: 'success',
            background: '#111C38',
            color: '#f8fafc',
            confirmButtonColor: '#EAB308'
        });
    });
}

function indicatorIndex(config, field) {
    if (Object.hasOwn(config, field + 'Id')) return currentData.findIndex(item => item.id === config[field + 'Id']);
    const index = config[field];
    return index !== null && index !== '' && Number.isInteger(Number(index)) ? Number(index) : -1;
}

function useStableReferences(config, fields) {
    const updated = { ...config };
    for (const field of fields) {
        const index = indicatorIndex(updated, field);
        if (Object.hasOwn(updated, field) && !Object.hasOwn(updated, field + 'Id')) updated[field + 'Id'] = currentData[index]?.id ?? null;
    }
    return updated;
}

const chartIndicatorFields = ['ind1', 'ind2', 'ind3', 'ind4'];

function buildDashboardChart(config, labels = getSelectedDashboardMonthLabels()) {
    const indicators = [...new Set(chartIndicatorFields.map(field => indicatorIndex(config, field)))].map(index => currentData[index]).filter(Boolean);
    return DashboardCharts.build(config,indicators,labels,item => getDashboardChartData(item, labels),
        document.documentElement.dataset.theme==='dark');
}

function dashboardChartTable(model) {
    const region = document.createElement('div');
    region.className = 'dashboard-chart-table';
    region.tabIndex=0;
    region.setAttribute('role','region');
    region.setAttribute('aria-label','Valores dos indicadores por competência');
    const table=document.createElement('table');
    const head=table.createTHead().insertRow();
    for (const label of model.headers) {
        const cell=document.createElement('th');
        cell.scope='col';
        cell.textContent=label;
        head.append(cell);
    }
    const body=table.createTBody();
    for (const row of model.rows) {
        const target=body.insertRow();
        row.forEach((value,index)=>{
            const cell=document.createElement(index===0?'th':'td');
            if(index===0)cell.scope='row';
            cell.textContent=value;
            target.append(cell);
        });
    }
    region.append(table);
    return region;
}

function renderDashboardChart(canvas,model,title) {
    const box=canvas.closest('.chart-scroll-box')||canvas;
    const parent=box.parentElement;
    if(parent.nextElementSibling?.classList.contains('dashboard-chart-reading'))parent.nextElementSibling.remove();
    if (model.chart && (model.chart.options.indexAxis==='y'||model.chart.type==='doughnut'||model.chart.type==='radar') && box!==canvas) {
        box.before(canvas);
        box.remove();
    }
    const canvasBox=canvas.closest('.chart-scroll-box')||canvas;
    parent.classList.add('dashboard-chart-viewport');
    canvasBox.hidden=!model.chart;
    canvas.hidden=!model.chart;
    parent.hidden=!model.chart;
    const reading=document.createElement('div');
    reading.className='dashboard-chart-reading';
    const note=model.table.issue||model.note;
    if(note){
        const text=document.createElement('p');
        text.textContent=note;
        reading.append(text);
    }
    if(model.table.rows.length){
        const data=dashboardChartTable(model.table);
        if(model.chart){
            const details=document.createElement('details');
            const summary=document.createElement('summary');
            summary.textContent='Ver valores';
            details.append(summary,data);
            reading.append(details);
        }else reading.append(data);
    }
    parent.after(reading);
    const download=canvas.closest('.glass-card')?.querySelector('button[onclick^="downloadChart("]');
    if(download){
        download.title=model.chart?'Baixar gráfico em PNG':'Baixar valores em CSV';
        download.setAttribute('aria-label',download.title);
        download.disabled=!model.chart&&!model.table.rows.length;
    }
    if(!model.chart)return null;
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',title||'Prévia do gráfico');
    return new Chart(canvas.getContext('2d'),model.chart);
}

function renderConfiguredDefaultCharts() {
    const previous=[chart1Inst,chart2Inst,chart3Inst,chart4Inst];
    const instances=['chart1','chart2','chart3','chart4'].map((id,index)=>{
        previous[index]?.destroy();
        const config=getDefaultChartConfig(id);
        const canvas=document.getElementById(id);
        const card=document.getElementById('defaultChartCard'+(index+1));
        card.dataset.chartSpan=config.span;
        card.classList.toggle('hidden',config.deleted===true||!dashboardHasWidget('default-chart',id));
        card.querySelector('h3').textContent=config.title;
        const caption=card.querySelector('p')||document.createElement('p');
        if(!caption.isConnected)card.querySelector('h3').after(caption);
        caption.classList.add('dashboard-chart-caption');
        caption.textContent=config.desc||'';
        if(card.classList.contains('hidden'))return null;
        return renderDashboardChart(canvas,buildDashboardChart(config),config.title);
    });
    [chart1Inst,chart2Inst,chart3Inst,chart4Inst]=instances;
}

function salvarEstadoSupabase(prepared) {
    const pendingSave = supabaseSaveQueue.then(()=>persistirEstadoSupabase(prepared));
    supabaseSaveQueue = pendingSave.catch(error => {
        console.error('Erro ao processar gravação no Supabase:', error);
    });
    return pendingSave;
}

function markStateDirty() {
    stateRevision += 1;
    updateSaveButton();
}

function updateSaveButton() {
    refreshPendingState();
    window.refreshOperationalUI?.();
    const button = document.getElementById('saveStateButton');
    const icon = document.getElementById('saveStateButtonIcon');
    if (!button || !icon) return;

    button.disabled = isSavingState || !supabaseStateLoaded || !supabaseReady || !hasUnsavedChanges;
    button.classList.toggle('bg-amber-500', hasUnsavedChanges && !isSavingState);
    button.classList.toggle('hover:bg-amber-400', hasUnsavedChanges && !isSavingState);
    button.classList.toggle('bg-emerald-600', !hasUnsavedChanges || isSavingState);
    button.classList.toggle('hover:bg-emerald-500', !hasUnsavedChanges || isSavingState);

    if (!supabaseStateLoaded || !supabaseReady) {
        icon.className = 'fa-solid fa-floppy-disk text-sm';
        button.title = 'Salvamento bloqueado: a leitura do Supabase precisa ser validada.';
    } else if (isSavingState) {
        icon.className = 'fa-solid fa-spinner animate-spin text-sm';
        button.title = 'Salvando dados no banco...';
    } else {
        icon.className = 'fa-solid fa-floppy-disk text-sm';
        button.title = hasUnsavedChanges ? 'Existem alterações pendentes para salvar (Ctrl+S)' : 'Todas as alterações estão salvas';
    }
    button.setAttribute('aria-label', button.title);
}

async function saveCurrentState() {
    if (isSavingState) return;
    updateSaveButton();
    if(!supabaseStateLoaded||!supabaseReady||!pendingTracker.reference){showAlert('Salvamento bloqueado','A leitura autorizada do Supabase precisa ser validada.','error');return;}
    window.PendingChangesUI?.open();
}

async function saveReviewedState(payload) {
    if(isSavingState)return;
    if(!supabaseStateLoaded||!supabaseReady||!pendingTracker.reference){window.PendingChangesUI?.result('Leitura Supabase não validada. Salvamento bloqueado.');return;}
    const state=refreshPendingState();
    if(!state.changes.length)return;
    if(!PendingState.equal(payload,state.payload)){window.PendingChangesUI?.result('A prévia mudou. Revise antes de confirmar.');return;}
    const prepared={payload:PendingState.clone(payload),version:pendingTracker.version,epoch:sessionEpoch,userId:currentSession?.user?.id};
    isSavingState = true;
    updateSaveButton();
    try {
        await salvarEstadoSupabase(prepared);
        if(prepared.epoch!==sessionEpoch)return;
        document.getElementById('lastSavedTag').textContent = 'Salvo agora';
        window.PendingChangesUI?.result(hasUnsavedChanges?'Salvamento confirmado. Alterações feitas durante o envio continuam pendentes.':'Salvamento confirmado. Sem alterações pendentes.');
    } catch (error) {
        if(prepared.epoch!==sessionEpoch)return;
        console.error('Erro ao salvar o estado no Supabase:', error);
        document.getElementById('lastSavedTag').textContent = 'Falha ao salvar';
        window.PendingChangesUI?.result(error.message==='SAVE_CONFLICT'?'O estado remoto mudou ou a atualização não foi autorizada. Nenhuma linha foi confirmada. Preserve suas alterações e compare com uma leitura atualizada antes de tentar novamente.':'Não foi possível confirmar o salvamento. As alterações continuam pendentes. Verifique a sessão/conexão antes de tentar novamente.');
    } finally {
        isSavingState = false;
        updateSaveButton();
    }
}

async function persistirEstadoSupabase(prepared) {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.access_token) throw new Error('Sessão Supabase indisponível.');
    if (!supabaseStateLoaded) throw new Error('O estado remoto ainda não foi carregado; gravação cancelada para preservar os dados existentes.');
    if(!supabaseReady||!prepared||!pendingTracker.reference)throw Error('Prévia de salvamento não validada.');
    if(prepared.epoch!==sessionEpoch||prepared.userId!==session.user?.id||!currentSession||pendingTracker.version!==prepared.version)throw Error('SAVE_CONFLICT');
    if(typeof prepared.version!=='string'||!Number.isFinite(Date.parse(prepared.version)))throw Error('Versão do snapshot indisponível. Recarregue antes de salvar.');
    const data=prepared.payload;
    const updatedAt=new Date(Math.max(Date.now(),Date.parse(prepared.version)+1)).toISOString();
    const response = await fetch(`${SUPABASE_STATE_ENDPOINT}?id=eq.1&updated_at=eq.${encodeURIComponent(prepared.version)}`, {
        method: 'PATCH',
        signal:AbortSignal.timeout(30000),
        headers: {
            'apikey': SUPABASE_PUBLISHABLE_KEY,
            'Authorization': `Bearer ${session.access_token}`,
            'Content-Type': 'application/json',
            'Prefer': 'return=representation'
        },
        body: JSON.stringify({
            data,
            updated_at: updatedAt
        })
    });

    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);
    const rows=await response.json();
    if(!Array.isArray(rows)||rows.length!==1)throw Error('SAVE_CONFLICT');
    if(String(rows[0].id)!=='1'||!PendingState.equal(rows[0].data,data)||typeof rows[0].updated_at!=='string'||!Number.isFinite(Date.parse(rows[0].updated_at))||Date.parse(rows[0].updated_at)<=Date.parse(prepared.version))throw Error('Resposta de confirmação inválida.');
    if(prepared.epoch!==sessionEpoch||currentSession?.user?.id!==prepared.userId)return;
    confirmPersistedSnapshot(data,rows[0].updated_at);
    supabaseReady = true;
    lastSupabaseSavedAt = Date.parse(rows[0].updated_at);
    updateLastSaveStatus();
    // A confirmação da linha não depende da disponibilidade da tabela de auditoria.
    void registrarLog('SALVAMENTO', 'Alterações salvas manualmente no banco').catch(()=>console.warn('Auditoria de salvamento indisponível. Gravação de estado confirmada.'));
}

async function carregarDadosSupabase(silencioso = false) {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session) return null;

    const response = await fetch(`${SUPABASE_STATE_ENDPOINT}?id=eq.1&select=data,updated_at`, {
        headers: {
            'apikey': SUPABASE_PUBLISHABLE_KEY,
            'Authorization': `Bearer ${session.access_token}`
        }
    });

    if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);
    const rows = await response.json();
    const { z } = await import('https://esm.run/zod@4.1.12').catch(() => ({}));
    const validRows = z
        ? z.array(z.record(z.string(), z.unknown())).safeParse(rows).success
        : Array.isArray(rows) && rows.every(row => row !== null && typeof row === 'object' && !Array.isArray(row));
    if (!validRows) throw new Error('Formato inválido na resposta do Supabase.');
    supabaseReady = true;
    return rows[0] || null;
}

async function carregarDadosCompartilhados(silencioso = false) {
    const loadingEpoch=sessionEpoch;
    refreshPendingState();
    if(isSavingState)return;
    if (silencioso && (hasUnsavedChanges || window.DGranelChartLayout?.hasDraft())) return;
    try {
        const sharedState = await carregarDadosSupabase(silencioso);
        if(loadingEpoch!==sessionEpoch)return;
        refreshPendingState();
        if (silencioso && (hasUnsavedChanges || window.DGranelChartLayout?.hasDraft())) return;
        const remoteSavedAt = sharedState?.updated_at
            ? new Date(sharedState.updated_at).getTime()
            : null;
        if (silencioso && supabaseStateLoaded && Number.isFinite(remoteSavedAt) && remoteSavedAt <= lastSupabaseSavedAt) return;

        const remoteData = sharedState?.data;
        const remoteIndicators = Array.isArray(remoteData) ? remoteData : remoteData?.indicadores;
        if (!Array.isArray(remoteIndicators)) {
            throw new Error('Estado remoto ausente ou inválido. Indicadores padrão não serão utilizados.');
        }
        supabaseStateLoaded = true;
        if (Number.isFinite(remoteSavedAt)) {
            lastSupabaseSavedAt = remoteSavedAt;
            updateLastSaveStatus(remoteSavedAt);
        }

        if (sharedState && sharedState.data) {
            const dataObj = sharedState.data;
            const sharedIndicators = Array.isArray(dataObj) ? dataObj : dataObj.indicadores;
            loadCalendar(dataObj, sharedIndicators);
            sectors = Array.isArray(dataObj.setores) ? dataObj.setores : [];
            if (!sectors.length) syncSectorsFromData();
            customCharts = Array.isArray(dataObj.graficos) ? dataObj.graficos.map(config => useStableReferences(config, chartIndicatorFields)) : [];
            defaultChartConfigs = Object.fromEntries(Object.entries(dataObj.graficosPadrao ?? {}).map(([key, config]) => [key, useStableReferences(config, chartIndicatorFields)]));
            kpiCards = Array.isArray(dataObj.kpis) ? dataObj.kpis.map(config => useStableReferences(config, ['indicator'])) : [];
            dashboards = Array.isArray(dataObj.dashboards) && dataObj.dashboards.length
                ? dataObj.dashboards
                : [{ id: 'dashboard_main', name: 'Geral', widgets: getDefaultDashboardWidgets() }];
            dashboards = dashboards.map((dashboard, index) => ({
                ...dashboard,
                id: dashboard.id || `dashboard_${index + 1}`,
                name: dashboard.name || `Dashboard ${index + 1}`,
                widgets: Array.isArray(dashboard.widgets) ? dashboard.widgets : []
            }));
            activeDashboardId = dashboards.some(dashboard => dashboard.id === dataObj.activeDashboardId)
                ? dataObj.activeDashboardId
                : dashboards[0].id;
            sharedViewPreferences={activeDashboardId,zoomGraficos:PendingState.clone(dataObj.zoomGraficos||{})};
            showDataLabels = dataObj.showDataLabels === true;
            Object.keys(chartZoomState).forEach(key => delete chartZoomState[key]);
            if (dataObj.zoomGraficos && typeof dataObj.zoomGraficos === 'object') {
                Object.entries(dataObj.zoomGraficos).forEach(([id, value]) => {
                    const zoom = Number(value);
                    if (Number.isFinite(zoom)) {
                        chartZoomState[id] = Math.min(CHART_ZOOM_MAX, Math.max(CHART_ZOOM_MIN, zoom));
                    }
                });
            }
            sharedTheme = dataObj.theme === 'light' ? 'light' : 'dark';
            currentTheme = preferredTheme(sharedTheme);
            customLogoSrc = typeof dataObj.logo === 'string' && dataObj.logo ? dataObj.logo : null;
            applyTheme(currentTheme);
            if (customLogoSrc) {
                setDashboardLogo(customLogoSrc);
            } else {
                const logoImg = document.getElementById('dashboardLogo');
                if (logoImg) logoImg.src = DEFAULT_LOGO_SRC;
                document.getElementById('removeLogoBtn')?.classList.add('hidden');
            }
            confirmPersistedSnapshot(projectPersistedState(),sharedState.updated_at);
            restorePersonalView();
            initSystem();
            updateSaveButton();
            return;
        }

        initSystem();
    } catch (error) {
        if(loadingEpoch!==sessionEpoch)return;
        supabaseReady = false;
        supabaseStateLoaded = false;
        window.OnePage?.refresh();
        console.error('Erro ao carregar dados compartilhados:', error);
        if (!silencioso) showAlert('Indicadores indisponíveis', 'Não foi possível carregar os indicadores reais. Os dados padrão não serão usados. Recarregue a página para tentar novamente.', 'error');
        initSystem();
        updateSaveButton();
    }
}

function saveData(data) {
    currentData = data;
    syncSectorsFromData();
    document.getElementById('lastUpdatedTag').textContent = new Date().toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'});
    markStateDirty();
}

function saveCustomChartsStorage() {
    markStateDirty();
}

function initSystem() {
    renderPeriodSelector();
    renderDashboardMonthFilter();
    renderDashboardTabs();
    updateDataLabelsButton();
    populateSetoresDropdown();
    renderTableHeader();
    renderKPIs();
    renderGovernanceDashboard();
    const dashboardView = document.getElementById('view-dashboard');
    if (dashboardView && !dashboardView.classList.contains('hidden')) {
        renderCharts();
        renderDynamicCharts();
    }
    renderTable();
    updateJSONEditor();
    window.refreshReportFilters?.();
    renderIntelligenceDashboard();
    refreshPeriodAlerts();
    const detailModal = document.getElementById('modalDetail');
    if (detailModal && !detailModal.classList.contains('hidden') && detailModalIndex !== null) {
        refreshDetailModal(detailModalIndex);
    }
    initPXStyleAnimations(document);
    if (!initialHomeOpened) {
        initialHomeOpened = true;
        switchTab('home');
    }
}

function toggleDataLabels() {
    window.DGranelMotion?.finishVisibleCharts();
    showDataLabels = !showDataLabels;
    markStateDirty();
    updateDataLabelsButton();

    [chart1Inst, chart2Inst, chart3Inst, chart4Inst, modalChartInst, ...Object.values(dynamicChartInstances)]
        .filter(Boolean)
        .forEach(chart => chart.update());
}

function updateDataLabelsButton() {
    const button = document.getElementById('toggleDataLabelsBtn');
    if (!button) return;

    button.setAttribute('aria-pressed', String(showDataLabels));
    button.title = showDataLabels ? 'Desativar rótulos de dados nos gráficos' : 'Ativar rótulos de dados nos gráficos';
    button.innerHTML = showDataLabels
        ? '<i class="fa-solid fa-tags text-emerald-400"></i> <span>Ocultar Rótulos</span>'
        : '<i class="fa-solid fa-tags text-amber-400"></i> <span>Mostrar Rótulos</span>';
    button.classList.toggle('border-emerald-500/50', showDataLabels);
    button.classList.toggle('text-emerald-300', showDataLabels);
}

// NAVEGAÇÃO DE ABAS
function switchTab(tabName) {
    if (tabName === 'audit' && !document.body.classList.contains('developer-mode')) {
        return;
    }

    if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
    }

    const nextView = document.getElementById(`view-${tabName}`);
    const currentView = document.querySelector('main > div:not(.hidden)');
    if (!nextView || currentView === nextView) return;
    resetNavbarOnTabChange();

    document.querySelectorAll('main > div').forEach(view => {
        view.classList.add('hidden');
    });

    if (currentView) currentView.classList.add('hidden');
    nextView.classList.remove('hidden');

    ['home', 'dashboard', 'datagrid', 'intelligence', 'governance', 'reports', 'onepage', 'audit'].forEach(t => {
        const button = document.getElementById(`tab-${t}`);
        if (button) button.classList.toggle('active', t === tabName);
    });

    document.getElementById('dashboardWorkspaceSection')?.classList.toggle('hidden', tabName !== 'dashboard');

    if (tabName === 'reports') {
        window.refreshReportFilters?.();
    } else if (tabName === 'onepage') {
        window.OnePage?.refresh();
    } else if (tabName === 'dashboard') {
        renderCharts();
        renderDynamicCharts();
    } else if (tabName === 'intelligence') {
        renderIntelligenceDashboard();
        renderAlertsList();
    } else if (tabName === 'governance') {
        renderGovernanceDashboard();
        loadCompetencyAuditHistory();
    } else if (tabName === 'audit') {
        updateJSONEditor();
        carregarLogsAuditoria();
    }
    window.onWorkspaceNavigation?.(tabName);
    window.DGranelMotion?.navigate(tabName);
}

// RETORNA ÚLTIMO VALOR VÁLIDO E SEU ÍNDICE
function getLastValid(arr, labels = mesesLabels) {
    if (!arr || !arr.length) return { val: null, idx: -1, month: '-' };
    for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i] !== null && arr[i] !== undefined && !isNaN(arr[i])) {
            return { val: arr[i], idx: i, month: labels[i] || `Mês ${i+1}` };
        }
    }
    return { val: null, idx: -1, month: '-' };
}

function getMonthlyData(item) {
    return { labels: mesesLabels, values: mesesLabels.map((_, index) => item?.valores?.[index] ?? null) };
}

function getValueForCompetency(item, month, labels = mesesLabels) {
    return item?.valores?.[labels.indexOf(month)] ?? null;
}

function getCivilMonthValue(item, label) {
    const index = mesesLabels.findIndex(source => Competencies.parse(source, unresolvedCalendar ? 2026 : null)?.label === label);
    return item?.valores?.[index] ?? null;
}

async function loadCompetencyAuditHistory() {
    const status = document.getElementById('competencyAuditStatus');
    const container = document.getElementById('competencyAuditHistory');
    if (!status || !container) return;
    status.textContent = 'Carregando alterações de competências...';
    container.replaceChildren();

    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session) {
            status.textContent = 'Entre para consultar o histórico de alterações.';
            return;
        }

        const query = new URLSearchParams({
            select: 'created_at,user_email,acao,detalhes',
            acao: 'ilike.*ALTERAÇÃO DE VALORES*',
            order: 'created_at.desc',
            limit: '50'
        });
        const response = await fetch(`${SUPABASE_URL}/rest/v1/audit_logs?${query}`, {
            headers: {
                apikey: SUPABASE_PUBLISHABLE_KEY,
                Authorization: `Bearer ${session.access_token}`
            }
        });
        if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);

        const logs = await response.json();
        if (!logs.length) {
            status.textContent = 'Ainda não há alterações de valores registradas.';
            return;
        }

        let competencyCount = 0;
        logs.forEach(log => {
            const detailLines = String(log.detalhes || '').split(/\r?\n/);
            const competencyLines = detailLines.filter(line => line.includes('Competência:'));
            if (!competencyLines.length) return;
            competencyCount += competencyLines.length;

            const entry = document.createElement('article');
            entry.className = 'competency-audit-entry';
            const heading = document.createElement('div');
            heading.className = 'flex flex-wrap items-center justify-between gap-2';
            const action = document.createElement('span');
            action.className = 'text-[11px] font-bold uppercase text-amber-400';
            action.textContent = log.acao || 'Alteração de valores';
            heading.appendChild(action);
            const updatedAt = document.createElement('time');
            updatedAt.className = 'text-[11px] text-slate-400';
            updatedAt.dateTime = log.created_at || '';
            updatedAt.textContent = log.created_at ? new Date(log.created_at).toLocaleString('pt-BR') : 'Data da auditoria indisponível';
            heading.appendChild(updatedAt);
            entry.appendChild(heading);

            const actor = document.createElement('p');
            actor.className = 'mt-1 text-[11px] text-slate-400';
            actor.textContent = `Usuário: ${log.user_email || 'não informado'}`;
            entry.appendChild(actor);
            competencyLines.forEach(line => {
                const detail = document.createElement('p');
                detail.className = `mt-2 text-xs leading-relaxed ${line.includes('Alteração retroativa') ? 'font-semibold text-amber-300' : 'text-slate-300'}`;
                detail.textContent = line;
                entry.appendChild(detail);
            });
            container.appendChild(entry);
        });

        status.textContent = competencyCount
            ? `${competencyCount} alteração(ões) de competência nos 50 registros mais recentes.`
            : 'Os registros recentes não contêm alterações de competência.';
    } catch (error) {
        console.error('Erro ao carregar histórico de competências:', error);
        status.textContent = 'Não foi possível carregar o histórico. Verifique a conexão e as permissões de leitura da auditoria.';
        status.className = 'text-xs text-rose-400';
    }
}

function formatIndicatorUpdatedAt(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return 'Data não disponível (registro legado)';
    return new Date(value).toLocaleString('pt-BR');
}

function expandedCalendar(labels) {
    const years = new Set(labels.map(label => Competencies.parse(label)?.year).filter(Boolean));
    if (activeYear !== null) years.add(activeYear);
    return Competencies.sort([...years].flatMap(year => Competencies.yearLabels(year)));
}

function getDashboardMonthLabels() {
    return activeYear === null ? [...new Set(mesesLabels)] : Competencies.yearLabels(activeYear);
}

function updateDashboardMonthSummary(availableMonths = getDashboardMonthLabels()) {
    const summary = document.getElementById('dashboardMonthSummary');
    if (!summary) return;

    const selectedCount = selectedDashboardMonths === null
        ? availableMonths.length
        : selectedDashboardMonths.filter(month => availableMonths.includes(month)).length;
    summary.textContent = availableMonths.length === 0
        ? 'Sem meses'
        : selectedCount === availableMonths.length
            ? 'Todos os meses'
            : selectedCount === 0
                ? 'Nenhum mês'
                : `${selectedCount} selecionado(s)`;
}

function renderDashboardMonthFilter() {
    const container = document.getElementById('dashboardMonthOptions');
    if (!container) return;

    const availableMonths = getDashboardMonthLabels();
    if (selectedDashboardMonths !== null) {
        const validSelection = selectedDashboardMonths.filter(month => availableMonths.includes(month));
        selectedDashboardMonths = selectedDashboardMonths.length > 0 && validSelection.length === 0 && availableMonths.length > 0
            ? null
            : validSelection;
    }

    container.replaceChildren();
    availableMonths.forEach(month => {
        const label = document.createElement('label');
        label.className = 'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = month;
        checkbox.checked = selectedDashboardMonths === null || selectedDashboardMonths.includes(month);
        checkbox.className = 'accent-amber-400';

        const text = document.createElement('span');
        text.textContent = month;
        label.append(checkbox, text);
        container.appendChild(label);
    });

    updateDashboardMonthSummary(availableMonths);
}

function getSelectedDashboardMonthLabels() {
    const labels = getDashboardMonthLabels();
    return selectedDashboardMonths === null ? labels : labels.filter(label => selectedDashboardMonths.includes(label));
}

function getDashboardChartData(item, labels = getSelectedDashboardMonthLabels()) {
    return { labels, values: labels.map(label => activeYear === null ? getValueForCompetency(item, label) : getCivilMonthValue(item, label)) };
}

function getPreviousCalendarValue(item, label) {
    const month = Competencies.parse(label, unresolvedCalendar ? 2026 : null);
    return month?.year ? getCivilMonthValue(item, Competencies.labelAt(month.ordinal - 1)) : null;
}

const INTELLIGENCE_DIRECTION_LABELS = {
    menor_melhor: 'Menor é melhor',
    maior_melhor: 'Maior é melhor',
    neutro: 'Neutra'
};

function renderGovernanceDashboard() {
    const rows = document.getElementById('governanceIndicatorRows');
    if (!rows) return;

    const configuredCount = currentData.filter(item => getIntelligenceDirection(item)).length;
    const pendingCount = currentData.length - configuredCount;
    document.getElementById('governanceConfiguredCount').textContent = configuredCount;
    document.getElementById('governancePendingCount').textContent = pendingCount;
    document.getElementById('governanceCompletionPercent').textContent = `${currentData.length ? Math.round(configuredCount / currentData.length * 100) : 0}%`;

    const sectorFilter = document.getElementById('governanceSectorFilter');
    const previousSector = sectorFilter.value || 'TODOS';
    sectorFilter.replaceChildren(new Option('Todos os setores', 'TODOS'));
    [...new Set(currentData.map(item => item.setor).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .forEach(sector => sectorFilter.add(new Option(sector, sector)));
    if ([...sectorFilter.options].some(option => option.value === previousSector)) sectorFilter.value = previousSector;

    const search = document.getElementById('governanceSearch').value.trim().toLocaleLowerCase('pt-BR');
    const directionFilter = document.getElementById('governanceDirectionFilter').value;
    const filteredIndicators = currentData.map((item, index) => ({ item, index })).filter(({ item }) => {
        const direction = getIntelligenceDirection(item);
        const matchesSector = sectorFilter.value === 'TODOS' || item.setor === sectorFilter.value;
        const matchesDirection = directionFilter === 'TODOS'
            || (directionFilter === 'PENDENTE' ? !direction : direction === directionFilter);
        const searchable = `${item.setor || ''} ${item.indicador || ''}`.toLocaleLowerCase('pt-BR');
        return matchesSector && matchesDirection && searchable.includes(search);
    });

    rows.replaceChildren();
    filteredIndicators.forEach(({ item, index }) => {
        const row = document.createElement('tr');
        row.className = 'governance-row hover:bg-slate-800/30 transition';
        const sectorCell = document.createElement('td');
        sectorCell.className = 'p-3 text-slate-400';
        sectorCell.textContent = item.setor || 'Setor não informado';
        const nameCell = document.createElement('td');
        nameCell.className = 'p-3 font-semibold text-slate-200';
        nameCell.textContent = item.indicador || `Indicador ${index + 1}`;
        const directionCell = document.createElement('td');
        directionCell.className = 'p-3';
        const select = document.createElement('select');
        select.className = 'governance-direction-select rounded-lg border border-slate-700 bg-[#070D1E] px-2.5 py-2 text-xs text-slate-200';
        select.setAttribute('aria-label', `Direção de desempenho: ${item.indicador}`);
        select.add(new Option('Pendente de configuração', ''));
        select.add(new Option(INTELLIGENCE_DIRECTION_LABELS.menor_melhor, 'menor_melhor'));
        select.add(new Option(INTELLIGENCE_DIRECTION_LABELS.maior_melhor, 'maior_melhor'));
        select.add(new Option(INTELLIGENCE_DIRECTION_LABELS.neutro, 'neutro'));
        select.value = getIntelligenceDirection(item) || '';
        select.addEventListener('change', () => updateIndicatorDirection(index, select.value));
        directionCell.appendChild(select);
        const updatedCell = document.createElement('td');
        updatedCell.className = 'p-3 text-slate-400';
        updatedCell.textContent = formatIndicatorUpdatedAt(item.ultimaAtualizacao);
        row.append(sectorCell, nameCell, directionCell, updatedCell);
        rows.appendChild(row);
    });
    document.getElementById('governanceIndicatorCount').textContent = `Exibindo ${filteredIndicators.length} de ${currentData.length} indicadores.`;
}

function updateIndicatorDirection(index, directionValue) {
    const item = currentData[index];
    if (!item) return;
    const direction = normalizeIndicatorDirection(directionValue);
    const previousDirection = getIntelligenceDirection(item);
    if (previousDirection === direction) return;

    if (direction) item.direcaoDesempenho = direction;
    else delete item.direcaoDesempenho;
    markStateDirty();
    renderGovernanceDashboard();
    renderIntelligenceDashboard();
}

function getIntelligenceDirection(item) {
    return Object.prototype.hasOwnProperty.call(INTELLIGENCE_DIRECTION_LABELS, item?.direcaoDesempenho)
        ? item.direcaoDesempenho
        : null;
}

function getIntelligencePoints(item, periodMode = 'dashboard', end = null) {
    const data = periodMode === 'dashboard' ? getDashboardChartData(item) : getMonthlyData(item);
    let points = data.labels.flatMap((label, index) => {
        const value = data.values[index];
        const month = Competencies.parse(label, unresolvedCalendar ? 2026 : null);
        return typeof value === 'number' && Number.isFinite(value) && (end === null || (month?.ordinal != null && month.ordinal <= end))
            ? [{ month: month?.label ?? label, index: month?.ordinal ?? index, value }] : [];
    }).sort((a, b) => a.index - b.index);
    if (periodMode === 'last3') points = points.slice(-3);
    else if (periodMode === 'last6') points = points.slice(-6);
    return points;
}

function getIntelligenceMedian(values) {
    const sorted = [...values].sort((a, b) => a - b);
    if (!sorted.length) return null;
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function getIntelligenceTrend(points) {
    if (points.length < 3) return null;
    const recent = points.slice(-3);
    const changes = recent.slice(1).map((point, index) => point.value - recent[index].value);
    const allUp = changes.every(change => change > 0);
    const allDown = changes.every(change => change < 0);
    const baseline = Math.max(...recent.map(point => Math.abs(point.value)), 1);
    const relativeRange = (Math.max(...recent.map(point => point.value)) - Math.min(...recent.map(point => point.value))) / baseline;

    if (relativeRange <= 0.05) return { kind: 'stable', recent };
    if (allUp) return { kind: 'up', recent };
    if (allDown) return { kind: 'down', recent };

    const longer = points.slice(-5);
    const signs = longer.slice(1).map((point, index) => Math.sign(point.value - longer[index].value)).filter(Boolean);
    const oscillations = signs.slice(1).filter((sign, index) => sign !== signs[index]).length;
    return { kind: oscillations >= 2 ? 'oscillating' : 'variable', recent };
}

function getIntelligenceProjection(points) {
    if (points.length < 4) return null;
    const sample = points.slice(-6);
    const meanX = sample.reduce((sum, point) => sum + point.index, 0) / sample.length;
    const meanY = sample.reduce((sum, point) => sum + point.value, 0) / sample.length;
    const numerator = sample.reduce((sum, point) => sum + (point.index - meanX) * (point.value - meanY), 0);
    const denominator = sample.reduce((sum, point) => sum + (point.index - meanX) ** 2, 0);
    if (!denominator) return null;
    const slope = numerator / denominator;
    const estimate = sample[sample.length - 1].value + slope;
    if (!Number.isFinite(estimate)) return null;
    return estimate;
}

function getIntelligenceSeverityForChange(item, change, changePercent) {
    const direction = getIntelligenceDirection(item);
    if (!direction || direction === 'neutro' || change === 0) return 'INFORMATIVO';
    const isWorsening = direction === 'menor_melhor' ? change > 0 : change < 0;
    if (!isWorsening) return 'INFORMATIVO';
    if (changePercent === null) return 'ATENCAO';
    const magnitude = Math.abs(changePercent);
    if (magnitude >= 25) return 'CRITICO';
    if (magnitude >= 10) return 'ATENCAO';
    return 'INFORMATIVO';
}

function generateAutomaticAnalyses({ periodMode = 'dashboard', sector = 'TODOS', indicatorIndex = 'TODOS', end = null, freshness = true } = {}) {
    const analyses = [];
    const candidates = indicatorIndex === 'TODOS' ? currentData.map((item, index) => ({ item, index }))
        : [{ item: currentData[indicatorIndex], index: Number(indicatorIndex) }];
    const eligible = candidates.filter(({ item }) => item && (sector === 'TODOS' || item.setor === sector));

    eligible.forEach(({ item, index }) => {
        const points = getIntelligencePoints(item, periodMode, end);
        const current = points.at(-1);
        const direction = getIntelligenceDirection(item);
        const base = {
            indicator: item.indicador || 'Indicador sem nome',
            sector: item.setor || 'Setor não informado',
            indicatorIndex: index,
            indicatorId: item.id ?? `indice:${index}`,
            competency: current?.month ?? null,
            lastUpdated: item.ultimaAtualizacao,
            direction,
            unit: item.und || '',
            points
        };
        const add = analysis => analyses.push({ ...base, ...analysis });

        if (freshness && current && (typeof item.ultimaAtualizacao !== 'string' || !Number.isFinite(Date.parse(item.ultimaAtualizacao)))) {
            add({
                category: 'freshness',
                severity: 'INFORMATIVO',
                title: 'Data de atualização indisponível',
                period: 'Registro legado ou sem data',
                current: null,
                previous: null,
                change: null,
                changePercent: null,
                explanation: 'Não há uma data confiável registrada para a última atualização deste indicador. O sistema não atribuiu uma data retroativa.',
                recommendation: 'A data será registrada automaticamente quando os valores deste indicador forem alterados ou importados.',
                calculation: 'Campo ultimaAtualizacao ausente ou inválido; não foi estimada a idade do dado.'
            });
        } else if (freshness && current) {
            const ageDays = Math.floor((Date.now() - Date.parse(item.ultimaAtualizacao)) / 86400000);
            if (ageDays >= 45) {
                add({
                    category: 'freshness',
                    severity: 'ATENCAO',
                    title: 'Atualização antiga',
                    period: formatIndicatorUpdatedAt(item.ultimaAtualizacao),
                    current: null,
                    previous: null,
                    change: null,
                    changePercent: null,
                    explanation: `A última atualização registrada ocorreu há ${ageDays} dias. O limite de acompanhamento adotado é 45 dias; isso indica idade do registro, não prova que os dados estejam incorretos.`,
                    recommendation: 'Confirme com o setor responsável se houve atualização mais recente dos valores.',
                    calculation: `Idade calculada a partir de ultimaAtualizacao: ${ageDays} dia(s); critério informativo do sistema: 45 dias.`
                });
            }
        }

        if (!current) {
            add({
                category: 'insufficient',
                severity: 'INFORMATIVO',
                title: points.length ? 'Histórico insuficiente para comparar' : 'Sem dados válidos no período',
                period: points[0]?.month || 'Período selecionado',
                current: points[0]?.value ?? null,
                previous: null,
                change: null,
                changePercent: null,
                explanation: points.length
                    ? 'Há apenas um valor numérico disponível; não é possível calcular variação ou tendência com confiança.'
                    : 'Não há valores numéricos disponíveis para este indicador no período selecionado.',
                recommendation: points.length
                    ? 'Aguarde novos registros mensais antes de avaliar tendências.'
                    : 'Atualize o histórico do indicador antes de tirar conclusões.',
                calculation: `Pontos numéricos disponíveis: ${points.length}. Valores nulos foram ignorados.`
            });
            return;
        }

        const civil = Competencies.parse(current.month, unresolvedCalendar ? 2026 : null);
        const previousLabel = civil?.year ? Competencies.labelAt(civil.ordinal - 1) : null;
        const previousValue = previousLabel ? getPreviousCalendarValue(item, current.month) : null;
        const previous = previousValue === null ? null : { month: previousLabel, value: previousValue };
        const change = previous ? current.value - previous.value : null;
        const changePercent = previous && previous.value !== 0 ? (change / Math.abs(previous.value)) * 100 : null;
        if (!previous && freshness) {
            add({ category: 'insufficient', severity: 'INFORMATIVO', title: 'Sem base para variação mensal',
                period: current.month, current: current.value, previous: null, change: null, changePercent: null,
                explanation: `Sem valor na competência imediatamente anterior${previousLabel ? ' (' + previousLabel + ')' : ''}.`,
                recommendation: 'Confira o mês anterior antes de comparar.', calculation: 'Variação mensal indisponível.' });
        }

        if (change !== null && change !== 0) {
            const movement = change > 0 ? 'aumento' : 'redução';
            const directionText = !direction || direction === 'neutro'
                ? 'A variação é descritiva; a direção de desempenho não permite afirmar melhora ou piora.'
                : direction === 'menor_melhor'
                    ? (change < 0 ? 'A variação favorece a direção configurada.' : 'A variação é contrária à direção configurada.')
                    : (change > 0 ? 'A variação favorece a direção configurada.' : 'A variação é contrária à direção configurada.');
            add({
                category: 'variation',
                severity: getIntelligenceSeverityForChange(item, change, changePercent),
                title: `${movement[0].toUpperCase()}${movement.slice(1)} em relação ao mês anterior`,
                period: `${previous.month} → ${current.month}`,
                current: current.value,
                previous: previous.value,
                change,
                changePercent,
                explanation: `O valor passou de ${formatChartValue(previous.value, item.und)} em ${previous.month} para ${formatChartValue(current.value, item.und)} em ${current.month}. ${changePercent === null ? 'A variação percentual não foi calculada porque o valor anterior é zero.' : `Variação de ${Math.abs(changePercent).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%.`} ${directionText}`,
                recommendation: direction && direction !== 'neutro'
                    ? (getIntelligenceSeverityForChange(item, change, changePercent) === 'CRITICO' || getIntelligenceSeverityForChange(item, change, changePercent) === 'ATENCAO'
                        ? 'Verifique os registros deste período e acompanhe o próximo valor antes de atribuir causas.'
                        : 'Mantenha o acompanhamento da série para confirmar a evolução.')
                    : 'Configure a direção de desempenho no cadastro para habilitar interpretações de melhora ou piora.',
                calculation: `Variação absoluta: ${formatChartValue(change, item.und)}. Fórmula percentual: (atual − anterior) ÷ |anterior| × 100${previous.value === 0 ? '; indisponível com base zero' : ` = ${changePercent.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`}.`
            });
        }

        const meta = item.meta === '' || item.meta === null || item.meta === undefined ? NaN : Number(item.meta);
        if (Number.isFinite(meta) && direction && direction !== 'neutro') {
            const isBelowHigherTarget = direction === 'maior_melhor' && current.value < meta;
            const isAboveLowerTarget = direction === 'menor_melhor' && current.value > meta;
            const isMet = !isBelowHigherTarget && !isAboveLowerTarget;
            const distance = direction === 'maior_melhor' ? meta - current.value : current.value - meta;
            const relativeDistance = meta === 0 ? (distance > 0 ? Infinity : 0) : distance / Math.abs(meta);
            const severity = isMet
                ? 'INFORMATIVO'
                : relativeDistance >= 0.15
                    ? 'CRITICO'
                    : 'ATENCAO';
            const attainment = direction === 'maior_melhor'
                ? (meta > 0 ? Math.min(100, Math.max(0, current.value / meta * 100)) : null)
                : (current.value === 0 ? 100 : meta > 0 ? Math.min(100, Math.max(0, meta / current.value * 100)) : null);
            add({
                category: 'target',
                severity,
                title: isMet ? 'Meta atingida' : relativeDistance <= 0.1 ? 'Próximo do limite da meta' : 'Desvio em relação à meta',
                period: current.month,
                current: current.value,
                previous: null,
                change: null,
                changePercent: null,
                explanation: isMet
                    ? `O valor de ${formatChartValue(current.value, item.und)} atende à meta de ${formatChartValue(meta, item.und)} segundo a direção configurada (${INTELLIGENCE_DIRECTION_LABELS[direction]}).`
                    : `O valor atual é ${formatChartValue(current.value, item.und)} e a meta é ${formatChartValue(meta, item.und)} (${direction === 'maior_melhor' ? 'maior é melhor' : 'menor é melhor'}).${attainment === null ? '' : ` Atingimento estimado: ${attainment.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%.`}`,
                recommendation: isMet
                    ? 'Continue acompanhando a série para confirmar a manutenção do resultado.'
                    : 'Acompanhe o indicador e revise os registros relacionados; esta comparação não identifica causas.',
                calculation: `Distância absoluta até a meta: ${formatChartValue(Math.abs(current.value - meta), item.und)}.${relativeDistance === Infinity ? ' Meta igual a zero; distância percentual relativa não se aplica.' : ` Direção aplicada: ${INTELLIGENCE_DIRECTION_LABELS[direction]}.`}`
            });
        }

        const trend = getIntelligenceTrend(points);
        if (trend) {
            const recentValues = points.slice(-3).map(point => point.value);
            const avg3 = recentValues.reduce((sum, value) => sum + value, 0) / recentValues.length;
            const last6 = points.slice(-6).map(point => point.value);
            const avg6 = last6.length === 6 ? last6.reduce((sum, value) => sum + value, 0) / last6.length : null;
            const projection = getIntelligenceProjection(points);
            const lowestPoint = points.reduce((lowest, point) => point.value < lowest.value ? point : lowest);
            const highestPoint = points.reduce((highest, point) => point.value > highest.value ? point : highest);
            const bestPoint = direction === 'maior_melhor' ? highestPoint : direction === 'menor_melhor' ? lowestPoint : null;
            const worstPoint = direction === 'maior_melhor' ? lowestPoint : direction === 'menor_melhor' ? highestPoint : null;
            const descriptions = {
                up: direction === 'menor_melhor' ? 'Crescimento contínuo, contrário à direção configurada.' : direction === 'maior_melhor' ? 'Crescimento contínuo, favorável à direção configurada.' : 'Crescimento contínuo observado, sem interpretação de desempenho.',
                down: direction === 'maior_melhor' ? 'Redução contínua, contrária à direção configurada.' : direction === 'menor_melhor' ? 'Redução contínua, favorável à direção configurada.' : 'Redução contínua observada, sem interpretação de desempenho.',
                stable: 'Os três últimos valores apresentam variação relativa de até 5%; a série está estável neste recorte.',
                oscillating: 'A série alternou direção em mais de um dos últimos intervalos; há oscilação frequente neste recorte.',
                variable: 'Os últimos valores variaram sem uma direção contínua identificável.'
            };
            const trendIsWorse = (trend.kind === 'up' && direction === 'menor_melhor') || (trend.kind === 'down' && direction === 'maior_melhor');
            add({
                category: 'trend',
                severity: trendIsWorse ? 'ATENCAO' : 'INFORMATIVO',
                title: ({ up: 'Tendência de crescimento', down: 'Tendência de redução', stable: 'Indicador estável', oscillating: 'Oscilações frequentes', variable: 'Comportamento variável' })[trend.kind],
                period: trend.recent.map(point => point.month).join(' → '),
                current: current.value,
                previous: null,
                change: null,
                changePercent: null,
                explanation: `${descriptions[trend.kind]} ${bestPoint && worstPoint
                    ? `Melhor resultado registrado: ${formatChartValue(bestPoint.value, item.und)} (${bestPoint.month}); pior resultado: ${formatChartValue(worstPoint.value, item.und)} (${worstPoint.month}).`
                    : `Menor registro: ${formatChartValue(lowestPoint.value, item.und)} (${lowestPoint.month}); maior registro: ${formatChartValue(highestPoint.value, item.und)} (${highestPoint.month}).`}`,
                recommendation: trendIsWorse
                    ? 'Acompanhe os próximos registros e investigue os dados operacionais relacionados, sem presumir causalidade.'
                    : direction && direction !== 'neutro' && trend.kind !== 'stable'
                        ? 'Mantenha as práticas atuais sob acompanhamento para verificar se a tendência se confirma.'
                        : 'Use novos períodos para confirmar se o comportamento observado se mantém.',
                calculation: `Média dos últimos 3 registros válidos: ${formatChartValue(avg3, item.und)}.${avg6 === null ? ' Ainda não há seis registros válidos para média semestral.' : ` Média dos últimos 6 registros válidos: ${formatChartValue(avg6, item.und)}.`}${projection === null ? ' Projeção indisponível: histórico insuficiente.' : ` Estimativa linear para o próximo período: ${formatChartValue(projection, item.und)} (estimativa, não garantia).`}`
            });
        }

        if (points.length >= 6) {
            const values = points.map(point => point.value);
            const median = getIntelligenceMedian(values);
            const deviations = values.map(value => Math.abs(value - median));
            const mad = getIntelligenceMedian(deviations);
            const currentDeviation = Math.abs(current.value - median);
            const threshold = mad > 0 ? 3.5 * 1.4826 * mad : Math.max(Math.abs(median) * 0.1, 1);
            if (currentDeviation > threshold) {
                const anomalyWorsens = direction === 'menor_melhor'
                    ? current.value > median
                    : direction === 'maior_melhor' ? current.value < median : false;
                add({
                    category: 'anomaly',
                    severity: anomalyWorsens ? 'ATENCAO' : 'INFORMATIVO',
                    title: 'Variação atípica identificada',
                    period: current.month,
                    current: current.value,
                    previous: median,
                    change: current.value - median,
                    changePercent: median === 0 ? null : ((current.value - median) / Math.abs(median)) * 100,
                    explanation: `O valor atual (${formatChartValue(current.value, item.und)}) se distancia da mediana histórica (${formatChartValue(median, item.und)}). O método robusto foi aplicado com ${points.length} registros válidos; isso sinaliza uma diferença estatística, não sua causa.`,
                    recommendation: 'Confira o registro deste período e os dados de origem antes de tomar uma decisão operacional.',
                    calculation: `Mediana: ${formatChartValue(median, item.und)}; desvio absoluto mediano (MAD): ${formatChartValue(mad, item.und)}; limiar robusto: ${formatChartValue(threshold, item.und)}.`
                });
            }
        }
    });

    return analyses;
}

const INTELLIGENCE_CATEGORY_LABELS = {
    variation: 'Variação mensal',
    target: 'Meta',
    trend: 'Tendência',
    anomaly: 'Anomalia',
    freshness: 'Atualização',
    insufficient: 'Dados insuficientes'
};

function populateIntelligenceFilters() {
    const sectorSelect = document.getElementById('intelligenceSectorFilter');
    const indicatorSelect = document.getElementById('intelligenceIndicatorFilter');
    if (!sectorSelect || !indicatorSelect) return;

    const previousSector = sectorSelect.value || 'TODOS';
    const previousIndicator = indicatorSelect.value || 'TODOS';
    sectorSelect.replaceChildren(new Option('Todos os setores', 'TODOS'));
    [...new Set(currentData.map(item => item.setor).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .forEach(sector => sectorSelect.add(new Option(sector, sector)));
    if ([...sectorSelect.options].some(option => option.value === previousSector)) sectorSelect.value = previousSector;

    indicatorSelect.replaceChildren(new Option('Todos os indicadores', 'TODOS'));
    currentData.forEach((item, index) => {
        if (sectorSelect.value !== 'TODOS' && item.setor !== sectorSelect.value) return;
        indicatorSelect.add(new Option(item.indicador || `Indicador ${index + 1}`, String(index)));
    });
    if ([...indicatorSelect.options].some(option => option.value === previousIndicator)) indicatorSelect.value = previousIndicator;
}

function getIntelligencePeriodLabel(mode) {
    if (mode === 'last3') return 'Últimos 3 registros válidos por indicador';
    if (mode === 'last6') return 'Últimos 6 registros válidos por indicador';
    if (mode === 'all') return 'Todo o histórico disponível';
    const months = getSelectedDashboardMonthLabels();
    return months.length ? months.join(', ') : 'Nenhum mês selecionado no Dashboard';
}

function appendIntelligenceText(parent, tagName, text, className = '') {
    const element = document.createElement(tagName);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
}

async function renderIntelligenceDashboard() {
    const list = document.getElementById('intelligenceAnalysisList');
    const status = document.getElementById('intelligenceStatus');
    if (!list || !status) return;

    const renderRevision = ++intelligenceRenderRevision;
    status.className = 'rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-slate-300';
    status.textContent = 'Processando os indicadores e períodos disponíveis...';
    list.replaceChildren();
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (renderRevision !== intelligenceRenderRevision) return;

    try {
        populateIntelligenceFilters();
        const periodMode = document.getElementById('intelligencePeriodFilter')?.value || 'dashboard';
        const sector = document.getElementById('intelligenceSectorFilter')?.value || 'TODOS';
        const indicatorIndex = document.getElementById('intelligenceIndicatorFilter')?.value || 'TODOS';
        const generated = generateAutomaticAnalyses({ periodMode, sector, indicatorIndex });
        const severityFilter = document.getElementById('intelligenceSeverityFilter')?.value || 'TODOS';
        const categoryFilter = document.getElementById('intelligenceCategoryFilter')?.value || 'TODOS';
        const filtered = generated.filter(analysis => (severityFilter === 'TODOS' || analysis.severity === severityFilter)
            && (categoryFilter === 'TODOS' || analysis.category === categoryFilter));
        filtered.sort((a, b) => ({ CRITICO: 0, ATENCAO: 1, INFORMATIVO: 2 }[a.severity] - { CRITICO: 0, ATENCAO: 1, INFORMATIVO: 2 }[b.severity]));
        const visible = filtered.slice(0, intelligenceVisibleLimit);
        const loadMoreButton = document.getElementById('intelligenceLoadMore');
        if (loadMoreButton) loadMoreButton.classList.toggle('hidden', visible.length >= filtered.length);

        const counts = generated.reduce((result, analysis) => {
            result[analysis.severity] += 1;
            return result;
        }, { CRITICO: 0, ATENCAO: 0, INFORMATIVO: 0 });
        document.getElementById('intelligenceCriticalCount').textContent = counts.CRITICO;
        document.getElementById('intelligenceAttentionCount').textContent = counts.ATENCAO;
        document.getElementById('intelligenceInfoCount').textContent = counts.INFORMATIVO;
        document.getElementById('intelligencePeriodLabel').textContent = getIntelligencePeriodLabel(periodMode);
        document.getElementById('intelligenceUpdatedAt').textContent = new Date().toLocaleString('pt-BR');

        const configuredCandidates = currentData.filter(item => sector === 'TODOS' || item.setor === sector);
        const unconfiguredCount = configuredCandidates.filter(item => !getIntelligenceDirection(item)).length;
        status.className = 'rounded-xl border border-sky-500/20 bg-sky-500/5 p-4 text-xs leading-relaxed text-slate-300';
        status.textContent = `${visible.length} de ${filtered.length} análise(s) exibida(s) após os filtros (${generated.length} no conjunto selecionado). ${unconfiguredCount} indicador(es) ainda sem direção configurada; variações e tendências desses indicadores são somente descritivas. A competência mais recente pode receber atualizações posteriores.`;

        if (filtered.length === 0) {
            if (loadMoreButton) loadMoreButton.classList.add('hidden');
            status.className = 'rounded-xl border border-slate-700 bg-slate-800/40 p-5 text-sm text-slate-300';
            status.textContent = currentData.length === 0
                ? 'Não há indicadores carregados para analisar.'
                : 'Nenhuma análise corresponde aos filtros atuais. Amplie os filtros ou selecione outro período.';
            appendIntelligenceText(list, 'div', 'Nenhuma análise encontrada para esta combinação de filtros.', 'col-span-full rounded-xl border border-dashed border-slate-700 p-8 text-center text-sm text-slate-400');
            return;
        }

        const severityPresentation = {
            CRITICO: { label: 'Crítico', icon: 'fa-triangle-exclamation', className: 'intelligence-analysis-critical' },
            ATENCAO: { label: 'Atenção', icon: 'fa-circle-exclamation', className: 'intelligence-analysis-attention' },
            INFORMATIVO: { label: 'Informativo', icon: 'fa-circle-info', className: 'intelligence-analysis-info' }
        };

        visible.forEach(analysis => {
            const presentation = severityPresentation[analysis.severity];
            const card = document.createElement('article');
            card.className = `intelligence-analysis ${presentation.className} page-load-item`;
            const top = document.createElement('div');
            top.className = 'flex flex-wrap items-center justify-between gap-2';
            const badge = document.createElement('span');
            badge.className = 'inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide';
            badge.innerHTML = `<i class="fa-solid ${presentation.icon}" aria-hidden="true"></i>`;
            appendIntelligenceText(badge, 'span', presentation.label);
            top.appendChild(badge);
            appendIntelligenceText(top, 'span', INTELLIGENCE_CATEGORY_LABELS[analysis.category] || 'Análise', 'text-[10px] font-semibold text-slate-400');
            card.appendChild(top);

            appendIntelligenceText(card, 'h3', analysis.indicator, 'mt-3 text-sm font-bold text-white');
            appendIntelligenceText(card, 'p', analysis.title, 'mt-1 text-sm font-semibold text-slate-200');
            appendIntelligenceText(card, 'p', `${analysis.sector} · ${analysis.period}`, 'mt-1 text-[11px] text-slate-400');
            const observed=currentData[analysis.indicatorIndex];
            if(observed)appendIntelligenceText(card,'p',`Meta cadastrada atual: ${observed.meta===null||observed.meta===undefined||observed.meta===''?'não configurada':fmtVal(observed.meta,observed.und)}.`,'mt-2 text-xs text-slate-400');

            const details = document.createElement('details');
            details.className = 'mt-3 border-t border-slate-700/70 pt-3';
            appendIntelligenceText(details, 'summary', 'Ver resultado, interpretação e encaminhamento', 'cursor-pointer text-xs font-semibold text-amber-400');
            appendIntelligenceText(details,'p','Resultado observado: '+analysis.explanation,'mt-2 text-sm leading-relaxed text-slate-300');
            appendIntelligenceText(details, 'p', analysis.calculation, 'mt-2 text-[11px] leading-relaxed text-slate-400');
            appendIntelligenceText(details, 'p', `Encaminhamento: ${analysis.recommendation}`, 'mt-2 text-xs leading-relaxed text-slate-300');
            if (analysis.direction) appendIntelligenceText(details, 'p', `Direção configurada: ${INTELLIGENCE_DIRECTION_LABELS[analysis.direction]}.`, 'mt-2 text-[11px] text-slate-400');
            card.appendChild(details);

            if (Number.isInteger(analysis.indicatorIndex) && currentData[analysis.indicatorIndex]) {
                const inspectButton = document.createElement('button');
                inspectButton.type = 'button';
                inspectButton.className = 'mt-3 inline-flex items-center gap-2 text-xs font-semibold text-amber-400 transition hover:text-amber-300';
                inspectButton.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i> Inspecionar indicador';
                inspectButton.addEventListener('click', () => openDetailModal(analysis.indicatorIndex));
                card.appendChild(inspectButton);
            }
            list.appendChild(card);
        });
        initPXStyleAnimations(list);
    } catch (error) {
        console.error('Erro ao processar análises de indicadores:', error);
        status.className = 'rounded-xl border border-rose-500/30 bg-rose-500/5 p-5 text-sm text-rose-300';
        status.textContent = 'Não foi possível processar as análises. Confira os dados dos indicadores e tente atualizar novamente.';
        appendIntelligenceText(list, 'div', 'Erro ao processar os indicadores.', 'rounded-xl border border-rose-500/20 p-5 text-sm text-rose-300');
    }
}

// ============================================================================
// CENTRAL DE NOTIFICAÇÕES & ALERTAS OPERACIONAIS (MOTOR DETERMINÍSTICO)
// ============================================================================

let currentIntelligenceSubtab = 'alerts';
const ALERT_READ_STORAGE_KEY = 'dgranel_alerts_read_v2';
const alertReadStorageKey = () => ALERT_READ_STORAGE_KEY + '.' + (currentSession?.user?.id ?? 'local');

function getReadAlertIds() {
    try {
        const stored = localStorage.getItem(alertReadStorageKey());
        return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
        return new Set();
    }
}

function saveReadAlertIds(readSet) {
    try {
        localStorage.setItem(alertReadStorageKey(), JSON.stringify([...readSet]));
    } catch (err) {
        console.warn('Falha ao persistir estado de leitura no localStorage:', err);
    }
}

function computeAlertFingerprint(indicatorKey, category, competency) {
    return encodeURIComponent(JSON.stringify([indicatorKey, category, competency])).replaceAll("'", '%27');
}

/**
 * Constrói a mensagem padronizada, profissional e objetiva para o alerta.
 */
function buildStandardAlertMessage(category, severity, indicatorName, competency, details = {}) {
    const name = indicatorName || 'Indicador';
    const comp = competency || 'competência recente';

    if (category === 'target') {
        if (severity === 'CRITICO') {
            return `ALERTA CRÍTICO: O indicador ${name} apresentou resultado desfavorável em ${comp}, ultrapassando significativamente a meta estabelecida. A situação exige atenção imediata da equipe de Segurança Viária e avaliação de medidas corretivas.`;
        }
        if (severity === 'ATENCAO') {
            return `ATENÇÃO: O indicador ${name} não atingiu a meta planejada na competência ${comp}. Recomenda-se acompanhamento e alinhamento com a operação.`;
        }
        return `RESULTADO POSITIVO: O indicador ${name} atingiu a meta estabelecida para a competência ${comp}. Recomenda-se manter o acompanhamento operacional.`;
    }

    if (category === 'trend') {
        if (severity === 'CRITICO' || severity === 'ATENCAO') {
            return `ATENÇÃO: O indicador ${name} apresenta uma tendência contínua de piora nas últimas competências avaliadas (${comp}). Recomenda-se investigar os fatores operacionais e adotar medidas preventivas.`;
        }
        return `ACOMPANHAMENTO: O indicador ${name} apresenta estabilidade ou comportamento consistente nas últimas competências (${comp}).`;
    }

    if (category === 'variation') {
        if (severity === 'CRITICO') {
            return `ALERTA CRÍTICO: O indicador ${name} registrou uma variação desfavorável acentuada na passagem para ${comp}. Necessário averiguar as ocorrências do período.`;
        }
        if (severity === 'ATENCAO') {
            return `ATENÇÃO: O indicador ${name} apresentou piora em relação à competência anterior (${comp}). Recomenda-se monitorar as próximas competências.`;
        }
        return `RESULTADO POSITIVO: O indicador ${name} apresentou evolução favorável em relação à competência anterior (${comp}). Recomenda-se manter as boas práticas.`;
    }

    if (category === 'anomaly') {
        return `ATENÇÃO: Foi identificada uma variação atípica estatística no indicador ${name} na competência ${comp}, distanciando-se do padrão histórico mediano. Recomenda-se conferência dos dados registrados.`;
    }

    if (category === 'freshness') {
        return `ATENÇÃO: O indicador ${name} está sem registros de atualização recentes há mais de 45 dias. Recomenda-se verificar se há novas informações da frota para lançamento.`;
    }

    return `INFORMATIVO: O indicador ${name} possui registros a serem acompanhados na competência ${comp}.`;
}

/**
 * Gera a lista de notificações operacionais unificando regras analíticas determinísticas.
 */
function generateDeterministicAlerts() {
    if (unresolvedCalendar) return [];
    const allowed = new Set(getSelectedDashboardMonthLabels());
    const rawAnalyses = generateAutomaticAnalyses().filter(analysis => analysis.category === 'freshness');
    currentData.forEach((item, index) => {
        for (const point of getIntelligencePoints(item, 'all')) {
            if (!allowed.has(point.month)) continue;
            rawAnalyses.push(...generateAutomaticAnalyses({ periodMode: 'all', indicatorIndex: index, end: point.index, freshness: false }));
        }
    });
    const readSet = getReadAlertIds();
    return rawAnalyses.filter(analysis => analysis.category !== 'insufficient' && analysis.competency !== null).map(analysis => {
        const { category, severity, competency, indicator, sector } = analysis;
        const id = computeAlertFingerprint(analysis.indicatorId, category, competency);
        const readKey = JSON.stringify(category === 'freshness' ? [id, severity, analysis.lastUpdated]
            : [id, severity, analysis.current, analysis.previous, analysis.calculation]);
        return {
            id, readKey, indicator, sector, competency, category, severity,
            title: analysis.title,
            message: buildStandardAlertMessage(category, severity, indicator, competency),
            technicalExplanation: analysis.explanation,
            calculation: analysis.calculation,
            recommendation: analysis.recommendation,
            indicatorIndex: analysis.indicatorIndex,
            isRead: readSet.has(readKey),
            detectedAt: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })
        };
    });
}

function switchIntelligenceSubtab(subtabName) {
    const previous = currentIntelligenceSubtab;
    currentIntelligenceSubtab = subtabName;

    // Atualiza botões
    ['alerts', 'analyses', 'pilot'].forEach(tab => {
        const btn = document.getElementById(`subtab-btn-${tab}`);
        const content = document.getElementById(`subtab-content-${tab}`);
        const isActive = tab === subtabName;

        if (btn) {
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', String(isActive));
            btn.classList.toggle('border-amber-500/30', isActive);
            btn.classList.toggle('bg-amber-500/15', isActive);
            btn.classList.toggle('text-white', isActive);
            btn.classList.toggle('border-slate-700', !isActive);
            btn.classList.toggle('bg-slate-800/60', !isActive);
            btn.classList.toggle('text-slate-300', !isActive);
        }
        if (content) {
            content.classList.toggle('hidden', !isActive);
        }
    });

    if (subtabName === 'alerts') {
        renderAlertsList();
    } else if (subtabName === 'analyses') {
        renderIntelligenceDashboard();
    }
    if (previous !== subtabName) {
        window.DGranelMotion?.panelChanged(
            document.getElementById(`subtab-content-${previous}`),
            document.getElementById(`subtab-content-${subtabName}`)
        );
    }
}

function toggleAlertReadState(alertId) {
    const restoreFocus=document.activeElement?.closest('[data-alert-id]')?.dataset.alertId===alertId;
    const readSet = getReadAlertIds();
    const alert = generateDeterministicAlerts().find(item => item.id === alertId);
    if (!alert) return;
    if (readSet.has(alert.readKey)) readSet.delete(alert.readKey);
    else readSet.add(alert.readKey);
    saveReadAlertIds(readSet);
    window.DGranelMotion?.retireAlert(alertId);
    renderAlertsList();
    if(restoreFocus)document.querySelector('#alertsContainer button')?.focus();
}

function markAllAlertsAsRead() {
    const alerts = generateDeterministicAlerts();
    const readSet = getReadAlertIds();
    alerts.forEach(alert => readSet.add(alert.readKey));
    saveReadAlertIds(readSet);
    renderAlertsList();
    showAlert('Notificações atualizadas', 'Todos os alertas vigentes foram marcados como lidos.', 'success');
}

function resetAlertsReadState() {
    try {
        localStorage.removeItem(alertReadStorageKey());
        renderAlertsList();
        showAlert('Histórico restaurado', 'O status de leitura de todas as notificações foi redefinido.', 'info');
    } catch (err) {
        console.error('Falha ao limpar leituras:', err);
    }
}

function filterAlertsBySeverityQuick(severity) {
    const select = document.getElementById('alertFilterSeverity');
    if (select) {
        select.value = select.value === severity ? 'TODOS' : severity;
        renderAlertsList();
    }
}

function populateAlertSectorsFilter() {
    const sectorFilter = document.getElementById('alertFilterSector');
    if (!sectorFilter) return;

    const currentVal = sectorFilter.value || 'TODOS';
    sectorFilter.replaceChildren(new Option('Todos os Setores', 'TODOS'));
    [...new Set(currentData.map(item => item.setor).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .forEach(sec => sectorFilter.add(new Option(sec, sec)));

    if ([...sectorFilter.options].some(opt => opt.value === currentVal)) {
        sectorFilter.value = currentVal;
    }
}

function refreshPeriodAlerts() {
    if (currentIntelligenceSubtab === 'alerts' && !document.getElementById('view-intelligence')?.classList.contains('hidden')) renderAlertsList();
    else updateHeaderAlertsBadge();
}

function updateHeaderAlertsBadge(explicitCount = null) {
    const badge = document.getElementById('headerAlertsBadge');
    if (!badge) return;

    let unreadCount = explicitCount;
    if (unreadCount === null) {
        const alerts = generateDeterministicAlerts();
        unreadCount = alerts.filter(a => !a.isRead).length;
    }

    if (unreadCount > 0) {
        badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
}

function navigateToAlerts() {
    switchTab('intelligence');
    switchIntelligenceSubtab('alerts');
    const container = document.getElementById('alertsContainer') || document.getElementById('subtab-content-alerts');
    if (container) {
        container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}

function renderAlertsList() {
    if(window.DGranelUX?.renderAlerts){window.DGranelUX.renderAlerts();return;}
    const container = document.getElementById('alertsContainer');
    if (!container) return;

    populateAlertSectorsFilter();
    const allAlerts = generateDeterministicAlerts();

    // Contadores gerais (baseados no estado real da base)
    const counts = allAlerts.reduce((acc, a) => {
        acc[a.severity] = (acc[a.severity] || 0) + 1;
        if (!a.isRead) acc.unreadTotal += 1;
        return acc;
    }, { CRITICO: 0, ATENCAO: 0, INFORMATIVO: 0, unreadTotal: 0 });

    updateHeaderAlertsBadge(counts.unreadTotal);

    const elCrit = document.getElementById('alertsCountCritical');
    const elAtt = document.getElementById('alertsCountAttention');
    const elInfo = document.getElementById('alertsCountInfo');
    const badgeUnread = document.getElementById('subtabAlertsBadge');

    if (elCrit) elCrit.textContent = counts.CRITICO;
    if (elAtt) elAtt.textContent = counts.ATENCAO;
    if (elInfo) elInfo.textContent = counts.INFORMATIVO;
    if (badgeUnread) {
        badgeUnread.textContent = counts.unreadTotal;
        badgeUnread.className = counts.unreadTotal > 0
            ? 'ml-1 rounded-full bg-rose-500/20 border border-rose-500/30 px-2 py-0.5 text-[10px] font-extrabold text-rose-300 animate-pulse'
            : 'ml-1 rounded-full bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-400';
    }

    // Aplicação dos filtros do usuário
    const viewMode = document.getElementById('alertFilterView')?.value || 'unread';
    const severityFilter = document.getElementById('alertFilterSeverity')?.value || 'TODOS';
    const sectorFilter = document.getElementById('alertFilterSector')?.value || 'TODOS';

    const filtered = allAlerts.filter(alert => {
        if (viewMode === 'unread' && alert.isRead) return false;
        if (viewMode === 'read' && !alert.isRead) return false;
        if (severityFilter !== 'TODOS' && alert.severity !== severityFilter) return false;
        if (sectorFilter !== 'TODOS' && alert.sector !== sectorFilter) return false;
        return true;
    });

    // Ordenação: CRITICO primeiro, depois ATENCAO, depois INFORMATIVO
    const severityOrder = { CRITICO: 0, ATENCAO: 1, INFORMATIVO: 2 };
    filtered.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

    const counterSpan = document.getElementById('alertFilteredCount');
    if (counterSpan) counterSpan.textContent = filtered.length;

    container.replaceChildren();

    if (filtered.length === 0) {
        const emptyMsg = document.createElement('div');
        emptyMsg.className = 'glass-card rounded-2xl p-8 text-center border border-dashed border-slate-700 text-slate-400 space-y-2';
        emptyMsg.innerHTML = `
            <div class="text-2xl text-emerald-400 mb-1"><i class="fa-solid fa-circle-check"></i></div>
            <div class="text-sm font-bold text-white">Nenhuma notificação correspondente encontrada</div>
            <p class="text-xs text-slate-400 max-w-md mx-auto">
                ${viewMode === 'unread' ? 'Parabéns! Todos os alertas deste recorte foram lidos ou não há condições ativas de risco.' : 'Nenhum alerta localizado com os filtros selecionados.'}
            </p>
        `;
        container.appendChild(emptyMsg);
        return;
    }

    const badgeConfig = {
        CRITICO: { label: 'CRÍTICO', icon: 'fa-triangle-exclamation', bg: 'bg-rose-500/10 text-rose-400 border-rose-500/30', cardBorder: 'alert-card-critical' },
        ATENCAO: { label: 'ATENÇÃO', icon: 'fa-circle-exclamation', bg: 'bg-amber-500/10 text-amber-400 border-amber-500/30', cardBorder: 'alert-card-attention' },
        INFORMATIVO: { label: 'INFORMATIVO', icon: 'fa-circle-info', bg: 'bg-sky-500/10 text-sky-400 border-sky-500/30', cardBorder: 'alert-card-info' }
    };

    filtered.forEach(alert => {
        const conf = badgeConfig[alert.severity] || badgeConfig.INFORMATIVO;
        const card = document.createElement('article');
        card.className = `alert-card ${conf.cardBorder} ${alert.isRead ? 'is-read' : ''} space-y-3`;
        card.dataset.alertId=alert.id;

        card.innerHTML = `
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                <div class="flex items-center gap-2">
                    <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase border ${conf.bg}">
                        <i class="fa-solid ${conf.icon}"></i> ${conf.label}
                    </span>
                    <span class="text-[11px] font-bold text-slate-300">
                        ${escapeHtml(alert.sector)}
                    </span>
                    <span class="text-slate-600">·</span>
                    <span class="text-[11px] text-amber-400 font-semibold">
                        Competência: ${escapeHtml(alert.competency)}
                    </span>
                </div>
                <div class="flex items-center gap-2 text-xs">
                    <span class="text-[11px] text-slate-400"><i class="fa-regular fa-clock"></i> ${escapeHtml(alert.detectedAt)}</span>
                    <button type="button" onclick="toggleAlertReadState('${escapeHtml(alert.id)}')" title="${alert.isRead ? 'Marcar como não lido' : 'Marcar como lido e arquivar'}" class="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-800 text-[11px] font-semibold text-slate-300 transition hover:bg-slate-700 hover:text-white">
                        <i class="fa-solid ${alert.isRead ? 'fa-envelope-open text-slate-400' : 'fa-check text-emerald-400'}"></i>
                        <span>${alert.isRead ? 'Lido' : 'Marcar lido'}</span>
                    </button>
                </div>
            </div>

            <div>
                <h4 class="text-sm font-bold text-white mb-1.5 flex items-center justify-between">
                    <span>${escapeHtml(alert.indicator)}</span>
                    <span class="text-[11px] font-normal text-slate-400">${escapeHtml(alert.title)}</span>
                </h4>
                <p class="text-xs leading-relaxed text-slate-200 font-medium bg-[#0A1329]/50 border border-slate-800 p-3 rounded-xl">
                    ${escapeHtml(alert.message)}
                </p>
            </div>

            <details class="text-xs text-slate-400 border-t border-slate-800/60 pt-2">
                <summary class="cursor-pointer font-semibold text-amber-400 hover:text-amber-300 inline-flex items-center gap-1.5">
                    <i class="fa-solid fa-circle-nodes text-[11px]"></i> Ver diagnóstico técnico e recomendação
                </summary>
                <div class="mt-2.5 space-y-2 p-3 rounded-xl bg-slate-900/60 border border-slate-800/80 text-[11px] leading-relaxed">
                    <p><strong class="text-slate-300">Explicação:</strong> ${escapeHtml(alert.technicalExplanation)}</p>
                    <p><strong class="text-slate-300">Cálculo Base:</strong> ${escapeHtml(alert.calculation)}</p>
                    <p><strong class="text-amber-400">Ação Sugerida:</strong> ${escapeHtml(alert.recommendation)}</p>
                    ${Number.isInteger(alert.indicatorIndex) && currentData[alert.indicatorIndex] ? `
                        <div class="pt-1">
                            <button type="button" onclick="openDetailModal(${alert.indicatorIndex})" class="text-xs font-bold text-amber-400 hover:text-amber-300 inline-flex items-center gap-1">
                                <i class="fa-solid fa-arrow-up-right-from-square"></i> Inspecionar histórico do indicador no painel
                            </button>
                        </div>
                    ` : ''}
                </div>
            </details>
        `;

        container.appendChild(card);
    });
}

// CÁLCULOS ANALÍTICOS DINÂMICOS
function calcMetrics(item) {
    const monthly = getDashboardChartData(item);
    const valid = monthly.values.filter(v => v !== null && v !== undefined && !isNaN(v));
    if (valid.length === 0) return { avg: null, min: null, max: null, last: null, lastMonth: '-', status: 'N/A', diff: 0 };
    
    const sum = valid.reduce((a, b) => a + b, 0);
    const avg = sum / valid.length;
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    
    const lastObj = getLastValid(monthly.values, monthly.labels);
    const last = lastObj.val;
    const first = valid[0] ?? last;
    const diff = (last !== null && first !== null) ? last - first : 0;
    const meta = item.meta === null || item.meta === undefined || item.meta === '' ? NaN : Number(item.meta);
    const direction = getIntelligenceDirection(item);
    const status = compareIndicatorTarget(last, Number.isFinite(meta) ? meta : null, direction);

    return { avg, min, max, last, lastMonth: lastObj.month, status, diff };
}

function compareIndicatorTarget(value, target, direction) {
    if (value == null || target == null || !direction || direction === 'neutro') return 'N/A';
    return (direction === 'menor_melhor' ? value <= target : value >= target) ? 'OK' : 'ACOMPANHAR';
}

function fmtVal(val, unit = '') {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
    const numeric = Number(val);
    const minDecimals = unit === 'R$' ? 2 : Number.isInteger(numeric) ? 0 : 2;
    const formatted = numeric.toLocaleString('pt-BR', {
        minimumFractionDigits: minDecimals,
        maximumFractionDigits: 2
    });
    if (unit === 'R$') return `R$ ${formatted}`;
    if (unit === '%') return `${formatted}%`;
    return formatted;
}

function hasIndicatorTarget(item) {
    if (!item || item.meta === null || item.meta === undefined || item.meta === '') return false;
    const numeric = Number(item.meta);
    return Number.isFinite(numeric) && !(numeric === 0 && item.metaZeroConfirmada !== true);
}

// RENDERIZAÇÃO DOS KPIS D'GRANEL
function renderKPIs() {
    const kpiContainer = document.getElementById('kpiContainer');
    if (!kpiContainer) return;
    kpiContainer.innerHTML = '';

    document.getElementById('kpiTotalCount')?.replaceChildren(String(currentData.length));
    document.getElementById('kpiMonthsCount')?.replaceChildren(String(getSelectedDashboardMonthLabels().length));

    kpiCards.filter(card => !card.deleted).forEach(c => {
        if (!dashboardHasWidget('kpi', c.id)) return;
        const indicator = currentData[indicatorIndex(c, 'indicator')] || { valores: [] };
        const monthly = getDashboardChartData(indicator);
        const last = getLastValid(monthly.values, monthly.labels);
        const unit = c.unit || indicator.und || '';
        const tone = ['emerald', 'amber', 'rose', 'sky', 'violet'].includes(c.color) ? c.color : 'sky';
        const emojiDisplay = escapeHtml(c.emoji || '📊');
        const el = document.createElement('div');
        el.className = 'glass-card kpi-card page-load-item';
        const previous = getPreviousCalendarValue(indicator, last.month);
        const delta = last.val !== null && previous !== null && previous !== undefined && Number.isFinite(Number(previous)) ? Number(last.val) - Number(previous) : null;
        const direction = getIntelligenceDirection(indicator);
        const favorable = direction === 'maior_melhor' ? delta > 0 : delta < 0;
        const directional = direction === 'maior_melhor' || direction === 'menor_melhor';
        const deltaState = Number.isFinite(delta) && delta !== 0 && directional ? (favorable ? 'favorable' : 'unfavorable') : 'neutral';
        const deltaText = Number.isFinite(delta) ? `${delta > 0 ? '+' : ''}${fmtVal(delta, unit === '%' ? '' : unit)}${unit === '%' ? ' p.p.' : ''}` : 'Sem comparação mensal';
        const deltaArrow = delta > 0 ? '↑' : delta < 0 ? '↓' : '→';
        const valueMarkup = last.val !== null && last.val !== undefined && Number.isFinite(Number(last.val))
            ? `<span data-count-to="${Number(last.val)}" data-count-unit="${unit === '%' ? '%' : ''}">${fmtVal(last.val,unit === '%' ? '%' : '')}</span>`
            : '-';
        el.innerHTML = `
            <div class="flex items-start justify-between">
                <div>
                    <span class="kpi-label">${escapeHtml(c.title)}</span>
                    <div class="kpi-value">${valueMarkup}${unit && unit !== '%' && valueMarkup !== '-' ? ` ${escapeHtml(unit)}` : ''}</div>
                </div>
                <span class="kpi-symbol" data-tone="${tone}" aria-hidden="true">${emojiDisplay}</span>
            </div>
            <p class="kpi-monthly"><span class="kpi-delta" data-state="${deltaState}">${Number.isFinite(delta) ? `<span aria-hidden="true">${deltaArrow}</span> ` : ''}${escapeHtml(deltaText)}</span>${Number.isFinite(delta) ? ` <span>vs. ${escapeHtml(monthly.labels[last.idx - 1])}</span>` : ''}</p>
            <div class="kpi-meta">
                <span class="text-slate-400">Último: ${escapeHtml(last.month)}</span>
                ${hasIndicatorTarget(indicator) ? `<span class="text-slate-300">Meta: ${fmtVal(indicator.meta, unit === '%' ? '%' : '')}${unit && unit !== '%' ? ` ${escapeHtml(unit)}` : ''}</span>` : ''}
            </div>
            <div class="kpi-actions">
                <button type="button" onclick="openKpiModal(${escapeHtml(JSON.stringify(c.id))})" title="Editar KPI" aria-label="Editar KPI" class="visual-button-ghost"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
                <button type="button" onclick="deleteKpi(${escapeHtml(JSON.stringify(c.id))})" title="Excluir KPI" aria-label="Excluir KPI" class="visual-button-ghost"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </div>
        `;
        const directionInfo = document.createElement('p');
        directionInfo.className = 'v3-help';
        directionInfo.textContent = `Direção: ${INTELLIGENCE_DIRECTION_LABELS[direction] || 'não definida'}`;
        el.appendChild(directionInfo);
        kpiContainer.appendChild(el);
    });
    initPXStyleAnimations(kpiContainer);
}

function populateKpiIndicators(selectedIndex = null) {
    const select = document.getElementById('kpiConfigIndicator');
    select.innerHTML = '';
    currentData.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = index;
        option.textContent = `[${item.setor}] ${item.indicador}`;
        option.selected = String(index) === String(selectedIndex);
        select.appendChild(option);
    });
}

function getKpiConfig(kpiId) {
    const defaults = {
        kpi1: { title: '% CRLV Liberados', indicator: currentData.findIndex(item => item.indicador.includes('% CRLV LIBERADOS')), unit: '%', color: 'emerald', icon: 'fa-file-check', badge: 'Regularização OK' },
        kpi2: { title: 'Score do Motorista', indicator: currentData.findIndex(item => item.indicador.includes('SCORE')), unit: 'pts', color: 'amber', icon: 'fa-star', badge: 'Em Elevação' },
        kpi3: { title: 'Excesso de Velocidade', indicator: currentData.findIndex(item => item.indicador.includes('velocidade permitida')), unit: '', color: 'rose', icon: 'fa-gauge-high', badge: 'Risco Operacional' },
        kpi4: { title: 'Multas Cobradas', indicator: currentData.findIndex(item => item.indicador.includes('Multas Cobradas Motoristas')), unit: '', color: 'amber', icon: 'fa-receipt', badge: 'Atenção Elevada' }
    };
    return { ...(defaults[kpiId] || {}), ...(kpiCards.find(card => card.id === kpiId) || {}) };
}

function openKpiModal(kpiId = null) {
    const config = kpiId ? getKpiConfig(kpiId) : { id: `kpi_${Date.now()}`, title: '', indicator: 0, unit: '', color: 'sky', emoji: '📊', icon: 'fa-chart-simple', badge: 'Personalizado' };
    document.getElementById('kpiConfigId').value = config.id;
    document.getElementById('kpiConfigTitle').value = config.title;
    document.getElementById('kpiConfigEmoji').value = config.emoji || '📊';
    document.getElementById('kpiConfigUnit').value = config.unit || '';
    document.getElementById('kpiConfigColor').value = config.color || 'sky';
    populateKpiIndicators(indicatorIndex(config, 'indicator'));
    document.getElementById('modalKpiHeading').innerHTML = kpiId
        ? '<i class="fa-solid fa-pen-to-square text-amber-400"></i> Editar Balão'
        : '<i class="fa-solid fa-chart-simple text-amber-400"></i> Criar Balão';
    document.getElementById('modalKpiConfig').classList.remove('hidden');
}

function saveKpiConfig(event) {
    event.preventDefault();
    const id = document.getElementById('kpiConfigId').value;
    const emojiInput = document.getElementById('kpiConfigEmoji').value.trim();
    const config = {
        id,
        title: document.getElementById('kpiConfigTitle').value,
        indicator: parseInt(document.getElementById('kpiConfigIndicator').value),
        indicatorId: currentData[Number(document.getElementById('kpiConfigIndicator').value)]?.id ?? null,
        emoji: emojiInput || '📊',
        unit: document.getElementById('kpiConfigUnit').value,
        color: document.getElementById('kpiConfigColor').value,
        icon: id === 'kpi1' ? 'fa-file-check' : id === 'kpi2' ? 'fa-star' : id === 'kpi3' ? 'fa-gauge-high' : id === 'kpi4' ? 'fa-receipt' : 'fa-chart-simple',
        badge: id.startsWith('kpi_') ? 'Personalizado' : getKpiConfig(id).badge
    };
    const index = kpiCards.findIndex(card => card.id === id);
    if (index >= 0) kpiCards[index] = config;
    else kpiCards.push(config);
    const dashboard = getActiveDashboard();
    if (!dashboard.widgets.some(widget => widget.type === 'kpi' && widget.ref === id)) {
        dashboard.widgets.push({ id: `widget_${id}`, type: 'kpi', ref: id });
    }
    saveKpis();
    saveDashboards();
    closeModal('modalKpiConfig');
    renderDashboardTabs();
    renderKPIs();
}

function deleteKpi(kpiId) {
    fireThemedAlert({
        title: 'Excluir Indicador?',
        text: 'Este balão será removido do dashboard. Esta ação não pode ser desfeita.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#f43f5e',
        cancelButtonColor: '#1e293b',
        confirmButtonText: '<i class="fa-solid fa-trash"></i> Sim, excluir',
        cancelButtonText: 'Cancelar',
        background: '#111C38',
        color: '#f8fafc'
    }).then(result => {
        if (!result.isConfirmed) return;

        const defaultKpi = ['kpi1', 'kpi2', 'kpi3', 'kpi4'].includes(kpiId);
        if (defaultKpi) {
            const existing = getKpiConfig(kpiId);
            const index = kpiCards.findIndex(card => card.id === kpiId);
            const deleted = { ...existing, id: kpiId, deleted: true };
            if (index >= 0) kpiCards[index] = deleted;
            else kpiCards.push(deleted);
        } else {
            kpiCards = kpiCards.filter(card => card.id !== kpiId);
        }
        getActiveDashboard().widgets = getActiveDashboard().widgets.filter(widget => !(widget.type === 'kpi' && widget.ref === kpiId));
        saveKpis();
        saveDashboards();
        renderDashboardTabs();
        renderKPIs();

        fireThemedAlert({
            title: 'Indicador excluído!',
            text: 'O balão foi removido do dashboard.',
            icon: 'success',
            background: '#111C38',
            color: '#f8fafc',
            confirmButtonColor: '#EAB308'
        });
    });
}

// RENDERIZAÇÃO DOS GRÁFICOS PADRÃO
function renderCharts() {
    if (document.getElementById('view-dashboard')?.classList.contains('hidden')) return;
    renderConfiguredDefaultCharts();
    window.DGranelChartLayout?.refresh();
}

// ================= SISTEMA DE GRÁFICOS PERSONALIZADOS =================
function openChartModal(chartId = null) {
    if (!chartId) editingDefaultChartId = null;
    populateChartConfigDropdowns();

    const spanField = document.getElementById('chartConfigSpan');
    spanField.querySelector('[data-current-layout-width]')?.remove();
    if (chartId) {
        const chartObj = customCharts.find(c => c.id === chartId);
        if (!chartObj) return;
        document.getElementById('modalChartHeading').innerHTML = '<i class="fa-solid fa-pen-to-square text-amber-400"></i> Editar Gráfico';
        document.getElementById('chartConfigId').value = chartObj.id;
        document.getElementById('chartConfigTitle').value = chartObj.title;
        document.getElementById('chartConfigDesc').value = chartObj.desc || '';
        document.getElementById('chartConfigType').value = chartObj.type;
        const key = editingDefaultChartId || `canvas_${chartId}`;
        const baseSpan = normalizeChartSpan(chartObj.span);
        spanField.dataset.baseWidth = baseSpan;
        const panelWidth = getActiveDashboard()?.chartLayout?.[key]?.w;
        if (Number.isFinite(panelWidth) && panelWidth >= 3 && panelWidth <= 12 && !Number.isInteger(panelWidth)) {
            const option = new Option(`${(panelWidth / 12 * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}% (layout atual)`, panelWidth);
            option.dataset.currentLayoutWidth = '';
            spanField.add(option);
            spanField.value = String(panelWidth);
        } else {
            spanField.value = normalizeChartSpan(panelWidth, baseSpan);
        }
        for (const field of chartIndicatorFields) {
            const index = indicatorIndex(chartObj, field);
            document.getElementById('chartConfigInd' + field.at(-1)).value = index >= 0 ? String(index) : '';
        }
        document.querySelector(`input[name="chartAxisMode"][value="${chartObj.axisMode || 'single'}"]`).checked = true;
    } else {
        document.getElementById('modalChartHeading').innerHTML = '<i class="fa-solid fa-chart-line text-amber-400"></i> Criar Gráfico Personalizado';
        document.getElementById('chartConfigId').value = '';
        document.getElementById('chartConfigTitle').value = '';
        document.getElementById('chartConfigDesc').value = '';
        document.getElementById('chartConfigType').value = 'line';
        spanField.dataset.baseWidth = '6';
        spanField.value = '6';
        document.getElementById('chartConfigInd1').selectedIndex = 0;
        document.getElementById('chartConfigInd2').value = '';
        document.getElementById('chartConfigInd3').value = '';
        document.getElementById('chartConfigInd4').value = '';
        document.querySelector('input[name="chartAxisMode"][value="single"]').checked = true;
    }

    spanField.dataset.initialWidth = spanField.value;
    const typeField=document.getElementById('chartConfigType');
    typeField.querySelector('[value="polarArea"]').hidden=typeField.value!=='polarArea';
    document.getElementById('modalChartConfig').classList.remove('hidden');
    updateChartConfigPreview();
}

function readChartConfigSelection() {
    const form = document.getElementById('chartConfigForm');
    const type = document.getElementById('chartConfigType').value;
    const indexes = [1,2,3,4].map(n=>{
        const value=document.getElementById('chartConfigInd'+n).value;
        return value===''?null:Number(value);
    });
    const items = indexes.filter(index=>index!==null).map(index=>currentData[index]).filter(Boolean);
    const shared = items.length < 2 || (DashboardCharts.unit(items[0]) && items.every(item=>DashboardCharts.unit(item).toLowerCase()===DashboardCharts.unit(items[0]).toLowerCase()));
    const axisMode = form.querySelector('input[name="chartAxisMode"]:checked')?.value || 'single';
    const count = items.length;
    let error = '';
    const selected = indexes.filter(i=>i!==null);
    if (!count || indexes[0]===null) error = 'Escolha o indicador principal.';
    else if (new Set(selected).size!==selected.length) error = 'Selecione cada indicador uma vez.';
    else if (type==='doughnut' && (count!==1 || DashboardCharts.unit(items[0])!=='%')) error = 'Escolha um único indicador percentual para usar a rosca.';
    else if (type==='area' && count!==1) error = 'Escolha uma única série para usar área preenchida.';
    else if ((type==='rank'||type==='radar') && (!shared || count<(type==='rank'?2:3))) error = 'Escolha indicadores distintos com a mesma unidade para este tipo de gráfico.';
    return {config:{type,axisMode,ind1:indexes[0],ind2:indexes[1],ind3:indexes[2],ind4:indexes[3]},error};
}

function updateChartConfigPreview() {
    const {config,error} = readChartConfigSelection();
    const model = buildDashboardChart(config);
    document.getElementById('chartTypeGuide').textContent=DashboardCharts.guidance[config.type]||'';
    document.getElementById('chartScaleFields').hidden=!['line','bar','horizontalBar','area'].includes(config.type);
    document.getElementById('chartConfigMessage').textContent=error;
    document.getElementById('chartConfigForm').querySelector('[type="submit"]').disabled=Boolean(error);
    chartConfigPreview?.destroy();
    chartConfigPreview=renderDashboardChart(document.getElementById('chartConfigPreview'),model,'Prévia do gráfico');
}

document.addEventListener('DOMContentLoaded',()=>{
    document.getElementById('chartConfigForm').addEventListener('change',event=>{
        if(event.target.matches('#chartConfigType,[id^="chartConfigInd"],[name="chartAxisMode"]'))updateChartConfigPreview();
    });
});

function populateChartConfigDropdowns() {
    const select1 = document.getElementById('chartConfigInd1');
    const select2 = document.getElementById('chartConfigInd2');
    const select3 = document.getElementById('chartConfigInd3');
    const select4 = document.getElementById('chartConfigInd4');

    select1.innerHTML = '';
    select2.innerHTML = '<option value="">Nenhum (Gráfico Único)</option>';
    select3.innerHTML = '<option value="">Nenhum</option>';
    select4.innerHTML = '<option value="">Nenhum</option>';

    currentData.forEach((item, index) => {
        const opt1 = document.createElement('option');
        opt1.value = index;
        opt1.textContent = `[${item.setor}] ${item.indicador} · ${DashboardCharts.unit(item)||'unidade não informada'}`;
        select1.appendChild(opt1);

        const opt2 = document.createElement('option');
        opt2.value = index;
        opt2.textContent = opt1.textContent;
        select2.appendChild(opt2);
        select3.appendChild(opt2.cloneNode(true));
        select4.appendChild(opt2.cloneNode(true));
    });
}

function saveCustomChart(e) {
    e.preventDefault();
    const {config,error}=readChartConfigSelection();
    if(error){updateChartConfigPreview();document.getElementById('chartConfigMessage').scrollIntoView({block:'nearest'});return;}
    const dashboard=getActiveDashboard();
    if(!editingDefaultChartId&&!dashboard){
        document.getElementById('chartConfigMessage').textContent='Abra um painel antes de salvar o gráfico.';
        return;
    }

    const id = document.getElementById('chartConfigId').value || 'chart_' + Date.now();
    const title = document.getElementById('chartConfigTitle').value;
    const desc = document.getElementById('chartConfigDesc').value;
    const spanField = document.getElementById('chartConfigSpan');
    const selectedSpan = normalizeChartSpan(spanField.value);
    const widthChanged = spanField.value !== spanField.dataset.initialWidth && !spanField.selectedOptions[0]?.hasAttribute('data-current-layout-width');
    const layoutKey = editingDefaultChartId || `canvas_${id}`;
    const changeBaseWidth = widthChanged && !getActiveDashboard()?.chartLayout?.[layoutKey];
    const span = String(changeBaseWidth ? selectedSpan : normalizeChartSpan(spanField.dataset.baseWidth));
    const chartObject = useStableReferences({ id, title, desc, span, ...config }, chartIndicatorFields);

    if (widthChanged) window.DGranelChartLayout?.setWidth(layoutKey, selectedSpan);
    if (editingDefaultChartId) {
        const previousSpan = defaultChartConfigs[editingDefaultChartId]?.layoutSpan;
        defaultChartConfigs[editingDefaultChartId] = {
            ...chartObject, layoutSpan: changeBaseWidth ? selectedSpan : previousSpan, deleted: false,
        };
        markStateDirty();
        editingDefaultChartId = null;
        closeModal('modalChartConfig');
        renderCharts();
        return;
    }

    const existingIdx = customCharts.findIndex(c => c.id === id);
    if (existingIdx !== -1) {
        customCharts[existingIdx] = chartObject;
    } else {
        customCharts.push(chartObject);
    }

    if (!dashboard.widgets.some(widget => widget.type === 'custom-chart' && widget.ref === id)) {
        dashboard.widgets.push({ id: `widget_${id}`, type: 'custom-chart', ref: id });
    }

    saveCustomChartsStorage();
    saveDashboards();
    closeModal('modalChartConfig');
    renderDashboardTabs();
    renderDynamicCharts();
}

async function deleteCustomChart(chartId) {
    const chart = customCharts.find(c => c.id === chartId);
    if (!chart) return;
    const decision = await fireThemedAlert({
        titleText: 'Excluir gráfico personalizado?',
        text: `“${chart.title}” será removido dos painéis onde aparece. Os indicadores associados ficam disponíveis.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Excluir gráfico',
        cancelButtonText: 'Manter gráfico',
        focusCancel: true,
    });
    if (!decision.isConfirmed || !customCharts.includes(chart)) return;
    customCharts = customCharts.filter(c => c.id !== chartId);
    dashboards.forEach(dashboard => {
        dashboard.widgets = dashboard.widgets.filter(widget => !(widget.type === 'custom-chart' && widget.ref === chartId));
    });
    saveCustomChartsStorage();
    saveDashboards();
    renderDashboardTabs();
    renderDynamicCharts();
}

function renderDynamicCharts() {
    const container = document.getElementById('dynamicChartsContainer');
    
    Object.keys(dynamicChartInstances).forEach(key => {
        if (dynamicChartInstances[key]) {
            dynamicChartInstances[key].destroy();
        }
    });
    dynamicChartInstances = {};

    container.querySelectorAll('.dashboard-custom-chart').forEach(card => card.remove());

    customCharts.forEach(c => {
        if (!dashboardHasWidget('custom-chart', c.id)) return;
        const wrapper = document.createElement('div');
        wrapper.className = 'dashboard-custom-chart glass-card rounded-2xl p-5 flex flex-col';
        wrapper.dataset.chartSpan = normalizeChartSpan(c.span);
        
        wrapper.innerHTML = `
            <div class="flex justify-between items-center mb-4">
                <div>
                    <h4 class="text-sm font-bold text-white flex items-center gap-2">
                        <span class="w-2.5 h-2.5 rounded-full bg-amber-400"></span>
                        ${escapeHtml(c.title)}
                    </h4>
                    <p class="text-xs text-slate-400">${escapeHtml(c.desc || 'Gráfico Personalizado')}</p>
                </div>
                <div class="flex items-center gap-1">
                    <button onclick="downloadChart(${escapeHtml(JSON.stringify(`canvas_${c.id}`))}, ${escapeHtml(JSON.stringify(c.title || `Grafico_${c.id}`))})" title="Baixar Gráfico em PNG" class="p-1.5 bg-slate-800 hover:bg-emerald-500 text-slate-300 hover:text-slate-950 rounded-lg transition text-xs">
                        <i class="fa-solid fa-download"></i>
                    </button>
                    <button onclick="openChartModal(${escapeHtml(JSON.stringify(c.id))})" title="Editar Gráfico" class="p-1.5 bg-slate-800 hover:bg-amber-500 text-slate-300 hover:text-slate-950 rounded-lg transition text-xs">
                        <i class="fa-solid fa-pen"></i>
                    </button>
                    <button onclick="deleteCustomChart(${escapeHtml(JSON.stringify(c.id))})" title="Excluir Gráfico" class="p-1.5 bg-slate-800 hover:bg-rose-900/60 text-rose-400 rounded-lg transition text-xs">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </div>
            </div>
            <div class="relative flex-1 min-h-[280px]">
                <canvas id="canvas_${c.id}"></canvas>
            </div>
        `;

        container.appendChild(wrapper);

        const canvas=document.getElementById('canvas_'+c.id);
        dynamicChartInstances[c.id]=renderDashboardChart(canvas,buildDashboardChart(c),c.title);
    });
    initPXStyleAnimations(container);
    window.DGranelChartLayout?.refresh();
}

// POPULAR DROPDOWN SETORES
function populateSetoresDropdown() {
    const availableSectors=[...new Set([...sectors,...currentData.map(i=>i.setor).filter(Boolean)])];
    const select = document.getElementById('setorFilter');
    select.innerHTML = '<option value="TODOS">Todos os Setores</option>';
    availableSectors.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s;
        select.appendChild(opt);
    });

    document.getElementById('statSetoresCount').textContent = sectors.length;
}

// GERAR CABEÇALHO DINÂMICO DA TABELA
function renderTableHeader() {
    const headerRow = document.getElementById('tableHeaderRow');
    let html = `
        <th class="dg-col-name">Indicador</th>
        <th class="dg-col-status">Status</th>
        <th class="dg-col-trend">Tendência</th>
        <th class="dg-col-num">Meta</th>
    `;

    const labels = getSelectedDashboardMonthLabels();
    labels.forEach((m, idx) => {
        const isLast = idx === labels.length - 1;
        html += `<th class="dg-col-month ${isLast ? 'dg-col-last' : ''}">${escapeHtml(m)}</th>`;
    });

    html += `
        <th class="dg-col-num dg-col-summary">Média</th>
        <th class="dg-col-num dg-col-summary">Mín / Máx</th>
        <th class="dg-col-num" title="Mudança numérica, sem classificação de desempenho">Variação</th>
        <th class="dg-col-actions">Ações</th>
    `;

    headerRow.innerHTML = html;
}

// RENDERIZAÇÃO DA TABELA DE CONSULTA COM MESES DINÂMICOS
function getIndicatorTooltip(indicator) {
    const name = String(indicator || '').toLowerCase();
    if (name.includes('score')) return 'Pontuação mensal de condução segura; referência operacional: 600 pontos ou mais.';
    if (name.includes('crlv')) return 'Percentual de veículos da frota com Certificado de Registro e Licenciamento de Veículo liberado.';
    if (name.includes('acidente') && (name.includes('milhao') || name.includes('milhão'))) return 'Quantidade de acidentes normalizada por milhão de quilômetros rodados.';
    return '';
}

// Minitendência da linha: valores do período e, tracejada, a meta.
function indicatorSparkline(monthly, goal, status) {
    const values = monthly.labels.map((_, i) => {
        const v = monthly.values[i];
        return v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v);
    });
    const present = values.filter(v => v !== null);
    if (present.length < 2) return '<span class="dg-muted">—</span>';
    const width = 96, height = 30, pad = 4;
    const scale = goal === null ? present : [...present, goal];
    const low = Math.min(...scale), span = (Math.max(...scale) - low) || 1;
    const x = i => (pad + i / Math.max(1, values.length - 1) * (width - pad * 2)).toFixed(1);
    const y = v => (height - pad - (v - low) / span * (height - pad * 2)).toFixed(1);
    let path = '', pen = false, last = 0;
    values.forEach((v, i) => {
        if (v === null) { pen = false; return; }
        path += `${pen ? 'L' : 'M'}${x(i)} ${y(v)} `;
        pen = true;
        last = i;
    });
    const tone = status === 'OK' ? 'ok' : status === 'ACOMPANHAR' ? 'off' : '';
    const goalLine = goal === null ? '' : `<line x1="${pad}" x2="${width - pad}" y1="${y(goal)}" y2="${y(goal)}" class="dg-spark-goal"/>`;
    return `<svg class="dg-spark ${tone}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Tendência de ${fmtVal(present[0])} para ${fmtVal(present[present.length - 1])}">${goalLine}<path d="${path.trim()}"/><circle cx="${x(last)}" cy="${y(values[last])}" r="2.6"/></svg>`;
}

function renderTable() {
    const tbody = document.getElementById('tableBody');
    tbody.innerHTML = '';

    const search = document.getElementById('searchInput').value.toLowerCase();
    const setorSel = document.getElementById('setorFilter').value;
    const statusSel = document.getElementById('statusFilter').value;
    const unitSel = document.getElementById('unitFilter').value;

    let okCount = 0;
    let offCount = 0;

    const filtered = currentData.filter((item) => {
        const m = calcMetrics(item);
        if (m.status === 'OK') okCount++;
        if (m.status === 'ACOMPANHAR') offCount++;

        const matchSearch = item.indicador.toLowerCase().includes(search) || item.setor.toLowerCase().includes(search);
        const matchSetor = setorSel === 'TODOS' || item.setor === setorSel;
        const matchStatus = statusSel === 'TODOS' || m.status === statusSel;
        const matchUnit = unitSel === 'TODOS' || item.und === unitSel;

        return matchSearch && matchSetor && matchStatus && matchUnit;
    });

    document.getElementById('statTotalRows').textContent = currentData.length;
    document.getElementById('statMetaOk').textContent = `${((okCount / (currentData.length || 1)) * 100).toFixed(0)}%`;
    document.getElementById('statMetaOff').textContent = offCount;
    document.getElementById('filteredCount').textContent = filtered.length;
    document.getElementById('indicatorResultTotal').textContent = currentData.length;
    if (!filtered.length) {
        const row = document.createElement('tr'), cell = document.createElement('td');
        cell.colSpan = getSelectedDashboardMonthLabels().length + 8;
        const empty = document.createElement('div');
        empty.className = 'indicator-empty';
        const title = document.createElement('strong'), detail = document.createElement('p');
        if (!supabaseStateLoaded || !supabaseReady) {
            title.textContent = 'Indicadores indisponíveis';
            detail.textContent = 'Aguarde a leitura da base ou tente atualizá-la.';
        } else if (!currentData.length) {
            title.textContent = 'Nenhum indicador cadastrado';
            detail.textContent = 'Adicione um indicador ou importe um CSV.';
        } else {
            title.textContent = 'Nenhum resultado para estes filtros';
            detail.textContent = 'Tente outro termo ou limpe os filtros para ver todos os indicadores.';
        }
        empty.append(title, detail);
        cell.append(empty);
        row.appendChild(cell);tbody.appendChild(row);
    }

    filtered.forEach(item => {
        const origIndex = currentData.indexOf(item);
        const m = calcMetrics(item);
        const monthly = getDashboardChartData(item);

        const tr = document.createElement('tr');
        tr.className = 'hover:bg-slate-800/50 transition border-b border-slate-800/40';
        tr.dataset.indicatorIndex=String(origIndex);

        let trendIcon = '<i class="fa-solid fa-minus text-slate-500"></i>';
        if (m.diff > 0) trendIcon = `<span class="text-sky-400 font-bold"><i class="fa-solid fa-arrow-trend-up"></i> +${fmtVal(m.diff)}</span>`;
        if (m.diff < 0) trendIcon = `<span class="text-sky-400 font-bold"><i class="fa-solid fa-arrow-trend-down"></i> ${fmtVal(m.diff)}</span>`;

        let badge = '<span class="px-2 py-0.5 rounded text-[10px] bg-slate-800 text-slate-400">N/A</span>';
        if (m.status === 'OK') badge = '<span class="px-2 py-0.5 rounded text-[10px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-semibold">OK</span>';
        if (m.status === 'ACOMPANHAR') badge = '<span class="px-2 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-400 border border-amber-500/20 font-semibold">FORA DA META</span>';

        const meta = item.meta === null || item.meta === undefined || item.meta === '' ? NaN : Number(item.meta);
        // Só colore quando a coluna Meta mostra um valor (meta zero não confirmada fica neutra).
        const target = hasIndicatorTarget(item) ? meta : null;
        const direction = getIntelligenceDirection(item);
        let valoresTdHtml = '';
        monthly.labels.forEach((_, idx) => {
            const val = monthly.values[idx] !== undefined ? monthly.values[idx] : null;
            const isLast = idx === monthly.labels.length - 1;
            const state = val === null || val === '' ? 'N/A' : compareIndicatorTarget(Number(val), target, direction);
            const tone = state === 'OK' ? 'ok' : state === 'ACOMPANHAR' ? 'off' : '';
            const hint = tone ? ` title="${tone === 'ok' ? 'Dentro da meta' : 'Fora da meta'}"` : '';
            valoresTdHtml += `<td data-competency-index="${idx}" class="dg-col-month ${isLast ? 'dg-col-last' : ''}"><span class="dg-val ${tone}"${hint}>${fmtVal(val)}</span></td>`;
        });
        const actionClass = 'dg-action';
        const name = escapeHtml(item.indicador);

        tr.innerHTML = `
            <td class="dg-col-name">
                <span data-indicator-field="indicador" title="${escapeHtml(getIndicatorTooltip(item.indicador))}" class="dg-name">${name}</span>
                <span class="dg-sub">${escapeHtml(item.setor)} · ${escapeHtml(item.und)}</span>
            </td>
            <td class="dg-col-status">${badge}</td>
            <td class="dg-col-trend">${indicatorSparkline(monthly, target, m.status)}</td>
            <td data-indicator-field="meta" class="dg-col-num">${hasIndicatorTarget(item) ? escapeHtml(fmtVal(item.meta, item.und)) : '-'}</td>
            ${valoresTdHtml}
            <td class="dg-col-num dg-col-summary">${fmtVal(m.avg, item.und)}</td>
            <td class="dg-col-num dg-col-summary">${fmtVal(m.min)} / ${fmtVal(m.max)}</td>
            <td class="dg-col-num">${trendIcon}</td>
            <td class="dg-col-actions">
                <div>
                    <button onclick="openDetailModal(${origIndex})" title="Inspecionar indicador" aria-label="Inspecionar ${name}" class="${actionClass}"><i class="fa-solid fa-eye"></i></button>
                    <button onclick="openEditModal(${origIndex})" title="Editar indicador" aria-label="Editar ${name}" class="${actionClass}"><i class="fa-solid fa-pen"></i></button>
                    <button onclick="deleteIndicator(${origIndex})" title="Excluir indicador" aria-label="Excluir ${name}" class="${actionClass} dg-danger"><i class="fa-solid fa-trash"></i></button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
    window.DGranelUX?.decorateTable();
}

// INSPEÇÃO DETALHADA
function openDetailModal(index) {
    const modal = document.getElementById('modalDetail');
    modal.classList.remove('hidden');
    detailModalIndicatorId = currentData[index]?.id ?? null;
    refreshDetailModal(index);
}

function indicatorGoalAnnotations(item) {
    if (!hasIndicatorTarget(item)) return {};
    const goal = Number(item.meta);
    const themeColor=token=>getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    return {goal: {
        type: 'line',
        yScaleID: 'y',
        yMin: goal,
        yMax: goal,
        drawTime: 'afterDraw',
        borderColor: () => themeColor('--ds-brand'),
        borderWidth: 2,
        borderDash: [5, 4],
        label: {display: true, content: `Meta ${fmtVal(goal, item.und)}`, position: 'end',
            color: () => themeColor('--ds-brand'), backgroundColor: () => themeColor('--ds-surface')},
    }};
}

function refreshDetailModal(index) {
    if (detailModalIndicatorId !== null) index = currentData.findIndex(item => item.id === detailModalIndicatorId);
    const item = currentData[index];
    const modal = document.getElementById('modalDetail');
    if (!modal || modal.classList.contains('hidden')) return;
    if (!item) { closeModal('modalDetail'); return; }

    detailModalIndex = index;
    const m = calcMetrics(item);
    const chartMonthData = getDashboardChartData(item);
    const chartLabels = chartMonthData.labels;

    document.getElementById('modalDetailSetor').textContent = item.setor;
    document.getElementById('modalDetailTitle').textContent = item.indicador;
    document.getElementById('modalDetailUpdatedAt').textContent = `Última atualização: ${formatIndicatorUpdatedAt(item.ultimaAtualizacao)}`;
    document.getElementById('modalDetailMeta').textContent = hasIndicatorTarget(item) ? fmtVal(item.meta, item.und) : '-';
    document.getElementById('modalDetailLastLabel').textContent = `Último Valor (${m.lastMonth})`;
    document.getElementById('modalDetailLast').textContent = fmtVal(m.last, item.und);
    document.getElementById('modalDetailAvg').textContent = fmtVal(m.avg, item.und);
    document.getElementById('modalDetailDiffLabel').textContent = `Variação (${chartMonthData.labels[0] ?? '-'} → ${m.lastMonth})`;
    document.getElementById('modalDetailDiff').textContent = fmtVal(m.diff, item.und);

    // Tabela do Modal
    const head = document.getElementById('modalDetailTableHead');
    head.innerHTML = `<tr>${chartLabels.map(m => `<th class="p-2.5 text-center">${m}</th>`).join('')}</tr>`;

    const tbl = document.getElementById('modalDetailTable');
    tbl.innerHTML = `<tr>${chartMonthData.values.map(value => `<td class="p-2.5 text-center text-slate-200">${fmtVal(value)}</td>`).join('')}</tr>`;

    const canvas = document.getElementById('modalDetailChart');
    if (!canvas) return;

    if (modalChartInst) {
        window.DGranelMotion?.finishChart(canvas.id);
        modalChartInst.data.labels = chartLabels;
        modalChartInst.data.datasets[0].label = item.indicador;
        modalChartInst.data.datasets[0].data = chartMonthData.values;
        modalChartInst.options.plugins.annotation.annotations = indicatorGoalAnnotations(item);
        modalChartInst.update('none');
        modalChartInst.resize();
        return;
    }

    requestAnimationFrame(() => {
        if (modal.classList.contains('hidden') || detailModalIndex !== index || modalChartInst) return;
        const model=DashboardCharts.build({type:'line'},[item],chartLabels,()=>chartMonthData,document.documentElement.dataset.theme==='dark');
        if(model.chart)model.chart.options.plugins.annotation={annotations:indicatorGoalAnnotations(item)};
        if(model.chart)modalChartInst=new Chart(canvas.getContext('2d'),model.chart);
    });
}

// GERAR CAMPOS DE INPUT MENSAIS NO FORMULÁRIO DE EDIÇÃO
function renderMonthlyInputs(labels, values = []) {
    const container = document.getElementById('monthlyInputsContainer');
    container.innerHTML = '';
    labels.forEach((month, index) => {
        const value = values[index] ?? '';
        const field = document.createElement('div');
        field.innerHTML = `<label for="val_${index}" class="text-[10px] text-slate-400 block mb-0.5">${escapeHtml(month)}</label>
            <input type="number" step="any" id="val_${index}" value="${escapeHtml(value)}" class="w-full bg-[#070D1E] border border-slate-700 text-slate-100 text-xs rounded-lg p-2 font-mono">`;
        container.appendChild(field);
    });
}

function openNewIndicatorModal() { openIndicatorForm(null); }
function openEditModal(index) { if (currentData[index]) openIndicatorForm(currentData[index]); }

function openIndicatorForm(item) {
    if (!indicatorWritesReady()) return;
    const year = activeYear ?? Competencies.localYear();
    const labels = Competencies.yearLabels(year);
    editingPeriod = { id: item?.id ?? null, labels, version: pendingTracker.version, revision: stateRevision };
    document.getElementById('modalEditHeading').textContent = `${item ? 'Editar indicador' : 'Novo indicador'} · ${year}`;
    document.getElementById('editIndex').value = item ? currentData.indexOf(item) : -1;
    populateSectorSelect(item?.setor);
    document.getElementById('editIndicador').value = item?.indicador ?? '';
    document.getElementById('editMeta').value = item?.meta ?? '';
    document.getElementById('editZeroTarget').checked = item?.meta === 0 && item.metaZeroConfirmada === true;
    document.getElementById('editUnd').value = item?.und ?? 'Qtd';
    document.getElementById('editDirection').value = getIntelligenceDirection(item) ?? '';
    renderMonthlyInputs(labels, labels.map(label => getValueForCompetency(item, label)));
    document.getElementById('modalEdit').classList.remove('hidden');
}

function applyPeriodPlan(plan) {
    if (!plan.changes.length) return;
    const stamp = new Date().toISOString();
    const changedIds = new Set(plan.changes.filter(change => change.label).map(change => change.id));
    const baseline = pendingTracker.reference;
    const sameCalendar = baseline && (baseline.calendarVersion === 2 || !baseline.mesesLabels.some(month => !Competencies.parse(month)?.year));
    const byId = new Map((baseline?.indicadores ?? []).map(item => [item.id, item]));
    const values = plan.items.map(item => {
        if (!changedIds.has(item.id)) return item;
        const previous = byId.get(item.id);
        if (sameCalendar) {
            const months = [...new Set([...baseline.mesesLabels, ...plan.months])];
            if (months.every(label => getValueForCompetency(previous, label, baseline.mesesLabels) === getValueForCompetency(item, label, plan.months))) {
                const { ultimaAtualizacao, ...clean } = item;
                return previous?.ultimaAtualizacao ? { ...clean, ultimaAtualizacao: previous.ultimaAtualizacao } : clean;
            }
        }
        return { ...item, ultimaAtualizacao: stamp };
    });
    mesesLabels = plan.months;
    calendarVersion = 2;
    saveData(values);
    initSystem();
}

function saveIndicatorForm(event) {
    event.preventDefault();
    if (!editingPeriod || !indicatorWritesReady()) return;
    if (editingPeriod.version !== pendingTracker.version || editingPeriod.revision !== stateRevision) {
        showAlert('Base alterada', 'Reabra o formulário para revisar a versão atual do indicador.', 'warning');
        return;
    }
    const metadata = id => document.getElementById(id).value.trim();
    const meta = metadata('editMeta');
    const record = {
        id: editingPeriod.id ?? undefined,
        setor: metadata('editSetor'),
        indicador: metadata('editIndicador'),
        meta: meta === '' ? null : Number(meta),
        metaZeroConfirmada: meta !== '' && Number(meta) === 0 && document.getElementById('editZeroTarget').checked,
        und: metadata('editUnd'),
        direcaoDesempenho: metadata('editDirection') || null,
        values: new Map(editingPeriod.labels.map((label, index) => {
            const input = document.getElementById(`val_${index}`);
            return [label, input.value === '' ? null : Number(input.value)];
        }))
    };
    if (!record.setor || !record.indicador || (record.meta !== null && !Number.isFinite(record.meta)) ||
        [...record.values.values()].some(value => value !== null && !Number.isFinite(value))) {
        showAlert('Dados inválidos', 'Confira o indicador, a meta e os valores mensais antes de aplicar.', 'error');
        return;
    }
    if (record.id === undefined) record.id = crypto.randomUUID();
    try {
        applyPeriodPlan(Competencies.plan(currentData, mesesLabels, { records: [record], updateCatalog: true }, () => crypto.randomUUID()));
        closeModal('modalEdit');
    } catch (error) {
        showAlert('Edição não aplicada', error.message, 'error');
    }
}

async function deleteIndicator(index) {
    if (!indicatorWritesReady()) return;
    const item = currentData[index];
    if (!item) return;
    const decision = await fireThemedAlert({
        titleText: 'Excluir indicador?',
        text: `“${item.indicador}” e seu histórico serão removidos da base compartilhada ao salvar as alterações.`,
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Excluir indicador',
        cancelButtonText: 'Manter indicador',
        focusCancel: true,
    });
    if (!decision.isConfirmed || currentData[index] !== item) return;

    currentData.splice(index, 1);
    saveData(currentData);
    initSystem();
}

function closeModal(id) {
    if(id==='modalChartConfig'){chartConfigPreview?.destroy();chartConfigPreview=null;}
    window.DGranelMotion?.retireModal(document.getElementById(id));
    document.getElementById(id).classList.add('hidden');
    if (id === 'modalEdit') editingPeriod = null;
    if (id === 'modalDetail') {
        detailModalIndex = null;
        detailModalIndicatorId = null;
        if (modalChartInst) {
            modalChartInst.destroy();
            modalChartInst = null;
        }
    }
}

document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveCurrentState();
        return;
    }

    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;

    ['modalDetail', 'modalEdit', 'modalChartConfig', 'modalKpiConfig'].forEach(id => {
        const modal = document.getElementById(id);
        if (modal && !modal.classList.contains('hidden')) {if(window.DGranelUX?.requestModalClose)DGranelUX.requestModalClose(id);else closeModal(id);}
    });
    document.getElementById('headerToolsMenu')?.removeAttribute('open');
});

async function registrarLog(acao, detalhes = '') {
    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session) return false;

        const response = await fetch(`${SUPABASE_URL}/rest/v1/audit_logs`, {
            method: 'POST',
            headers: {
                'apikey': SUPABASE_PUBLISHABLE_KEY,
                'Authorization': `Bearer ${session.access_token}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify({
                user_email: session.user.email,
                acao,
                detalhes
            })
        });

        if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);
        return true;
    } catch (error) {
        console.error('Erro ao registrar log de auditoria:', error);
        return false;
    }
}

async function carregarLogsAuditoria() {
    const tbody = document.getElementById('auditLogsTableBody');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-slate-500">Carregando logs...</td></tr>';

    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (!session) {
            tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-slate-500">Entre para consultar os logs de auditoria.</td></tr>';
            return;
        }

        const response = await fetch(`${SUPABASE_URL}/rest/v1/audit_logs?select=*&order=created_at.desc&limit=50`, {
            headers: {
                'apikey': SUPABASE_PUBLISHABLE_KEY,
                'Authorization': `Bearer ${session.access_token}`
            }
        });

        if (!response.ok) throw new Error(`Supabase HTTP ${response.status}`);

        const logs = await response.json();
        tbody.replaceChildren();
        if (logs.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-slate-500">Nenhum log registrado ainda.</td></tr>';
            return;
        }

        logs.forEach(log => {
            const row = document.createElement('tr');
            row.className = 'hover:bg-slate-800/50 transition border-b border-slate-800/40';
            const formattedDate = new Date(log.created_at).toLocaleString('pt-BR');
            const values = [formattedDate, log.user_email || 'Sistema', log.acao || '-', log.detalhes || '-'];

            values.forEach((value, index) => {
                const cell = document.createElement('td');
                cell.className = index === 1
                    ? 'p-3 text-amber-400'
                    : index === 0
                        ? 'p-3 text-slate-400'
                        : index === 2
                            ? 'p-3 font-semibold text-white'
                            : 'p-3 min-w-[360px] whitespace-pre-wrap break-words text-slate-300';
                cell.textContent = value;
                row.appendChild(cell);
            });
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Erro ao carregar logs de auditoria:', error);
        tbody.innerHTML = '<tr><td colspan="4" class="p-4 text-center text-rose-400">Erro ao carregar os logs de auditoria.</td></tr>';
    }
}

// Importações são revisadas antes de entrar no rascunho compartilhado.
function updateJSONEditor() {
    const view = unresolvedCalendar
        ? { version: 1, rotulosOriginais: mesesLabels, indicadores: currentData }
        : { version: 2, competencias: getSelectedDashboardMonthLabels(), indicadores: currentData.map(item => ({ ...item, valores: getDashboardChartData(item).values })) };
    document.getElementById('jsonEditor').value = JSON.stringify(view, null, 2);
}

function copyRawJSON() {
    if (unresolvedCalendar) {
        showAlert('Calendário legado', 'Confirme o ano de origem antes de exportar competências.', 'warning');
        return;
    }
    navigator.clipboard.writeText(document.getElementById('jsonEditor').value);
    showAlert('JSON copiado', 'O arquivo inclui as competências do recorte selecionado.', 'success');
}

function applyRawJSON() {
    try {
        const value = JSON.parse(document.getElementById('jsonEditor').value);
        showImportPreview('JSON', { legacyJson: Array.isArray(value) }, (year, labels) =>
            Competencies.json(value, labels, normalizeIndicatorDirection));
    } catch (error) {
        showAlert('JSON inválido', error.message, 'error');
    }
}

function showImportPreview(source, options, read) {
    const get = id => document.getElementById(id);
    const dialog = get('importPreviewDialog');
    const error = get('importPreviewStatus');
    const list = get('importPreviewChanges');
    const apply = get('applyImportPreview');
    const year = get('importSourceYear');
    const labels = get('importSourceCalendar');
    const needsLabels = options.legacyJson === true;
    get('importPreviewSource').textContent = source;
    year.value = '';
    labels.value = '';
    labels.parentElement.hidden = !needsLabels;
    year.parentElement.hidden = true;
    const recalculate = () => {
        apply.disabled = true;
        error.textContent = '';
        list.replaceChildren();
        if (needsLabels && !labels.value.trim()) {
            error.textContent = 'Informe o mês e ano de cada posição da lista original.';
            return;
        }
        try {
            const input = read(Competencies.yearNumber(year.value), needsLabels ? labels.value.split(/[;,\n]+/).map(value => value.trim()) : null);
            year.parentElement.hidden = !input.needsYear && !year.value;
            if (input.needsYear) {
                error.textContent = 'Escolha o ano de referência das colunas que trazem somente o mês.';
                return;
            }
            if (!supabaseStateLoaded || !supabaseReady || unresolvedCalendar) {
                error.textContent = unresolvedCalendar ? 'Confirme o calendário da base legada antes de aplicar o arquivo.' : 'Carregue a base compartilhada antes de aplicar o arquivo.';
                return;
            }
            const plan = Competencies.plan(currentData, mesesLabels, input, () => crypto.randomUUID());
            error.textContent = plan.changes.length ? `${plan.changes.length} alteração(ões). Confira o período e os valores.` : 'Nenhuma alteração. Os valores já correspondem à base.';
            for (const change of plan.changes) {
                const item = document.createElement('li');
                const values = change.label ? ` · ${change.label} · ${change.before ?? 'Sem dado'} → ${change.after ?? 'Sem dado'}` : '';
                item.textContent = `${change.kind} · ${change.setor ? change.setor + ' · ' : ''}${change.indicador}${values}`;
                list.append(item);
            }
            const reference = pendingTracker.version, revision = stateRevision, epoch = sessionEpoch;
            apply.disabled = !plan.changes.length;
            apply.onclick = () => {
                if (epoch !== sessionEpoch || revision !== stateRevision || reference !== pendingTracker.version || !supabaseReady || !supabaseStateLoaded) {
                    recalculate();
                    error.textContent = 'A base mudou. Revise a prévia atualizada antes de aplicar.';
                    return;
                }
                applyPeriodPlan(plan);
                dialog.close();
                window.PendingChangesUI?.open();
            };
        } catch (failure) { error.textContent = failure.message; }
    };
    year.oninput = labels.oninput = recalculate;
    recalculate();
    if (!dialog.open) dialog.showModal();
}

function setupDragAndDrop() {
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('csvFileInput');
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(event => dropZone.addEventListener(event, pointer => { pointer.preventDefault(); pointer.stopPropagation(); }));
    dropZone.addEventListener('drop', event => { if (event.dataTransfer.files.length) processCSV(event.dataTransfer.files[0]); });
    fileInput.addEventListener('change', event => {
        const file = event.target.files[0];
        if (file) processCSV(file);
        event.target.value = '';
    });
}

function normalizeIndicatorDirection(value) {
    const normalized = String(value || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s-]+/g, '_');
    if (['menor_melhor', 'menor_e_melhor', 'menor', 'lower_is_better'].includes(normalized)) return 'menor_melhor';
    if (['maior_melhor', 'maior_e_melhor', 'maior', 'higher_is_better'].includes(normalized)) return 'maior_melhor';
    if (['neutro', 'neutra', 'neutral', 'nao_definida', 'sem_direcao'].includes(normalized)) return 'neutro';
    return null;
}

function getIndicatorIdentity(sector, indicator) { return Competencies.identity(sector, indicator); }

function processCSV(file) {
    const reader = new FileReader();
    reader.onload = function(e) {
let content = e.target.result;
if (content.includes('\uFFFD')) {
    const r2 = new FileReader();
    r2.onload = (e2) => parseCSVContent(e2.target.result, file.name);
    r2.readAsText(file, "ISO-8859-1");
} else {
    parseCSVContent(content, file.name);
}
    };
    reader.readAsText(file, "UTF-8");
}

function parseCSVContent(csvText, sourceName = 'CSV') {
    Papa.parse(csvText, {
        skipEmptyLines: 'greedy',
        complete: results => {
            if (results.errors?.length) {
                showAlert('CSV inválido', 'Confira os delimitadores e as aspas do arquivo.', 'error');
                return;
            }
            showImportPreview(sourceName, {}, year => Competencies.csv(results.data, year, normalizeIndicatorDirection));
        }
    });
}

function exportToCSV() {
    if (unresolvedCalendar) {
        showAlert('Calendário legado', 'Confirme o ano de origem antes de exportar competências.', 'warning');
        return;
    }
    const labels = getSelectedDashboardMonthLabels();
    const headers = ['Setor', 'Indicador', 'ID', 'Meta', 'Und.', 'Direção', ...labels];
    const escapeCSV = value => {
        const text = value === null || value === undefined ? '' : String(value);
        return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };

    const rows = currentData.map(item => [
        item.setor,
        item.indicador,
        item.id,
        item.meta,
        item.und,
        item.direcaoDesempenho || '',
        ...getDashboardChartData(item).values
    ]);

    const csv = [headers, ...rows]
        .map(row => row.map(escapeCSV).join(';'))
        .join('\r\n');
    const blob = new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');

    link.href = url;
    link.download = `dashboard-operacional-${activeYear ?? 'competencias'}-${timestamp}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
}


function resetData() {
    fireThemedAlert({
        title: 'Restaurar visual padrão?',
        text: 'Reconfigura os painéis, gráficos, KPIs e a logo. Os indicadores e seus lançamentos serão preservados.',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Restaurar visual',
        cancelButtonText: 'Cancelar'
    }).then(result => {
        if (!result.isConfirmed) return;
        resetLogo();
        loadStoredCharts();
        loadStoredKpis();
        loadStoredDefaultCharts();
        loadStoredDashboards();
        activeDashboardId = dashboards[0].id;
        showDataLabels = false;
        applyTheme(preferredTheme());
        initSystem();
        markStateDirty();
    });
}
