"""
Web Scraper Tool - Flask Backend
A powerful web scraping tool with a beautiful UI
"""

import os
import io
import json
import time
import uuid
import threading
from datetime import datetime
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from flask import Flask, jsonify, request, send_file
from flask_cors import CORS
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter

app = Flask(__name__, static_folder='static', static_url_path='')
CORS(app)

# In-memory job storage
jobs = {}
job_lock = threading.Lock()

HEADERS = {
    'User-Agent': (
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
        'AppleWebKit/537.36 (KHTML, like Gecko) '
        'Chrome/120.0.0.0 Safari/537.36'
    ),
    'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
}


def create_job(job_id: str, config: dict):
    with job_lock:
        jobs[job_id] = {
            'id': job_id,
            'status': 'pending',
            'progress': 0,
            'total': 0,
            'message': '準備中...',
            'data': [],
            'errors': [],
            'created_at': datetime.now().isoformat(),
            'finished_at': None,
            'config': config,
        }


def update_job(job_id: str, **kwargs):
    with job_lock:
        if job_id in jobs:
            jobs[job_id].update(kwargs)


def scrape_worker(job_id: str, config: dict):
    """Background worker that performs the scraping."""
    try:
        url = config['url']
        selectors = config.get('selectors', [])
        pages = config.get('pages', 1)
        delay = config.get('delay', 1.0)
        pagination_selector = config.get('pagination_selector', '')

        update_job(job_id, status='running', message='開始抓取...', total=pages)

        all_data = []
        current_url = url
        scraped_pages = 0
        errors = []

        for page_num in range(pages):
            if not current_url:
                break

            update_job(
                job_id,
                progress=page_num,
                message=f'正在抓取第 {page_num + 1} 頁...',
            )

            try:
                resp = requests.get(current_url, headers=HEADERS, timeout=15)
                resp.raise_for_status()
                resp.encoding = resp.apparent_encoding
                soup = BeautifulSoup(resp.text, 'lxml')

                if selectors:
                    page_rows = extract_by_selectors(soup, selectors, current_url, page_num + 1)
                else:
                    page_rows = extract_all_text(soup, current_url, page_num + 1)

                all_data.extend(page_rows)
                scraped_pages += 1

                # Find next page
                current_url = None
                if pagination_selector and page_num < pages - 1:
                    next_el = soup.select_one(pagination_selector)
                    if next_el and next_el.get('href'):
                        href = next_el['href']
                        current_url = urljoin(url, href)

                time.sleep(delay)

            except requests.RequestException as e:
                err_msg = f'第 {page_num + 1} 頁抓取失敗: {str(e)}'
                errors.append(err_msg)
                current_url = None

        update_job(
            job_id,
            status='done',
            progress=pages,
            message=f'完成！共抓取 {scraped_pages} 頁，{len(all_data)} 筆資料。',
            data=all_data,
            errors=errors,
            finished_at=datetime.now().isoformat(),
        )

    except Exception as e:
        update_job(
            job_id,
            status='error',
            message=f'發生錯誤: {str(e)}',
            finished_at=datetime.now().isoformat(),
        )


def extract_by_selectors(soup: BeautifulSoup, selectors: list, url: str, page: int) -> list:
    """Extract data using CSS selectors defined by the user."""
    rows = []
    # Find container rows using the first selector's container, or body
    containers = [soup]

    # If row selector provided, use it
    row_sel = next((s for s in selectors if s.get('role') == 'row'), None)
    if row_sel:
        containers = soup.select(row_sel['selector'])

    for container in containers:
        row = {'頁碼': page, '來源網址': url}
        for sel in selectors:
            if sel.get('role') == 'row':
                continue
            label = sel.get('label', sel['selector'])
            els = container.select(sel['selector'])
            if els:
                texts = [e.get_text(strip=True) for e in els]
                row[label] = ' | '.join(texts) if len(texts) > 1 else texts[0]
            else:
                row[label] = ''
        rows.append(row)

    return rows


