const BASE_URL = 'https://finnhub.io/api/v1';

// Hisselerimiz: Temel teknoloji şirketleri
const SYMBOLS = ['MSFT', 'AAPL', 'NFLX', 'NVDA', 'AMD', 'INTC', 'IBM', 'GOOGL', 'AMZN', 'META'];

async function fetchFromAPI(endpoint, params = {}) {
    const url = new URL(`${BASE_URL}${endpoint}`);
    url.searchParams.append('token', API_KEY);

    for (const [key, value] of Object.entries(params)) {
        url.searchParams.append(key, value);
    }

    try {
        const response = await fetch(url);
        if (!response.ok) {
            throw new Error(`API Hatası: ${response.status}`);
        }
        return await response.json();
    } catch (error) {
        console.error(`Fetch hatası (${endpoint}):`, error);
        return null;
    }
}

// Son 1 haftanın haberlerini almak için tarih hesabı
function getNewsDates() {
    const today = new Date();
    const lastWeek = new Date(today);
    lastWeek.setDate(today.getDate() - 7);

    const toDateString = (date) => {
        const yyyy = date.getFullYear();
        const mm = String(date.getMonth() + 1).padStart(2, '0');
        const dd = String(date.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };

    return {
        from: toDateString(lastWeek),
        to: toDateString(today)
    };
}

async function loadStockData(symbol) {
    const dates = getNewsDates();
    const unixTo = Math.floor(Date.now() / 1000);
    const unixFrom = unixTo - (10 * 24 * 60 * 60); // Son 10 gün fiyat eğrisi için

    // Paralel olarak tüm API çağrılarını yap
    const [profileRes, quoteRes, newsRes, recRes, metricRes, candleRes] = await Promise.all([
        fetchFromAPI('/stock/profile2', { symbol }),
        fetchFromAPI('/quote', { symbol }),
        fetchFromAPI('/company-news', { symbol, from: dates.from, to: dates.to }),
        fetchFromAPI('/stock/recommendation', { symbol }),
        fetchFromAPI('/stock/metric', { symbol, metric: 'all' }),
        fetchFromAPI('/stock/candle', { symbol, resolution: 'D', from: unixFrom, to: unixTo })
    ]);

    if (!quoteRes || !profileRes) return null;

    return {
        symbol,
        profile: profileRes,
        quote: quoteRes,
        metrics: metricRes ? metricRes.metric : {},
        candle: candleRes && candleRes.s === 'ok' ? candleRes.c : [],
        news: newsRes ? newsRes.slice(0, 5) : [], // En fazla 5 haber
        recommendation: recRes && recRes.length > 0 ? recRes[0] : null
    };
}

// Otomatik Analiz Fonksiyonu
function generateAnalysisText(data) {
    const { quote, recommendation, metrics } = data;
    let analysis = [];

    // Fiyat Analizi
    if (quote && quote.c && quote.o) {
        const change = ((quote.c - quote.o) / quote.o) * 100;
        if (change > 2) analysis.push(`Bugün açılışa göre %${change.toFixed(2)} oranında güçlü bir yükseliş trendi sergiliyor.`);
        else if (change < -2) analysis.push(`Hisse bugün %${Math.abs(change).toFixed(2)} satıcılı seyrederek düşüş baskısı yaşıyor.`);
        else analysis.push("Bugün genel olarak yatay ve sakin bir bantta hareket ediyor.");
    }

    // Zirve Analizi
    if (metrics && metrics['52WeekHigh'] && quote && quote.c) {
        const distanceToHigh = ((metrics['52WeekHigh'] - quote.c) / metrics['52WeekHigh']) * 100;
        if (distanceToHigh < 5) analysis.push("52 haftalık zirvesine çok yakın işlem görüyor; yeni bir rekor gelebilir.");
        else if (distanceToHigh > 40) analysis.push("Yıllık zirvesinden oldukça uzakta, dipten dönüş fırsatı arıyor olabilir.");
    }

    // Değerleme Analizi
    if (metrics && metrics.peBasicExclExtraTTM) {
        const pe = metrics.peBasicExclExtraTTM;
        if (pe > 40) analysis.push(`Fiyat/Kazanç (P/E) oranı ${pe.toFixed(1)}; hisse sektöre kıyasla nispeten primli/büyüme odaklı fiyatlanıyor olabilir.`);
        else if (pe > 0 && pe < 15) analysis.push(`P/E oranı (${pe.toFixed(1)}) şirketin makul veya düşük (değer yatırımı) değerlemeyle işlem gördüğüne işaret edebilir.`);
    }

    // Beta Analizi (Oynaklık)
    if (metrics && metrics.beta) {
        const beta = metrics.beta;
        if (beta > 1.2) analysis.push(`Beta değeri (${beta.toFixed(2)}) yüksek; hisse genel piyasadan daha agresif/hareketli (volatil) fiyatlanabilir.`);
        else if (beta < 0.8 && beta > 0) analysis.push(`Beta değeri (${beta.toFixed(2)}) düşük; piyasadaki sert dalgalanmalara karşı daha defansif/korumacı bir karaktere sahip.`);
        else analysis.push(`Beta seviyesi (${beta.toFixed(2)}) piyasa ortalamalarına paralel bir oynaklık gösteriyor.`);
    }

    // Temettü Analizi
    if (metrics && metrics.dividendYieldIndicatedAnnual) {
        const divYield = metrics.dividendYieldIndicatedAnnual;
        if (divYield > 2) analysis.push(`Ayrıca yıllık yaklaşık %${divYield.toFixed(2)} temettü (kâr payı) verimiyle pasif gelir yatırımcıları için potansiyel barındırıyor.`);
    }

    // Analist Konsensüsü
    if (recommendation) {
        const { buy, strongBuy, sell, strongSell, hold } = recommendation;
        const totalBuy = (buy || 0) + (strongBuy || 0);
        const totalSell = (sell || 0) + (strongSell || 0);
        const totalHold = hold || 0;

        if (totalBuy > totalHold && totalBuy > totalSell) analysis.push("Analistlerin genel beklentisi güçlü şekilde 'AL' yönünde birleşiyor.");
        else if (totalSell > totalHold && totalSell > totalBuy) analysis.push("Analistler yakın vadede hisse için 'SAT' eğilimini koruyor.");
    }

    return analysis.length > 0 ? analysis.join(" ") : "Şu an için kapsamlı analiz verisi bulunmuyor.";
}

// UI Polish Helpers (v8)
function updateMarketStatus() {
    const statusEl = document.getElementById('market-status');
    if (!statusEl) return;

    const now = new Date();
    const nyTimeString = now.toLocaleString("en-US", { timeZone: "America/New_York", hour12: false });
    const nyDate = new Date(nyTimeString);
    const day = nyDate.getDay();
    const hours = nyDate.getHours();
    const minutes = nyDate.getMinutes();

    // NY saat dilimiyle 09:30 - 16:00 arası piyasa açık varsayımı (Hafta içi)
    const isWeekend = day === 0 || day === 6;
    const isTradingHours = (hours > 9 || (hours === 9 && minutes >= 30)) && hours < 16;

    if (!isWeekend && isTradingHours) {
        statusEl.innerHTML = '<span class="dot"></span> Piyasa Açık';
        statusEl.className = 'market-status open';
    } else {
        statusEl.innerHTML = '<span class="dot"></span> Piyasa Kapalı';
        statusEl.className = 'market-status closed';
    }
}

function drawSparkline(canvas, prices, isUpTrend) {
    if (!canvas || !prices || prices.length < 2) return;
    const ctx = canvas.getContext('2d');
    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);

    const minPrice = Math.min(...prices);
    const maxPrice = Math.max(...prices);
    const range = maxPrice - minPrice || 1;
    const stepX = width / (prices.length - 1);
    const padding = 2;
    const drawHeight = height - padding * 2;

    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    if (isUpTrend) {
        ctx.strokeStyle = '#10b981'; // Green
        gradient.addColorStop(0, 'rgba(16, 185, 129, 0.4)');
        gradient.addColorStop(1, 'rgba(16, 185, 129, 0)');
    } else {
        ctx.strokeStyle = '#ef4444'; // Red
        gradient.addColorStop(0, 'rgba(239, 68, 68, 0.4)');
        gradient.addColorStop(1, 'rgba(239, 68, 68, 0)');
    }

    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    ctx.beginPath();
    const getY = (price) => padding + drawHeight - ((price - minPrice) / range) * drawHeight;
    ctx.moveTo(0, getY(prices[0]));

    for (let i = 1; i < prices.length; i++) {
        ctx.lineTo(i * stepX, getY(prices[i]));
    }
    ctx.stroke();

    // Alt kısmı doldur
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
}

