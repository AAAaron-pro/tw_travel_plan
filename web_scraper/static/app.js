/* ============================================================
   WebScraper Pro — Frontend Logic
   ============================================================ */

const API = '';
let currentJobId = null;
let pollInterval = null;
let advancedOpen = false;
let selectorCount = 0;

// ─── Particles ───────────────────────────────────────────────

(function initParticles() {
  const container = document.getElementById('bgParticles');
  const colors = ['rgba(79,140,255,0.4)', 'rgba(124,58,237,0.4)', 'rgba(16,185,129,0.3)'];

  for (let i = 0; i < 25; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    const size = Math.random() * 3 + 1;
    p.style.cssText = `
      width:${size}px; height:${size}px;
      left:${Math.random() * 100}%;
      background:${colors[Math.floor(Math.random() * colors.length)]};
      animation-duration:${Math.random() * 20 + 15}s;
      animation-delay:${Math.random() * 20}s;
    `;
    container.appendChild(p);
  }
})();

// ─── Utilities ───────────────────────────────────────────────

function showToast(msg, duration = 3000) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), duration);
}

function setUrl(url) {
  document.getElementById('urlInput').value = url;
  document.getElementById('urlInput').focus();
}

function toggleAdvanced() {
  advancedOpen = !advancedOpen;
  const body = document.getElementById('advancedBody');
  const icon = document.getElementById('collapseIcon');
  body.classList.toggle('open', advancedOpen);
  icon.style.transform = advancedOpen ? 'rotate(180deg)' : '';
}

// ─── Preview ─────────────────────────────────────────────────

