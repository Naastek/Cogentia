/** Trusted browser-only layout code. Source values never enter this script. */
export const assessmentPaginationScript = String.raw`(() => {
  'use strict';
  const source = document.getElementById('assessment-source');
  const pages = document.getElementById('assessment-pages');
  const status = document.getElementById('pagination-status');
  const printButton = document.getElementById('print-document');
  const segmenter = new Intl.Segmenter('zh', { granularity: 'grapheme' });
  const characters = text => Array.from(segmenter.segment(text), part => part.segment);
  let running = false;
  function paginate() {
    if (running) return;
    running = true;
    document.documentElement.dataset.pagination = 'loading';
    pages.replaceChildren();
    try {
      for (const section of source.content.children) {
        const table = section.querySelector('.assessment-table');
        let page, body, currentTable;
        let sectionPage = 0;
        function newPage() {
          page = document.createElement('article');
          page.className = section.className;
          page.dataset.section = section.querySelector('.section-title').textContent;
          const header = section.querySelector('.page-header').cloneNode(true);
          const sectionTitle = section.querySelector('.section-title').cloneNode(true);
          if (sectionPage++) sectionTitle.append('（续）');
          page.append(header, section.querySelector('.metadata').cloneNode(true), sectionTitle);
          body = document.createElement('div');
          body.className = 'page-body';
          page.append(body, section.querySelector('.page-footer').cloneNode(true));
          pages.append(page);
          if (body.clientHeight < 100) throw new Error('人员信息过长，无法保留正文和签字空间。');
          currentTable = null;
          if (table) attachTable();
        }
        function hasContent() { return Array.from(body.children).some(child => child !== currentTable || currentTable.tBodies[0].rows.length > 0); }
        function fits() { return body.scrollHeight <= body.clientHeight; }
        function attachTable() {
          if (currentTable) return;
          currentTable = table.cloneNode(false);
          currentTable.append(table.querySelector('colgroup').cloneNode(true), table.querySelector('thead').cloneNode(true), document.createElement('tbody'));
          body.append(currentTable);
        }
        function fitItemName(row) {
          const cell = row.querySelector('.item-name');
          const label = cell?.querySelector('span');
          if (!label) return;
          const style = getComputedStyle(cell);
          const available = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          if (available > 0 && label.scrollWidth > available) {
            const scale = available / label.scrollWidth;
            if (scale < 0.8) throw new Error('考核项目名称过长，无法以清晰的单行完整显示；请将详细说明移至目标与评价规则。');
            label.style.transformOrigin = 'left center';
            label.style.transform = 'scaleX(' + scale + ')';
            label.style.width = available + 'px';
          }
        }
        function removeEmptyTable() {
          if (currentTable && !currentTable.tBodies[0].rows.length) {
            currentTable.remove(); currentTable = null;
          }
        }
        // Find a Unicode-safe prefix that fits in the actual rendered geometry.
        function fittingPrefix(chars, setText) {
          let low = 0, high = chars.length;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            setText(chars.slice(0, mid).join(''));
            if (fits()) low = mid; else high = mid - 1;
          }
          setText(chars.slice(0, low).join(''));
          return low;
        }
        function addRow(original) {
          attachTable();
          const row = original.cloneNode(true);
          currentTable.tBodies[0].append(row);
          fitItemName(row);
          if (fits()) return;
          row.remove(); removeEmptyTable();
          // Keep a trailing Total with the preceding item when both fit on a
          // fresh page. Do not strand the summary after a full table page.
          if (original.classList.contains('business-total') && currentTable?.tBodies[0].rows.length > 1) {
            const previous = currentTable.tBodies[0].lastElementChild;
            const previousPage = page, previousBody = body, previousTable = currentTable;
            previous.remove();
            newPage();
            currentTable.tBodies[0].append(previous, row);
            if (fits()) return;
            // A tall item and summary cannot share a page. Restore the item
            // instead of introducing an extra page with no layout benefit.
            page.remove(); sectionPage--;
            page = previousPage; body = previousBody; currentTable = previousTable;
            currentTable.tBodies[0].append(previous);
            row.remove();
          }
          if (hasContent()) { newPage(); attachTable(); }
          else attachTable();
          currentTable.tBodies[0].append(row);
          fitItemName(row);
          if (fits()) return;
          // A single source row exceeds a whole page. Split cell text, never discard it.
          row.remove();
          const remaining = Array.from(original.cells, cell => characters(cell.textContent));
          let continuation = false;
          while (remaining.some(chars => chars.length)) {
            const fragment = original.cloneNode(true);
            if (continuation) {
              fragment.dataset.continuation = 'true';
              fragment.cells[0].dataset.itemNumber = original.cells[0].textContent;
            }
            for (const cell of fragment.cells) cell.replaceChildren();
            currentTable.tBodies[0].append(fragment);
            let consumed = 0;
            remaining.forEach((chars, index) => {
              const count = fittingPrefix(chars, text => { const cell = fragment.cells[index]; if (cell.classList.contains('item-name')) { const label = document.createElement('span'); label.textContent = text; cell.replaceChildren(label); fitItemName(fragment); } else cell.textContent = text; });
              chars.splice(0, count); consumed += count;
            });
            if (!consumed || !fits()) throw new Error('单项内容无法在当前版式中分页。');
            if (remaining.some(chars => chars.length)) { newPage(); attachTable(); continuation = true; }
          }
        }
        function addBlock(original) {
          let block = original.cloneNode(true);
          body.append(block);
          if (fits()) return;
          block.remove();
          // Keep the final item, Total and its explanation together when the
          // explanation alone would otherwise create an almost empty page.
          if (original.classList.contains('rule-note') && body.lastElementChild === currentTable && currentTable?.tBodies[0].rows.length > 1) {
            const rows = Array.from(currentTable.tBodies[0].rows);
            const tail = rows.slice(rows.at(-1).classList.contains('business-total') ? -2 : -1);
            const previousPage = page, previousBody = body, previousTable = currentTable;
            tail.forEach(row => row.remove());
            newPage();
            currentTable.tBodies[0].append(...tail);
            body.append(block);
            if (fits()) return;
            // A tall final item may prevent the group from fitting. Preserve
            // its original placement and let the explanation flow normally.
            block.remove(); page.remove(); sectionPage--;
            page = previousPage; body = previousBody; currentTable = previousTable;
            currentTable.tBodies[0].append(...tail);
          }
          if (hasContent()) { newPage(); removeEmptyTable(); }
          body.append(block);
          if (fits()) return;
          block.remove();
          if (original.classList.contains('notes')) {
            for (const item of original.querySelectorAll('li')) {
              const note = original.cloneNode(false);
              note.append(original.querySelector('h2').cloneNode(true));
              const list = document.createElement('ol');
              list.append(item.cloneNode(true)); note.append(list);
              addTextBlock(note, '.note-text');
            }
          } else if (original.children.length === 0) {
            addTextBlock(original, null);
          } else {
            throw new Error('汇总内容过长，无法完整排入页面。');
          }
        }
        function addTextBlock(original, selector) {
          const target = selector ? original.querySelector(selector) : original;
          const remaining = characters(target.textContent);
          let continuation = false;
          while (remaining.length) {
            const block = original.cloneNode(true);
            if (continuation) block.dataset.continuation = 'true';
            const fragment = selector ? block.querySelector(selector) : block;
            fragment.textContent = remaining.join('');
            body.append(block);
            if (fits()) return;
            block.remove();
            if (hasContent()) { newPage(); removeEmptyTable(); }
            body.append(block);
            const count = fittingPrefix(remaining, text => { fragment.textContent = text; });
            if (!count) throw new Error('注释内容无法在当前版式中分页。');
            remaining.splice(0, count);
            if (remaining.length) { newPage(); removeEmptyTable(); continuation = true; }
          }
        }
        newPage();
        for (const child of section.children) {
          if (child.matches('.page-header,.metadata,.section-title,.page-footer')) continue;
          if (child === table) for (const row of table.tBodies[0].rows) addRow(row);
          else addBlock(child);
        }
      }
      const total = pages.children.length;
      Array.from(pages.children).forEach((page, index) => {
        page.querySelector('.folio').textContent = '第 ' + (index + 1) + ' 页 / 共 ' + total + ' 页';
      });
      status.hidden = true;
      document.documentElement.dataset.pagination = 'ready';
      printButton.disabled = false;
    } catch (error) {
      pages.replaceChildren();
      status.hidden = false;
      status.textContent = '文档分页未完成：' + error.message + ' 请联系管理员检查来源内容后再打印。';
      document.documentElement.dataset.pagination = 'error';
      printButton.disabled = true;
    } finally { running = false; }
  }
  if (window.self === window.top) document.querySelector('.print-toolbar').hidden = false;
  printButton.addEventListener('click', async () => {
    await document.fonts.ready;
    paginate();
    if (document.documentElement.dataset.pagination === 'ready') window.print();
  });
  window.addEventListener('beforeprint', paginate);
  // Headings are initially inside an inert template: fonts.ready alone would
  // resolve before their fonts start loading, yielding fallback-font geometry.
  const displayText = Array.from(source.content.querySelectorAll('.page-header, .section-title, .distribution h2'), node => node.textContent).join('');
  document.fonts.load('600 18pt "Assessment Display"', displayText)
    .then(() => document.fonts.ready).then(paginate).catch(() => {
      document.documentElement.dataset.pagination = 'error';
      status.hidden = false;
      status.textContent = '文档字体加载失败，请刷新后重试。';
      printButton.disabled = true;
    });
})();`;