function renderSkeletonCard(prepend = false) {
    const template = document.getElementById('skeleton-card-template');
    if (!template) return;
    const clone = template.content.cloneNode(true);
    const dashboard = document.getElementById('dashboard');
    if (prepend) {
        dashboard.insertBefore(clone, dashboard.firstChild);
    } else {
        dashboard.appendChild(clone);
    }
}

function applyTiltEffect(wrap, shell) {
    const ANIMATION_CONFIG = {
        INITIAL_DURATION: 1200,
        INITIAL_X_OFFSET: 70,
        INITIAL_Y_OFFSET: 60,
        ENTER_TRANSITION_MS: 180
    };

    const clamp = (v, min = 0, max = 100) => Math.min(Math.max(v, min), max);
    const round = (v, precision = 3) => parseFloat(v.toFixed(precision));
    const adjust = (v, fMin, fMax, tMin, tMax) => round(tMin + ((tMax - tMin) * (v - fMin)) / (fMax - fMin));

    let rafId = null;
    let running = false;
    let lastTs = 0;
    let currentX = 0, currentY = 0, targetX = 0, targetY = 0;
    const DEFAULT_TAU = 0.14, INITIAL_TAU = 0.6;
    let initialUntil = 0;

    const setVarsFromXY = (x, y) => {
        const width = shell.clientWidth || 1;
        const height = shell.clientHeight || 1;
        const percentX = clamp((100 / width) * x);
        const percentY = clamp((100 / height) * y);
        const centerX = percentX - 50;
        const centerY = percentY - 50;

        const properties = {
            '--pointer-x': `${percentX}%`,
            '--pointer-y': `${percentY}%`,
            '--background-x': `${adjust(percentX, 0, 100, 35, 65)}%`,
            '--background-y': `${adjust(percentY, 0, 100, 35, 65)}%`,
            '--pointer-from-center': `${clamp(Math.hypot(percentY - 50, percentX - 50) / 50, 0, 1)}`,
            '--pointer-from-top': `${percentY / 100}`,
            '--pointer-from-left': `${percentX / 100}`,
            '--rotate-x': `${round(-(centerX / 5))}deg`,
            '--rotate-y': `${round(centerY / 4)}deg`
        };

        for (const [k, v] of Object.entries(properties)) {
            wrap.style.setProperty(k, v);
        }
    };

    const step = (ts) => {
        if (!running) return;
        if (lastTs === 0) lastTs = ts;
        const dt = (ts - lastTs) / 1000;
        lastTs = ts;

        const tau = ts < initialUntil ? INITIAL_TAU : DEFAULT_TAU;
        const k = 1 - Math.exp(-dt / tau);

        currentX += (targetX - currentX) * k;
        currentY += (targetY - currentY) * k;
        setVarsFromXY(currentX, currentY);

        const stillFar = Math.abs(targetX - currentX) > 0.05 || Math.abs(targetY - currentY) > 0.05;
        if (stillFar || document.hasFocus()) {
            rafId = requestAnimationFrame(step);
        } else {
            running = false;
            lastTs = 0;
            if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
        }
    };

    const start = () => {
        if (running) return;
        running = true;
        lastTs = 0;
        rafId = requestAnimationFrame(step);
    };

    const tiltEngine = {
        setImmediate(x, y) { currentX = x; currentY = y; setVarsFromXY(currentX, currentY); },
        setTarget(x, y) { targetX = x; targetY = y; start(); },
        toCenter() { this.setTarget(shell.clientWidth / 2, shell.clientHeight / 2); },
        beginInitial(durationMs) { initialUntil = performance.now() + durationMs; start(); },
        getCurrent() { return { x: currentX, y: currentY, tx: targetX, ty: targetY }; }
    };

    const getOffsets = (evt, el) => {
        const rect = el.getBoundingClientRect();
        return { x: evt.clientX - rect.left, y: evt.clientY - rect.top };
    };

    let enterTimerId = null;
    let leaveRafId = null;

    shell.addEventListener('pointerenter', (event) => {
        shell.classList.add('active');
        shell.classList.add('entering');
        if (enterTimerId) clearTimeout(enterTimerId);
        enterTimerId = setTimeout(() => shell.classList.remove('entering'), ANIMATION_CONFIG.ENTER_TRANSITION_MS);
        const { x, y } = getOffsets(event, shell);
        tiltEngine.setTarget(x, y);
    });

    shell.addEventListener('pointermove', (event) => {
        const { x, y } = getOffsets(event, shell);
        tiltEngine.setTarget(x, y);
    });

    shell.addEventListener('pointerleave', () => {
        tiltEngine.toCenter();
        const checkSettle = () => {
            const { x, y, tx, ty } = tiltEngine.getCurrent();
            const settled = Math.hypot(tx - x, ty - y) < 0.6;
            if (settled) {
                shell.classList.remove('active');
                leaveRafId = null;
            } else {
                leaveRafId = requestAnimationFrame(checkSettle);
            }
        };
        if (leaveRafId) cancelAnimationFrame(leaveRafId);
        leaveRafId = requestAnimationFrame(checkSettle);
    });

    const initialX = (shell.clientWidth || 0) - ANIMATION_CONFIG.INITIAL_X_OFFSET;
    const initialY = ANIMATION_CONFIG.INITIAL_Y_OFFSET;
    tiltEngine.setImmediate(initialX, initialY);
    tiltEngine.toCenter();
    tiltEngine.beginInitial(ANIMATION_CONFIG.INITIAL_DURATION);
}