async function previewPage() {
  const url = document.getElementById('urlInput').value.trim();
  if (!url) { showToast('⚠️ 請先輸入網址'); return; }

  const btn = document.getElementById('previewBtn');
  btn.classList.add('loading');
  btn.innerHTML = '<span class="btn-icon">⏳</span> 載入中...';

  hideAll();

  try {
    const res = await fetch(`${API}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();

    if (data.error) throw new Error(data.error);

    renderPreview(data);
  } catch (e) {
    showError(e.message);
  } finally {
    btn.classList.remove('loading');
    btn.innerHTML = '<span class="btn-icon">🔍</span> 預覽';
  }
}

function renderPreview(data) {
  document.getElementById('previewTitle').textContent = data.title || '（無標題）';
  document.getElementById('previewUrl').textContent = data.url;
  document.getElementById('previewDesc').textContent = data.description || '（無描述）';

  // Count chips
  const counts = data.counts || {};
  const labels = { h1:'H1', h2:'H2', h3:'H3', p:'段落', a:'連結', img:'圖片', table:'表格', li:'列表項' };
  const chips = Object.entries(labels)
    .filter(([k]) => counts[k] > 0)
    .map(([k, label]) => `<span class="count-chip"><strong>${counts[k]}</strong>${label}</span>`)
    .join('');
  document.getElementById('elementCounts').innerHTML = chips;

  // Headings
  const headingsList = document.getElementById('headingsList');
  headingsList.innerHTML = (data.headings || []).map(h =>
    `<div class="heading-item">
       <span class="heading-tag tag-${h.tag}">${h.tag}</span>
       <span class="heading-text" title="${escHtml(h.text)}">${escHtml(h.text)}</span>
     </div>`
  ).join('') || '<div style="color:var(--text-muted);font-size:12px">無標題</div>';

  // Links
  const linksList = document.getElementById('linksList');
  linksList.innerHTML = (data.links || []).map(l =>
    `<div class="link-item">
       <a class="link-text" href="${escHtml(l.href)}" target="_blank" rel="noopener">${escHtml(l.text)}</a>
       <span class="link-href">${escHtml(l.href)}</span>
     </div>`
  ).join('') || '<div style="color:var(--text-muted);font-size:12px">無連結</div>';

  show('previewCard');
  hide('emptyState');
  showToast('✅ 網頁預覽完成！');
}

// ─── Scraping ─────────────────────────────────────────────────

async function startScrape() {
  const url = document.getElementById('urlInput').value.trim();
  if (!url) { showToast('⚠️ 請先輸入網址'); return; }

  const config = {
    url,
    pages: parseInt(document.getElementById('pagesInput').value) || 1,
    delay: parseFloat(document.getElementById('delayInput').value) || 1,
    pagination_selector: document.getElementById('paginationInput').value.trim(),
    selectors: collectSelectors(),
  };

  // UI state
  const startBtn = document.getElementById('startBtn');
  startBtn.classList.add('loading');
  startBtn.innerHTML = '<span class="start-icon">⏳</span><span>爬取中...</span>';

  hideAll();
  show('progressArea');
  hide('emptyState');

  try {
    const res = await fetch(`${API}/api/scrape`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    const data = await res.json();
    if (data.error) throw new Error(data.error);

    currentJobId = data.job_id;
    startPolling(config.pages);
  } catch (e) {
    showError(e.message);
    resetStartBtn();
  }
}

function collectSelectors() {
  const rows = document.querySelectorAll('.selector-row');
  const selectors = [];
  rows.forEach(row => {
    const inputs = row.querySelectorAll('.selector-input');
    const label = inputs[0]?.value.trim();
    const selector = inputs[1]?.value.trim();
    if (label && selector) selectors.push({ label, selector });
  });
  return selectors;
}

function addSelector() {
  selectorCount++;
  const list = document.getElementById('selectorList');
  const row = document.createElement('div');
  row.className = 'selector-row';
  row.id = `selRow_${selectorCount}`;
  row.innerHTML = `
    <input class="selector-input" type="text" placeholder="欄位名稱" />
    <input class="selector-input" type="text" placeholder="CSS Selector" />
    <button class="btn-remove-selector" onclick="removeSelector('selRow_${selectorCount}')">✕</button>
  `;
  list.appendChild(row);
  row.animate([{ opacity: 0, transform: 'translateY(-8px)' }, { opacity: 1, transform: 'none' }], { duration: 250 });
}

function removeSelector(id) {
  const el = document.getElementById(id);
  if (el) el.remove();
}

// ─── Polling ──────────────────────────────────────────────────

function startPolling(totalPages) {
  if (pollInterval) clearInterval(pollInterval);
  pollInterval = setInterval(() => pollJob(totalPages), 1000);
}

async function pollJob(totalPages) {
  if (!currentJobId) return;

  try {
    const res = await fetch(`${API}/api/job/${currentJobId}`);
    const job = await res.json();

    updateProgress(job, totalPages);

    if (job.status === 'done') {
      clearInterval(pollInterval);
      await loadTableData();
      resetStartBtn();
      showToast(`🎉 完成！共 ${job.record_count} 筆資料`);
    } else if (job.status === 'error') {
      clearInterval(pollInterval);
      showError(job.message);
      resetStartBtn();
    }
  } catch (e) {
    console.error('Poll error:', e);
  }
}

function updateProgress(job, totalPages) {
  const pct = totalPages > 0 ? Math.round((job.progress / totalPages) * 100) : 0;
  document.getElementById('progressBar').style.width = `${Math.min(pct, 100)}%`;
  document.getElementById('statusText').textContent = job.message || '處理中...';

  const meta = document.getElementById('progressMeta');
  meta.textContent = `已抓取 ${job.record_count || 0} 筆資料` +
    (job.errors?.length ? ` ｜ ${job.errors.length} 個錯誤` : '');

  const indicator = document.getElementById('statusIndicator');
  indicator.className = 'status-indicator' + (job.status === 'done' ? ' done' : job.status === 'error' ? ' error' : '');
}

async function loadTableData() {
  if (!currentJobId) return;

  try {
    const res = await fetch(`${API}/api/job/${currentJobId}/data`);
    const result = await res.json();

    if (!result.data || result.data.length === 0) {
      document.getElementById('statusText').textContent = '完成，但未抓到任何資料。';
      return;
    }

    renderTable(result.data, result.total);
    show('tableWrap');
    show('resultActions');
  } catch (e) {
    console.error('Load table error:', e);
  }
}

function renderTable(data, total) {
  if (!data.length) return;

  const headers = Object.keys(data[0]);
  const thead = document.getElementById('tableHead');
  const tbody = document.getElementById('tableBody');

  thead.innerHTML = `<tr>${headers.map(h => `<th>${escHtml(h)}</th>`).join('')}</tr>`;
  tbody.innerHTML = data.map(row =>
    `<tr>${headers.map(h => `<td title="${escHtml(String(row[h] || ''))}">${escHtml(String(row[h] || ''))}</td>`).join('')}</tr>`
  ).join('');

  document.getElementById('tableTitle').textContent = `資料預覽（顯示前 ${data.length} 筆）`;
  document.getElementById('tableCount').textContent = `共 ${total} 筆`;
}

// ─── Download ─────────────────────────────────────────────────

function downloadExcel() {
  if (!currentJobId) { showToast('⚠️ 尚無資料可下載'); return; }
  const url = `${API}/api/job/${currentJobId}/download`;
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast('📥 Excel 檔案下載中...');
}

// ─── UI Helpers ───────────────────────────────────────────────

function show(id) { const el = document.getElementById(id); if (el) el.style.display = ''; }
function hide(id) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }

function hideAll() {
  hide('previewCard');
  hide('progressArea');
  hide('tableWrap');
  hide('resultActions');
  hide('errorState');
  hide('emptyState');
}

function showError(msg) {
  hideAll();
  document.getElementById('errorDesc').textContent = msg;
  show('errorState');
}

function resetStartBtn() {
  const btn = document.getElementById('startBtn');
  btn.classList.remove('loading');
  btn.innerHTML = '<span class="start-icon">🚀</span><span>開始爬取</span>';
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Keyboard shortcuts ───────────────────────────────────────

document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.ctrlKey) startScrape();
  if (e.key === 'p' && e.ctrlKey) { e.preventDefault(); previewPage(); }
});

// Allow pressing Enter in URL input to preview
document.getElementById('urlInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') previewPage();
});

// Initialize empty state
show('emptyState');