def extract_all_text(soup: BeautifulSoup, url: str, page: int) -> list:
    """Generic extraction: grab all headings, paragraphs, links."""
    rows = []

    # Extract headings
    for tag in ['h1', 'h2', 'h3', 'h4']:
        for el in soup.find_all(tag):
            text = el.get_text(strip=True)
            if text:
                rows.append({'頁碼': page, '來源網址': url, '類型': tag.upper(), '內容': text, '連結': ''})

    # Extract paragraphs
    for el in soup.find_all('p'):
        text = el.get_text(strip=True)
        if text and len(text) > 20:
            rows.append({'頁碼': page, '來源網址': url, '類型': '段落', '內容': text[:500], '連結': ''})

    # Extract links
    for el in soup.find_all('a', href=True):
        text = el.get_text(strip=True)
        href = urljoin(url, el['href'])
        if text and href.startswith('http'):
            rows.append({'頁碼': page, '來源網址': url, '類型': '連結', '內容': text, '連結': href})

    return rows


def build_excel(data: list, job_config: dict) -> io.BytesIO:
    """Create a styled Excel workbook from scraped data."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = '爬蟲結果'

    if not data:
        ws['A1'] = '無資料'
        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)
        return buf

    headers = list(data[0].keys())

    # Style definitions
    header_fill = PatternFill(start_color='1E3A5F', end_color='1E3A5F', fill_type='solid')
    alt_fill = PatternFill(start_color='EBF2FF', end_color='EBF2FF', fill_type='solid')
    header_font = Font(name='微軟正黑體', bold=True, color='FFFFFF', size=11)
    cell_font = Font(name='微軟正黑體', size=10)
    center_align = Alignment(horizontal='center', vertical='center', wrap_text=True)
    left_align = Alignment(horizontal='left', vertical='center', wrap_text=True)
    thin_border = Border(
        left=Side(style='thin', color='CCCCCC'),
        right=Side(style='thin', color='CCCCCC'),
        top=Side(style='thin', color='CCCCCC'),
        bottom=Side(style='thin', color='CCCCCC'),
    )

    # Write header row
    for col_idx, header in enumerate(headers, 1):
        cell = ws.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = center_align
        cell.border = thin_border

    # Write data rows
    for row_idx, row in enumerate(data, 2):
        fill = alt_fill if row_idx % 2 == 0 else None
        for col_idx, header in enumerate(headers, 1):
            value = row.get(header, '')
            cell = ws.cell(row=row_idx, column=col_idx, value=value)
            cell.font = cell_font
            cell.alignment = left_align if col_idx > 2 else center_align
            cell.border = thin_border
            if fill:
                cell.fill = fill

    # Auto-fit columns
    for col_idx, header in enumerate(headers, 1):
        col_letter = get_column_letter(col_idx)
        max_len = len(str(header))
        for row in data:
            val = str(row.get(header, ''))
            max_len = max(max_len, min(len(val), 60))
        ws.column_dimensions[col_letter].width = max_len + 4

    # Freeze top row
    ws.freeze_panes = 'A2'

    # Add a summary sheet
    ws_info = wb.create_sheet(title='爬蟲資訊')
    info_rows = [
        ('爬蟲報告', ''),
        ('目標網址', job_config.get('url', '')),
        ('抓取頁數', job_config.get('pages', 1)),
        ('延遲秒數', job_config.get('delay', 1.0)),
        ('資料筆數', len(data)),
        ('產生時間', datetime.now().strftime('%Y-%m-%d %H:%M:%S')),
    ]
    for r, (k, v) in enumerate(info_rows, 1):
        ws_info.cell(row=r, column=1, value=k).font = Font(bold=True, name='微軟正黑體')
        ws_info.cell(row=r, column=2, value=v).font = Font(name='微軟正黑體')
    ws_info.column_dimensions['A'].width = 20
    ws_info.column_dimensions['B'].width = 50

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf


# ─── API Routes ────────────────────────────────────────────────────────────────

@app.route('/')
def index():
    return app.send_static_file('index.html')


@app.route('/api/preview', methods=['POST'])
def preview():
    """Quick preview: fetch the page and return a sample of data."""
    data = request.get_json(force=True)
    url = data.get('url', '').strip()
    if not url:
        return jsonify({'error': '請輸入網址'}), 400

    try:
        resp = requests.get(url, headers=HEADERS, timeout=12)
        resp.raise_for_status()
        resp.encoding = resp.apparent_encoding
        soup = BeautifulSoup(resp.text, 'lxml')

        # Basic page info
        title = soup.title.string.strip() if soup.title else '(無標題)'
        meta_desc = ''
        meta = soup.find('meta', attrs={'name': 'description'})
        if meta:
            meta_desc = meta.get('content', '')

        # Count elements
        counts = {
            'h1': len(soup.find_all('h1')),
            'h2': len(soup.find_all('h2')),
            'h3': len(soup.find_all('h3')),
            'p': len(soup.find_all('p')),
            'a': len(soup.find_all('a', href=True)),
            'img': len(soup.find_all('img')),
            'table': len(soup.find_all('table')),
            'li': len(soup.find_all('li')),
        }

        # Sample headings
        headings = []
        for tag in ['h1', 'h2', 'h3']:
            for el in soup.find_all(tag)[:5]:
                text = el.get_text(strip=True)
                if text:
                    headings.append({'tag': tag.upper(), 'text': text[:100]})

        # Sample links
        links = []
        for el in soup.find_all('a', href=True)[:10]:
            text = el.get_text(strip=True)
            href = urljoin(url, el['href'])
            if text and href.startswith('http'):
                links.append({'text': text[:80], 'href': href})

        return jsonify({
            'title': title,
            'description': meta_desc[:200],
            'url': url,
            'counts': counts,
            'headings': headings,
            'links': links,
        })

    except requests.RequestException as e:
        return jsonify({'error': f'無法連線到該網址: {str(e)}'}), 400


@app.route('/api/scrape', methods=['POST'])
def start_scrape():
    """Start a scraping job and return a job ID."""
    config = request.get_json(force=True)
    if not config.get('url'):
        return jsonify({'error': '請輸入網址'}), 400

    job_id = str(uuid.uuid4())
    create_job(job_id, config)

    thread = threading.Thread(target=scrape_worker, args=(job_id, config), daemon=True)
    thread.start()

    return jsonify({'job_id': job_id})


@app.route('/api/job/<job_id>', methods=['GET'])
def get_job(job_id: str):
    """Poll job status."""
    with job_lock:
        job = jobs.get(job_id)
    if not job:
        return jsonify({'error': '找不到任務'}), 404

    # Return a lightweight status (no data payload until done)
    result = {k: v for k, v in job.items() if k != 'data'}
    result['record_count'] = len(job.get('data', []))
    return jsonify(result)


@app.route('/api/job/<job_id>/download', methods=['GET'])
def download_excel(job_id: str):
    """Download scraped data as a styled Excel file."""
    with job_lock:
        job = jobs.get(job_id)

    if not job:
        return jsonify({'error': '找不到任務'}), 404
    if job['status'] != 'done':
        return jsonify({'error': '任務尚未完成'}), 400

    buf = build_excel(job['data'], job['config'])
    filename = f"爬蟲結果_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"

    return send_file(
        buf,
        as_attachment=True,
        download_name=filename,
        mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )


@app.route('/api/job/<job_id>/data', methods=['GET'])
def get_job_data(job_id: str):
    """Return JSON preview of scraped data (first 100 rows)."""
    with job_lock:
        job = jobs.get(job_id)
    if not job:
        return jsonify({'error': '找不到任務'}), 404

    data = job.get('data', [])
    return jsonify({'data': data[:100], 'total': len(data)})


if __name__ == '__main__':
    print('🕷️  Web Scraper Tool 啟動中...')
    print('📡  請用瀏覽器開啟: http://127.0.0.1:5000')
    app.run(debug=False, host='0.0.0.0', port=5000)