function renderStockCard(data, prepend = false) {
    const template = document.getElementById('stock-card-template');
    const clone = template.content.cloneNode(true);
    const wrapper = clone.querySelector('.pc-card-wrapper');
    const shell = clone.querySelector('.pc-card-shell');
    const card = clone.querySelector('.stock-card');
    card.dataset.symbol = data.symbol; // Arama için kolay kontrol

    // Logo İşlemleri
    const logoUrl = data.profile.logo;
    const companyLogo = clone.querySelector('.company-logo');
    const bgWatermark = clone.querySelector('.card-watermark');

    if (logoUrl) {
        companyLogo.src = logoUrl;
        bgWatermark.src = logoUrl;
    } else {
        companyLogo.style.display = 'none';
        bgWatermark.style.display = 'none';
    }

    // Temel Bilgiler
    clone.querySelector('.company-name').textContent = data.profile.name || data.symbol;
    clone.querySelector('.ticker').textContent = data.symbol;

    // Fiyat Bilgileri (c: Güncel, pc: Önceki Kapanış, o: Açılış, d: Değişim, dp: Yüzdelik Değişim)
    const currentPrice = data.quote.c;
    const openPrice = data.quote.o;
    const prevClose = data.quote.pc;
    const highPrice = data.quote.h; // Günün Yükseği
    const lowPrice = data.quote.l;  // Günün Düşüğü
    const change = currentPrice - openPrice; // Açılışa göre değişim
    const changePercent = (change / openPrice) * 100;

    clone.querySelector('.current-price').textContent = `$${currentPrice.toFixed(2)}`;
    clone.querySelector('.prev-close').textContent = `$${prevClose.toFixed(2)}`;
    clone.querySelector('.open-price').textContent = `$${openPrice.toFixed(2)}`;

    // Add new high/low elements if they exist in the template
    const highEl = clone.querySelector('.high-price');
    const lowEl = clone.querySelector('.low-price');
    if (highEl) highEl.textContent = `$${highPrice.toFixed(2)}`;
    if (lowEl) lowEl.textContent = `$${lowPrice.toFixed(2)}`;

    // Değişim Yönü ve Renklendirme
    const changeEl = clone.querySelector('.price-change');
    const changeAmountEl = clone.querySelector('.change-amount');
    const iconEl = clone.querySelector('.price-change i');

    changeAmountEl.textContent = `${Math.abs(changePercent).toFixed(2)}%`;

    if (change >= 0) {
        card.classList.add('up-trend');
        iconEl.classList.add('fa-arrow-up');
    } else {
        card.classList.add('down-trend');
        iconEl.classList.add('fa-arrow-down');
    }

    // Analist Tavsiyeleri
    if (data.recommendation) {
        // strongBuy ve buy'ı toplayıp Al diyoruz, strongSell ve sell'i toplayıp Sat diyoruz
        const buyCount = (data.recommendation.strongBuy || 0) + (data.recommendation.buy || 0);
        const holdCount = data.recommendation.hold || 0;
        const sellCount = (data.recommendation.strongSell || 0) + (data.recommendation.sell || 0);

        clone.querySelector('.buy-count').textContent = buyCount;
        clone.querySelector('.hold-count').textContent = holdCount;
        clone.querySelector('.sell-count').textContent = sellCount;
    }

    // Haberler
    const newsList = clone.querySelector('.news-list');
    data.news.forEach(item => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = item.url;
        a.target = "_blank";
        a.textContent = item.headline;
        a.title = item.headline;
        li.appendChild(a);
        newsList.appendChild(li);
    });

    if (data.news.length === 0) {
        const li = document.createElement('li');
        li.textContent = "Güncel haber bulunamadı.";
        li.style.color = "var(--text-secondary)";
        li.style.fontSize = "0.9rem";
        newsList.appendChild(li);
    }

    // Analiz Metni Oluşturma ve Ekleme
    const analysisSection = clone.querySelector('.auto-analysis-text');
    if (analysisSection) {
        analysisSection.textContent = generateAnalysisText(data);
    }

    // Ekstra Finansal Metrikler
    const metricsGrid = clone.querySelector('.extra-metrics');
    if (metricsGrid && data.metrics) {
        metricsGrid.innerHTML = `
            <div class="metric"><span class="metric-label">Piyasa Değeri</span><span class="metric-value">${data.profile.marketCapitalization ? '$' + Math.round(data.profile.marketCapitalization).toLocaleString() + 'M' : 'N/A'}</span></div>
            <div class="metric"><span class="metric-label">P/E (F/K) Oranı</span><span class="metric-value">${data.metrics.peBasicExclExtraTTM ? data.metrics.peBasicExclExtraTTM.toFixed(2) : 'N/A'}</span></div>
            <div class="metric"><span class="metric-label">52H Zirve</span><span class="metric-value">${data.metrics['52WeekHigh'] ? '$' + data.metrics['52WeekHigh'].toFixed(2) : 'N/A'}</span></div>
            <div class="metric"><span class="metric-label">52H Dip</span><span class="metric-value">${data.metrics['52WeekLow'] ? '$' + data.metrics['52WeekLow'].toFixed(2) : 'N/A'}</span></div>
            <div class="metric"><span class="metric-label">Beta (Oynaklık)</span><span class="metric-value">${data.metrics.beta ? data.metrics.beta.toFixed(2) : 'N/A'}</span></div>
            <div class="metric"><span class="metric-label">Temettü Verimi</span><span class="metric-value">${data.metrics.dividendYieldIndicatedAnnual ? '%' + data.metrics.dividendYieldIndicatedAnnual.toFixed(2) : 'Yok'}</span></div>
        `;
    }

    const dashboard = document.getElementById('dashboard');
    if (prepend) {
        dashboard.insertBefore(wrapper, dashboard.firstChild);
    } else {
        dashboard.appendChild(wrapper);
    }

    const compassCanvas = wrapper.querySelector('.sparkline');
    if (compassCanvas && data.candle && data.candle.length > 0) {
        drawSparkline(compassCanvas, data.candle, change >= 0);
    }

    // Tilt efektini uygula
    applyTiltEffect(wrapper, shell);
}

async function handleSearch(query) {
    if (!query) return;
    const symbol = query.trim().toUpperCase();
    if (!symbol) return;

    // Eğer hisse zaten ekranda varsa
    const existingCard = document.querySelector(`.stock-card[data-symbol="${symbol}"]`);
    if (existingCard) {
        existingCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        existingCard.style.boxShadow = '0 0 20px 5px rgba(59, 130, 246, 0.5)';
        setTimeout(() => {
            existingCard.style.boxShadow = '';
        }, 2000);
        return;
    }

    const searchInput = document.getElementById('search-input');
    const btn = document.getElementById('search-btn');
    const originalText = btn.innerHTML;

    try {
        btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Adding...';
        btn.disabled = true;

        renderSkeletonCard(true); // Gösterge

        const data = await loadStockData(symbol);

        // Skeleton'u kaldır
        const dashboard = document.getElementById('dashboard');
        const firstChild = dashboard.firstElementChild;
        if (firstChild && firstChild.classList.contains('skeleton-wrapper')) {
            firstChild.remove();
        }

        // Basit bir doğrulama: profile nesnesinde ticker var mı kontrolü
        if (data && data.profile && Object.keys(data.profile).length > 0) {
            renderStockCard(data, true); // En başa ekle
            searchInput.value = '';
        } else {
            alert(`"${symbol}" sembolü bulunamadı veya desteklenmiyor. Lütfen geçerli bir borsa kodu girin.`);
        }
    } catch (error) {
        alert("Arama sırasında bir hata oluştu: " + error.message);
    } finally {
        btn.innerHTML = originalText;
        btn.disabled = false;
    }
}

async function init() {
    updateMarketStatus();
    setInterval(updateMarketStatus, 60000); // 1 dakikada bir NY saatini kontrol et

    const dashboard = document.getElementById('dashboard');
    const searchBtn = document.getElementById('search-btn');
    const searchInput = document.getElementById('search-input');

    // Arama Event Listenerları
    searchBtn.addEventListener('click', () => handleSearch(searchInput.value));
    searchInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleSearch(searchInput.value);
    });

    dashboard.innerHTML = '';
    SYMBOLS.forEach(() => renderSkeletonCard(false));

    try {
        const results = await Promise.all(SYMBOLS.map(loadStockData));
        dashboard.innerHTML = ''; // Temizle

        results.forEach(data => {
            if (data) renderStockCard(data);
        });
    } catch (error) {
        dashboard.innerHTML = `<p style="text-align:center; width:100%; color: var(--down-color);">Bir hata oluştu: ${error.message}</p>`;
    }
}

// Uygulamayı başlat
document.addEventListener('DOMContentLoaded', init);
