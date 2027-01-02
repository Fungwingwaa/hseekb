/*!
 * docsify-dtable v1.2.0
 * 一个为 docsify + docsify-themeable 打造的增强表格插件
 *
 * 功能：
 *   - 固定表头（sticky，多行复杂表头也支持）
 *   - 复杂表头 / colspan / rowspan（Markdown 表格与原生 HTML <table> 均可）
 *   - 自动测量并优化列宽（canvas 精确测宽，中英文混排友好）
 *   - 排序（数字 / 日期 / 中文文本自动识别，空值垫底）
 *   - 列筛选（多选 + 选项搜索 + 计数）
 *   - 全表搜索（工具栏搜索框，rowspan 行组整体匹配）
 *   - 三种展示模式：限高滚动 / 分页 / 不限高度（自然展开），支持表级 data-mode 覆盖
 *   - 计数开关（count: false 隐藏「共 N 条」）
 *   - 计数口径（countMode: 'first-column' 按第一列统计，跨列标题行不计；
 *     'row' 按数据行统计；'group' 按逻辑行组统计）
 *   - 列级文本对齐（表头 data-align="center|left|right"，整列生效；
 *     与 th 自身的 style="text-align:..." / align 属性互不影响）
 *   - 跨列表头（th[colspan]）同样支持 data-align / data-width：
 *       data-align  扩散到该组覆盖的所有列（表头子标题 + 表体 + 表尾）
 *       data-width  约束该组「总宽」，组内列按内容需要分摊
 *   - 列宽设置（th data-width）：
 *       "120" / "120px" 绝对宽，桌面端与移动端严格一致
 *       "20%"           相对宽，按可用宽度（--content-max-width 或容器）等比缩放
 *     表格整体宽度上限为 --content-max-width，放不下时横向滚动
 *
 * 兼容性：
 *   - docsify 4.x + docsify-themeable 0.x（亮色 / 暗色主题自动适配）
 *   - 样式全部作用域隔离（.dtable-scope 前缀），不会污染主题原生表格
 *   - 建议在 $docsify 配置中设置 themeable.responsiveTables = false
 *     （插件对未关闭的情况也做了自动接管处理）
 *
 * 用法：在 docsify.min.js 之后引入本文件即可自动注册：
 *   <script src="docsify-dtable.js"></script>
 *
 * 全局配置示例：
 *   window.$docsify = {
 *     dtable: { mode: 'scroll', maxHeight: 480, pageSize: 15, count: true }
 *   };
 *
 * 表级覆盖：在 <table> 标签或表头单元格上写 data-* 属性，见文档《表格书写规范.md》：
 *   <table data-mode="full">            不限高度，表格按内容自然展开
 *   <table data-mode="scroll" data-max-height="600">
 *   <table data-count="false">          关闭工具栏计数
 *   <table data-count-mode="row">       改用「按数据行」口径计数
 *   <th data-align="center">            该列（表头 + 表体）文本居中
 *   <th style="text-align:center">       仅该表头单元格居中（不扩散到表体）
 *   <th data-width="120">               该列固定 120px（桌面 / 移动端一致）
 *   <th data-width="20%">               该列占可用宽度 20%（随屏宽等比缩放）
 *   <th colspan="2" data-align="center">  合并标题下的两列一起居中
 *   <th colspan="2" data-width="300">     合并标题下的两列合计 300px（按内容需要在组内分摊）
 *
 * 跨列（colspan）表头说明：
 *   1. 组宽是「整组总宽」而非每列宽度；如 <th colspan="2" data-width="300">
 *      表示覆盖的两列合计 300px，具体怎么分由内容需要决定。
 *   2. 组内子列若另写了 data-width，先满足子列，余量再分给其余列；
 *      例如组宽 400 + 子列 150，则剩下的一列得 250。
 *   3. 组宽有下限 minColWidth × 列数，避免窄屏上标题被压成竖排。
 *   4. 子列自带 data-align 时以子列为准（细分优先于整组）。
 *   5. 跨列单元格不参与排序 / 筛选（无法对应到单一数据列）。
 *   6. 表格自带 colgroup 时列宽仍以 colgroup 为准（与单列 data-width 一致）。
 */
(function (global) {
  'use strict';

  var VERSION = '1.2.0';
  var DOC = document;

  /* ======================================================================
   * 默认配置
   * ==================================================================== */
  var DEFAULTS = {
    auto: true,             // 自动增强页面内所有表格（false 时只增强 class 含 dtable 的表格）
    mode: 'scroll',         // 'scroll' = 限高滚动 + 固定表头；'pagination' = 分页；'full' = 不限高度
    maxHeight: 480,         // scroll 模式的表体最大高度（px），0 表示不限高（等价于 full）
    pageSize: 15,           // pagination 模式每页行组数
    pageSizeOptions: [10, 15, 25, 50, 100],
    pagerCount: 5,          // 分页器可见页码数（奇数）
    sortable: true,         // 允许排序
    filterable: true,       // 允许列筛选
    searchable: true,       // 显示工具栏搜索框
    count: true,            // 显示工具栏计数（共 N 条 / 筛选出 a / b 条）
    countMode: 'first-column', // 计数基准：'first-column' = 按第一列统计，colspan 行不计；
                               //           'group' = 按逻辑行组统计（旧行为，colspan 行也算 1 条）
    fitWidth: true,         // 列宽自动撑满容器（false 时列宽按内容自适应，不拉伸）
    minColWidth: 64,        // 最小列宽 px
    maxColWidth: 360,       // 最大列宽 px
    stripe: true,           // 斑马纹（跟随主题变量）
    lang: null              // 文案覆盖，如 { searchPlaceholder: 'Search…' }
  };

  var LANG = {
    searchPlaceholder: '搜索此表格…',
    filterPlaceholder: '搜索选项…',
    total: '共 {n} 条',
    filteredTotal: '筛选出 {n} / {m} 条',
    range: '第 {a}–{b} 条 / 共 {n} 条',
    empty: '暂无匹配数据',
    pageSize: '每页 {n} 条',
    clear: '清除',
    selectAll: '全选',
    blank: '(空白)',
    sort: '排序',
    filter: '筛选',
    first: '首页',
    last: '末页',
    prev: '上一页',
    next: '下一页'
  };

  /* ======================================================================
   * 工具函数
   * ==================================================================== */
  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  function debounce(fn, ms) {
    var timer = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  // 单元格文本（统一全角空格处理 + 去首尾空白）
  function textOf(el) {
    return (el.textContent || '').replace(/\u00a0/g, ' ').trim();
  }

  // 收集单元格内"视觉行"文本（<br> 与块级元素分行），用于列宽测量
  function cellLines(el) {
    var lines = [''];
    (function walk(node) {
      toArray(node.childNodes).forEach(function (n) {
        if (n.nodeType === 3) {
          lines[lines.length - 1] += n.data;
        } else if (n.tagName === 'BR') {
          lines.push('');
        } else {
          var d = 'inline';
          try { d = global.getComputedStyle(n).display; } catch (e) { /* 未知则按行内处理 */ }
          if (/^(block|flex|grid|table|table-row|table-cell|list-item|flow-root)/.test(d)) {
            lines.push('');
            walk(n);
            lines.push('');
          } else {
            walk(n);
          }
        }
      });
    })(el);
    return lines
      .map(function (s) { return s.replace(/\s+/g, ' ').trim(); })
      .filter(function (s) { return s.length > 0; });
  }

  // 严格数字识别：整串为「数字 + 可选前后缀（货币/百分号/单位/括号负数）」才算数字
  var NUM_FULL_RE = /^\s*[-+（(]?[\d,，]+(?:\.\d+)?\s*(?:%|‰|￥|¥|\$|€|£|万|亿|k|K|m|M|g|G|个|件|人|天|次|分|秒|年|月|日|周|时|小时|分钟|元|次)?[)）]?\s*$/;
  function parseNum(s) {
    var str = String(s == null ? '' : s).trim();
    if (!str || !NUM_FULL_RE.test(str)) return null;
    var neg = /[（(]/.test(str) && /[)）]/.test(str);
    var m = str.replace(/[,，\s]/g, '').match(/-?\d+(?:\.\d+)?/);
    if (!m) return null;
    var v = parseFloat(m[0]);
    return neg ? -v : v;
  }

  // 日期识别：2024-01-02 / 2024/1/2 / 2024.1.2 / 2024年1月2日（可带 时:分[:秒]）
  var DATE_RE = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?([ T]+\d{1,2}:\d{2}(?::\d{2})?)?$/;
  function parseDate(s) {
    var str = String(s == null ? '' : s).trim();
    var m = DATE_RE.exec(str);
    if (!m) return null;
    var t = 0, hh = 0, mm = 0;
    if (m[4]) {
      var parts = m[4].trim().split(/[: T]+/).filter(Boolean);
      hh = parseInt(parts[0], 10) || 0;
      mm = parseInt(parts[1], 10) || 0;
      t = parseInt(parts[2], 10) || 0;
    }
    var d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), hh, mm, t);
    return isNaN(d.getTime()) ? null : d.getTime();
  }

  // 依据抽样值自动判断列类型：number > date > string
  function detectType(values) {
    var nonEmpty = values.filter(function (v) { return v !== ''; });
    if (!nonEmpty.length) return 'string';
    var allNum = nonEmpty.every(function (v) { return parseNum(v) !== null; });
    if (allNum) return 'number';
    var allDate = nonEmpty.every(function (v) { return parseDate(v) !== null; });
    if (allDate) return 'date';
    return 'string';
  }

  // 值比较（升序）；空值恒垫底
  function compareValues(a, b, type) {
    var aNull = a == null, bNull = b == null;
    if (aNull && bNull) return 0;
    if (aNull) return 1;
    if (bNull) return -1;
    if (type === 'number' || type === 'date') return a.v - b.v;
    return String(a.raw).localeCompare(String(b.raw), 'zh-CN');
  }

  function parseValue(raw, type) {
    if (raw === '' || raw == null) return null;
    if (type === 'number') { var n = parseNum(raw); return n === null ? { v: 0, raw: raw, miss: true } : { v: n, raw: raw }; }
    if (type === 'date') { var d = parseDate(raw); return d === null ? { v: 0, raw: raw, miss: true } : { v: d, raw: raw }; }
    return { v: 0, raw: raw };
  }

  // 共享 canvas，用于精确测量文本像素宽度（中英文混排友好）
  var _measureCanvas = null;
  function measureText(text, font) {
    if (!_measureCanvas) _measureCanvas = DOC.createElement('canvas');
    var ctx = _measureCanvas.getContext('2d');
    try { ctx.font = font; } catch (e) { /* 字体串异常时退回默认 */ }
    return ctx.measureText(text).width;
  }

  function cssFontOf(el) {
    var cs = global.getComputedStyle(el);
    return (cs.fontStyle || 'normal') + ' ' + (cs.fontWeight || '400') + ' ' +
      (cs.fontSize || '14px') + ' ' + (cs.fontFamily || 'sans-serif');
  }

  // 表格宽度上限 = 桌面端内容区最大宽度（docsify-themeable 的 --content-max-width，
  // 由 .markdown-section 的 max-width 承载）。
  // table-layout:fixed + colgroup 下浏览器会忽略 table 自身的 max-width，
  // 必须在列宽计算时把该上限夹进去。
  // 注意：直接读 computed max-width（浏览器已解析为 px），不要自己解析 62em ——
  // 自定义属性里的 em 会按「读取元素」的 font-size 解析，与 .markdown-section
  // 的实际基准不同，会算出偏小值导致表格右侧留白。
  // 找不到或为 none 时返回 0（不限制）。
  function contentMaxWidth() {
    var node = DOC.querySelector('.markdown-section');
    if (!node) return 0;
    var mw = global.getComputedStyle(node).maxWidth;
    var px = parseFloat(mw);
    return (/px$/i.test(mw) && isFinite(px) && px > 0) ? px : 0;
  }

  /* ======================================================================
   * 网格构建：把 <tr> 序列解析成 row x col 的占位矩阵，
   * 正确处理 colspan / rowspan（兼容浏览器对 cellIndex 的不准确计数）
   * ==================================================================== */
  function buildGrid(trs) {
    var matrix = [];
    trs.forEach(function (tr, r) {
      if (!matrix[r]) matrix[r] = [];
      var c = 0;
      toArray(tr.cells).forEach(function (cell) {
        while (matrix[r][c]) c++; // 跳过被上方 rowspan 占据的列
        var cs = cell.colSpan || 1;
        var rs = cell.rowSpan || 1;
        if (cs < 1) cs = 1;
        if (rs < 1) rs = 1;
        for (var i = 0; i < rs; i++) {
          if (!matrix[r + i]) matrix[r + i] = [];
          for (var j = 0; j < cs; j++) matrix[r + i][c + j] = cell;
        }
        // 在元素上记录起始坐标，供后续取值使用
        cell.__dt = { row: r, col: c, rs: rs, cs: cs };
        c += cs;
      });
    });
    return matrix;
  }

  function gridCols(matrix) {
    var n = 0;
    matrix.forEach(function (row) { n = Math.max(n, row.length); });
    return n;
  }

  /* ======================================================================
   * 搜索高亮：仅在文本节点层包裹 <mark class="dtable-mark">，
   * 不改动既有内联标签（<code> / <a> / <br> 等）与单元格结构；
   * 全程使用 DOM API，无 innerHTML 注入，天然防 XSS。
   * ==================================================================== */
  function highlightIn(el, q) {
    var walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT, null, false);
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (node) {
      if (!node.data || !node.parentNode) return;
      var lower = node.data.toLowerCase();
      if (lower.indexOf(q) < 0) return;
      var segs = [];
      var rest = node;
      var idx = rest.data.toLowerCase().indexOf(q);
      while (idx >= 0 && rest.data) {
        var after = rest.splitText(idx + q.length);
        var seg = rest.splitText(idx); // 匹配段
        segs.push(seg);
        rest = after;
        idx = rest.data.toLowerCase().indexOf(q);
      }
      segs.forEach(function (seg) {
        var mark = DOC.createElement('mark');
        mark.className = 'dtable-mark';
        seg.parentNode.replaceChild(mark, seg);
        mark.appendChild(seg);
      });
    });
  }

  function clearHighlight(el) {
    if (!el) return;
    toArray(el.querySelectorAll('mark.dtable-mark')).forEach(function (mark) {
      var parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
      parent.removeChild(mark);
    });
    if (el.normalize) el.normalize(); // 合并被拆分的相邻文本节点
  }

  // 查找 table 直接子级的所有 colgroup。
  // 注意：HTMLTableElement 没有 colGroup 属性（只有 tHead / tFoot / caption），
  // 早期版本误用了这个不存在的 API，导致每次布局制建新 colgroup 而旧的水不清理，
  // 多份列定义叠加使表格宽度成倍膨胀（列数 ×N）——务必用本函数操作 colgroup。
  function findColgroups(table) {
    return toArray(table.children).filter(function (el) {
      return el.tagName === 'COLGROUP';
    });
  }

  // 解析 th[data-width]：支持三种写法
  //   data-width="120"     → 120px（数字，默认按 px）
  //   data-width="120px"   → 120px
  //   data-width="20%"     → 可用宽度的 20%（随视口缩放）
  // 返回 { px: 120 } / { pct: 20 }，非法值返回 null。
  function parseColWidth(raw) {
    if (raw == null) return null;
    var s = String(raw).trim();
    if (!s) return null;
    var n = parseFloat(s);
    if (!isFinite(n) || n <= 0) return null;
    return /%$/.test(s) ? { pct: n } : { px: n };
  }

  // 列对齐：只有 data-align 表示「整列对齐」，会同时作用于表头与表体。
  // <th align="..."> 与 <th style="text-align:...">（marked 由 Markdown 对齐语法生成，
  // 或用户手写）只表示「该单元格自身」的对齐，绝不能扩散到整列。
  function resolveColumnAlign(th) {
    var v = (th.getAttribute('data-align') || '').toLowerCase().trim();
    return (v === 'center' || v === 'right' || v === 'left') ? v : null;
  }

  // 单元格是否已自带对齐（原生 align 属性或内联 text-align）
  function hasOwnAlign(th) {
    return !!(th.getAttribute('align') || /text-align\s*:/i.test(th.getAttribute('style') || ''));
  }

  /* ======================================================================
   * 增强器
   * ==================================================================== */
  function DTable(table, opts) {
    this.table = table;
    this.opts = opts;
    this.lang = assign({}, LANG, opts.lang || {});
    this.state = {
      sortCol: null,     // 排序列（grid 列号）
      sortDir: 1,        // 1 升序 / -1 降序
      filters: {},       // col -> Set(选中值)
      search: '',
      page: 1,
      pageSize: opts.pageSize
    };
    this._popover = null;
    this._ro = null;
  }

  function assign(target) {
    toArray(arguments).slice(1).forEach(function (src) {
      if (src) Object.keys(src).forEach(function (k) { target[k] = src[k]; });
    });
    return target;
  }

  /* ---------------- 1. 结构规范化 ---------------- */
  DTable.prototype.normalize = function () {
    var table = this.table;

    // 无 thead 且首行含 th：提升为表头（docsify 的 markdown 表格自带 thead，此处兜底 HTML 写法）
    if (!table.tHead) {
      var tb = table.tBodies[0];
      if (tb && tb.rows[0] && toArray(tb.rows[0].cells).some(function (c) { return c.tagName === 'TH'; })) {
        var thead = DOC.createElement('thead');
        thead.appendChild(tb.rows[0]);
        table.insertBefore(thead, table.firstChild);
      }
    }
    // 合并多个 tbody 到第一个
    if (table.tBodies.length > 1) {
      var first = table.tBodies[0];
      toArray(table.tBodies).slice(1).forEach(function (tb2) {
        toArray(tb2.rows).forEach(function (tr) { first.appendChild(tr); });
        table.removeChild(tb2);
      });
    }

    this.thead = table.tHead;
    this.tbody = table.tBodies[0] || null;
    this.tfoot = table.tFoot;
    this.headRows = this.thead ? toArray(this.thead.rows) : [];
    this.footRows = this.tfoot ? toArray(this.tfoot.rows) : [];
    this.bodyRows = this.tbody ? toArray(this.tbody.rows) : [];
  };

  /* ---------------- 2. 数据模型 ---------------- */
  DTable.prototype.buildModel = function () {
    var self = this;

    this.headMatrix = buildGrid(this.headRows);
    this.bodyMatrix = buildGrid(this.bodyRows);
    this.footMatrix = buildGrid(this.footRows);
    this.colCount = Math.max(gridCols(this.headMatrix), gridCols(this.bodyMatrix), gridCols(this.footMatrix));

    // 表格外框（上 / 左 / 下）统一由 applyEdgeClasses() 按网格坐标 + 可见性判定
    this.applyEdgeClasses();

    // ---- 叶子列：表头最后一行中 colspan===1 的单元格可参与排序/筛选 ----
    this.leafCols = [];
    var last = this.headMatrix.length - 1;
    if (last >= 0) {
      for (var c = 0; c < this.colCount; c++) {
        var cell = this.headMatrix[last][c];
        if (cell && cell.__dt && cell.__dt.cs === 1 && cell.__dt.col === c) {
          this.leafCols.push({ col: c, th: cell });
        }
      }
    }

    // ---- 跨列表头：colspan > 1 的表头单元格（任意表头行）----
    // 这类单元格不参与排序 / 筛选（无法对应到单一数据列），但它仍然是
    // 「一组列」的标题：data-align 作用于整组列，data-width 约束整组总宽。
    this.spanCols = [];
    this.headRows.forEach(function (tr) {
      toArray(tr.cells).forEach(function (th) {
        var meta = th.__dt;
        if (!meta || meta.cs <= 1) return;
        self.spanCols.push({ col: meta.col, cs: meta.cs, th: th });
      });
    });

    // ---- 逻辑行组：rowspan 覆盖的行与其起始行绑为一组，排序/筛选/分页整体移动 ----
    this.groups = [];
    var cur = null;
    this.bodyMatrix.forEach(function (rowCells, r) {
      var attached = rowCells.some(function (cell) { return cell.__dt.row < r; });
      if (!attached || !cur) {
        cur = { index: self.groups.length, startRow: r, rows: [self.bodyRows[r]], cellMap: {}, valueSets: {}, searchText: '' };
        self.groups.push(cur);
      } else {
        cur.rows.push(self.bodyRows[r]);
      }
      rowCells.forEach(function (cell, c) {
        if (cell.__dt.row >= cur.startRow) {
          if (!cur.cellMap[c]) cur.cellMap[c] = cell;
          if (!cur.valueSets[c]) cur.valueSets[c] = {};
          cur.valueSets[c][textOf(cell)] = true;
        }
      });
      cur.searchText += ' ' + toArray(self.bodyRows[r].cells).map(textOf).join(' ');
    });
    // valueSets 转真正的 Set；searchText 统一小写；补上行区间 [startRow, endRow)
    this.groups.forEach(function (g, i) {
      Object.keys(g.valueSets).forEach(function (c) {
        g.valueSets[c] = new Set(Object.keys(g.valueSets[c]));
      });
      g.searchText = g.searchText.toLowerCase();
      g.endRow = (i + 1 < self.groups.length) ? self.groups[i + 1].startRow : self.bodyRows.length;
    });

    // ---- 叶子列元信息：类型检测、数字列右对齐标记 ----
    var userColgroup = findColgroups(this.table)[0] || null;
    this.hasManualWidth = !!(userColgroup && userColgroup.children.length);
    this.leafCols.forEach(function (lc) {
      var th = lc.th;
      var samples = self.groups.slice(0, 120).map(function (g) {
        var cell = g.cellMap[lc.col];
        return cell ? textOf(cell) : '';
      });
      var typeAttr = th.getAttribute('data-type');
      lc.type = (typeAttr === 'number' || typeAttr === 'date' || typeAttr === 'text') ? typeAttr : detectType(samples);
      lc.sortable = self.opts.sortable && th.getAttribute('data-sortable') !== 'false';
      lc.filterable = self.opts.filterable && th.getAttribute('data-filterable') !== 'false';
      lc.label = textOf(th);
      var wAttr = parseColWidth(th.getAttribute('data-width'));
      lc.fixedWidth = wAttr && wAttr.px != null ? wAttr.px : null;
      lc.widthPct = wAttr && wAttr.pct != null ? wAttr.pct : null;
      // 列文本对齐：仅 data-align 生效于整列；align 属性 / 内联 text-align 属于
      // 单元格局部样式，由浏览器直接作用于该 th，不参与列级 class 注入。
      // 两者都没有时，数字列自动右对齐（保持原有观感）。
      lc.align = resolveColumnAlign(th);
      lc.numAlign = !lc.align && !hasOwnAlign(th) && lc.type === 'number';
      var alignClass = lc.align ? 'dtable-align-' + lc.align : (lc.numAlign ? 'dtable-num' : '');
      if (alignClass) {
        th.classList.add(alignClass);
        self.bodyRows.concat(self.footRows).forEach(function (tr) {
          toArray(tr.cells).forEach(function (cell) {
            if (cell.__dt && cell.__dt.col === lc.col && cell.tagName !== 'TH') {
              cell.classList.add(alignClass);
            }
          });
        });
      }
    });

    // ---- 跨列表头：data-align 扩散到整组列，data-width 记下整组总宽 ----
    this.spanCols.forEach(function (sc) {
      var th = sc.th;
      sc.width = parseColWidth(th.getAttribute('data-width'));
      sc.align = resolveColumnAlign(th);
      if (!sc.align) return;

      var alignClass = 'dtable-align-' + sc.align;
      var end = sc.col + sc.cs - 1;

      th.classList.add(alignClass);
      // 表头：跨列单元格下方的子表头一起对齐（自身已声明 data-align 的除外）
      self.headRows.forEach(function (tr) {
        toArray(tr.cells).forEach(function (cell) {
          if (cell === th || !intersects(cell, sc.col, end)) return;
          if (!cell.classList.contains('dtable-align-left') &&
              !cell.classList.contains('dtable-align-center') &&
              !cell.classList.contains('dtable-align-right')) {
            cell.classList.add(alignClass);
          }
        });
      });
      // 表体 / 表尾：与整组列相交的单元格。
      // 已被叶子列的 data-align 显式声明过的单元格不覆盖（细分列优先于组）。
      self.bodyRows.concat(self.footRows).forEach(function (tr) {
        toArray(tr.cells).forEach(function (cell) {
          if (!cell.__dt || !intersects(cell, sc.col, end)) return;
          if (cell.classList.contains('dtable-align-left') ||
              cell.classList.contains('dtable-align-center') ||
              cell.classList.contains('dtable-align-right')) return;
          cell.classList.add(alignClass);
        });
      });
    });
  };

  // 单元格覆盖的网格列区间是否与 [col, end] 有交集
  function intersects(cell, col, end) {
    var meta = cell.__dt;
    if (!meta) return false;
    return meta.col <= end && meta.col + meta.cs - 1 >= col;
  }

  // 表格外框：单元格只画「右 + 下」，这里按网格坐标补「上 + 左」。
  //
  // 为什么不用 :first-child / :last-child？
  //   rowspan 时跨行单元格属于更早的 <tr>，续行的首个子元素其实是第 2 列，
  //   它的 border-left 会与第 1 列 rowspan 单元格的 border-right 并排成 2px，
  //   表现为竖线一段粗一段细。必须按网格坐标（__dt.col / __dt.row）判定。
  //
  // 为什么每次都重新算？
  //   表头可能被 display:none 隐藏、排序 / 筛选会重排行、分页会换页，
  //   「首 / 尾可见行」随之变化。该方法在 buildModel、fixColWidths、update
  //   三处调用，保证任何一次状态变化后外框都正确。
  DTable.prototype.applyEdgeClasses = function () {
    // 按 DOM 顺序取行 —— 排序 / 筛选会重排 tbody，构建时的快照不再可靠
    var rows = [];
    if (this.thead) rows = rows.concat(toArray(this.thead.rows));
    if (this.tbody) rows = rows.concat(toArray(this.tbody.rows));
    if (this.tfoot) rows = rows.concat(toArray(this.tfoot.rows));

    var cells = [];
    rows.forEach(function (tr) { cells = cells.concat(toArray(tr.cells)); });

    // 先清旧标记，避免表头重新显示 / 筛选后残留
    cells.forEach(function (cell) {
      cell.classList.remove('dtable-edge-top');
      cell.classList.remove('dtable-edge-left');
      cell.classList.remove('dtable-edge-bottom');
    });

    // 左外框：网格第 0 列的所有单元格（含表头 / 表尾）。
    // 表头隐藏时它的 border-left 不参与渲染，无需特殊处理；
    // 表头重新显示时类名仍在，自然恢复。
    cells.forEach(function (cell) {
      if (cell.__dt && cell.__dt.col === 0) cell.classList.add('dtable-edge-left');
    });

    // display:none 的元素 getClientRects() 为空，高度也是 0
    var visibleRows = rows.filter(function (tr) {
      return tr.getClientRects().length > 0 && tr.offsetHeight > 0;
    });
    if (!visibleRows.length) return;

    // 上外框：最顶部的一个可见行（表头被隐藏时自动落到表体首行）
    toArray(visibleRows[0].cells).forEach(function (cell) {
      cell.classList.add('dtable-edge-top');
    });

    // 下外框：最底部的一个可见行。
    // 该行的 border-bottom 让给 .dtable-scroll::after 画的黏底线，
    // 否则两者会并排渲染成 2px（滚动到底时尤其明显）。
    toArray(visibleRows[visibleRows.length - 1].cells).forEach(function (cell) {
      cell.classList.add('dtable-edge-bottom');
    });
  };

  /* ---------------- 3. DOM 渲染 ---------------- */
  DTable.prototype.render = function () {
    var self = this;
    var table = this.table;
    var opts = this.opts;

    // 标记，防止重复增强；同时给表格本体一个隔离 class
    table.setAttribute('data-dtable', '1');
    table.classList.add('dtable-table');

    // 若被 docsify-themeable 的 responsiveTables 包进 .table-wrapper，直接接管并移除包装
    var themeWrapper = table.parentElement;
    var anchor = table;
    if (themeWrapper && themeWrapper.classList.contains('table-wrapper')) {
      anchor = themeWrapper;
    }

    // 容器
    var root = DOC.createElement('div');
    root.className = 'dtable dtable-scope';
    root.setAttribute('data-mode', opts.mode);

    // 工具栏（计数 + 搜索）
    var showCount = opts.count !== false;
    var toolbar = DOC.createElement('div');
    toolbar.className = 'dtable-toolbar';
    var count = DOC.createElement('div');
    count.className = 'dtable-count';
    count.setAttribute('aria-live', 'polite');
    if (!showCount) count.style.display = 'none';
    toolbar.appendChild(count);
    var searchBox = null;
    if (opts.searchable) {
      searchBox = DOC.createElement('div');
      searchBox.className = 'dtable-search';
      searchBox.innerHTML =
        '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="4.6"/><path d="M10.5 10.5L14.5 14.5"/></svg>';
      var input = DOC.createElement('input');
      input.type = 'text';
      input.className = 'dtable-search-input';
      input.placeholder = this.lang.searchPlaceholder;
      input.setAttribute('aria-label', this.lang.searchPlaceholder);
      searchBox.appendChild(input);
      toolbar.appendChild(searchBox);
      this.searchInput = input;
    }
    // 计数与搜索都关闭时，整个工具栏（含下边距）不再占位
    if (!showCount && !opts.searchable) toolbar.style.display = 'none';
    root.appendChild(toolbar);

    // 滚动容器（sticky 表头的滚动上下文）
    // 注意：此处不移动 table。必须先把容器插入文档，再把 table 移入容器，
    // 否则 insertBefore 会因“新节点包含参照节点自身”抛 HierarchyRequestError。
    var scroll = DOC.createElement('div');
    scroll.className = 'dtable-scroll';
    // full 模式：不限高度，表格按内容自然展开（不产生内部纵向滚动）
    if (opts.mode === 'scroll' && opts.maxHeight > 0) {
      scroll.style.maxHeight = opts.maxHeight + 'px';
    } else if (opts.mode === 'full') {
      scroll.style.maxHeight = 'none';
    }
    // 布局关键属性用内联样式兜底：即使插件 CSS 因引入顺序问题未生效，
    // 也不会被主题的 .markdown-section table { display:block } 破坏布局
    scroll.style.overflow = 'auto';
    table.style.display = 'table';
    table.style.borderCollapse = 'separate';
    table.style.borderSpacing = '0';
    root.appendChild(scroll);
    this.scrollEl = scroll;

    // 底部：分页器（仅 pagination 模式）
    var footer = DOC.createElement('div');
    footer.className = 'dtable-footer';
    root.appendChild(footer);

    // 替换原位置：先插入容器，后移动表格（顺序不可颠倒）
    anchor.parentNode.insertBefore(root, anchor);
    scroll.appendChild(table);
    if (anchor !== table) anchor.parentNode.removeChild(anchor);

    this.root = root;
    this.toolbarEl = toolbar;
    this.countEl = count;
    this.footerEl = footer;
    if (opts.mode !== 'pagination') footer.style.display = 'none';

    // 空态行
    this.emptyRow = DOC.createElement('tr');
    this.emptyRow.className = 'dtable-empty-row';
    var emptyTd = DOC.createElement('td');
    emptyTd.colSpan = Math.max(1, this.colCount);
    emptyTd.textContent = this.lang.empty;
    this.emptyRow.appendChild(emptyTd);
    this.emptyRow.style.display = 'none';
    if (this.tbody) this.tbody.appendChild(this.emptyRow);

    // 表头控件（排序 / 筛选按钮）
    this.leafCols.forEach(function (lc) { self.buildHeaderCell(lc); });
  };

  /* SVG 内联 width/height：即使插件 CSS 因引入顺序问题未生效，
     图标也不会以 SVG 默认巨尺寸（约 300×150px）渲染而遮盖表头 */
  var ICON_SORT = '<svg viewBox="0 0 10 12" width="10" height="12" aria-hidden="true"><path class="dtable-sort-up" d="M5 0l4 5H1z"/><path class="dtable-sort-down" d="M5 12L1 7h8z"/></svg>';
  var ICON_FILTER = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M1 1h10L7.6 6.1V10l-3.2 1.8V6.1z"/></svg>';

  DTable.prototype.buildHeaderCell = function (lc) {
    var self = this;
    var th = lc.th;
    th.classList.add('dtable-leaf');

    var wrap = DOC.createElement('span');
    wrap.className = 'dtable-hcell';
    var label = DOC.createElement('span');
    label.className = 'dtable-hlabel';
    label.textContent = lc.label;
    th.__dtLabel = label; // 记录，供后续更新
    wrap.appendChild(label);
    th.setAttribute('title', lc.label);

    if (lc.sortable) {
      var sortBtn = DOC.createElement('button');
      sortBtn.type = 'button';
      sortBtn.className = 'dtable-btn dtable-sort-btn';
      sortBtn.title = this.lang.sort;
      sortBtn.setAttribute('aria-label', this.lang.sort);
      sortBtn.innerHTML = ICON_SORT;
      on(sortBtn, 'click', function (e) {
        e.stopPropagation();
        self.cycleSort(lc.col);
      });
      wrap.appendChild(sortBtn);
      th.classList.add('dtable-sortable');
      on(th, 'click', function (e) {
        if (e.target.closest && e.target.closest('.dtable-btn')) return;
        self.cycleSort(lc.col);
      });
    }

    if (lc.filterable) {
      var filterBtn = DOC.createElement('button');
      filterBtn.type = 'button';
      filterBtn.className = 'dtable-btn dtable-filter-btn';
      filterBtn.title = this.lang.filter;
      filterBtn.setAttribute('aria-label', this.lang.filter);
      filterBtn.innerHTML = ICON_FILTER;
      on(filterBtn, 'click', function (e) {
        e.stopPropagation();
        self.togglePopover(lc, filterBtn);
      });
      wrap.appendChild(filterBtn);
    }

    // 清空 th 原内容后放入新结构（保留在 buildModel 中已提取的 label）
    toArray(th.childNodes).forEach(function (n) { th.removeChild(n); });
    th.appendChild(wrap);
  };

  function on(el, ev, fn, opt) { el.addEventListener(ev, fn, opt); }

  /* ---------------- 4. 状态应用：过滤 → 排序 → 分页 → 渲染 ---------------- */
  DTable.prototype.matchFilters = function (g) {
    var filters = this.state.filters;
    var cols = Object.keys(filters);
    for (var i = 0; i < cols.length; i++) {
      var col = cols[i];
      var sel = filters[col];
      if (!sel) continue;
      var vals = g.valueSets[col];
      if (!vals) return false;
      var hit = false;
      var it = vals.values();
      var v;
      while (!(v = it.next()).done) {
        if (sel.has(v.value)) { hit = true; break; }
      }
      if (!hit) return false;
    }
    return true;
  };

  DTable.prototype.matchSearch = function (g) {
    var q = this.state.search;
    if (!q) return true;
    return g.searchText.indexOf(q) >= 0;
  };

  DTable.prototype.sortGroups = function (list) {
    var st = this.state;
    if (st.sortCol == null) return list;
    var lc = null;
    for (var i = 0; i < this.leafCols.length; i++) {
      if (this.leafCols[i].col === st.sortCol) { lc = this.leafCols[i]; break; }
    }
    if (!lc) return list;

    var dir = st.sortDir;
    var keyed = list.map(function (g) {
      var cell = g.cellMap[lc.col];
      return { g: g, k: cell ? parseValue(textOf(cell), lc.type) : null, i: g.index };
    });
    keyed.sort(function (a, b) {
      var aNull = !a.k || a.k.miss, bNull = !b.k || b.k.miss;
      // 空值/类型不符值恒垫底，不随方向翻转
      if (aNull && bNull) return a.i - b.i;
      if (aNull) return 1;
      if (bNull) return -1;
      var r = compareValues(a.k, b.k, lc.type);
      return r !== 0 ? r * dir : a.i - b.i;
    });
    return keyed.map(function (x) { return x.g; });
  };

  /* ---------------- 统计口径 ----------------
   * countMode:
   *   'first-column'（默认）一个第一列单元格 = 1 条，跨列单元格不计
   *                  （rowspan 合并的多行算 1 条，即「按第一列条目数」）
   *   'row'         一个数据行 = 1 条，第一列带 colspan 的分区标题行不计
   *   'group'       一个逻辑行组 = 1 条（旧行为，colspan 行也算 1 条）
   */

  // 单个行组贡献的记录数。
  // 必须查 bodyMatrix（网格）而非 tr.cells —— 被上方 rowspan 覆盖的续行，
  // DOM 里根本没有第一列的单元格，只看 tr.cells 会把它们误判成标题行。
  //
  //   'row'          每个非标题行 +1（rowspan 块里的每行都算）
  //   'first-column' 每个第一列单元格 +1（跨行单元格只算一次，靠 seen 去重）
  // 共同规则：第一列单元格 colspan > 1 的是跨列分区标题行，不计数。
  DTable.prototype.groupRecordCount = function (g, mode, seen) {
    var m = this.bodyMatrix;
    var add = 0;
    for (var r = g.startRow; r < g.endRow; r++) {
      var cell = m[r] && m[r][0];
      if (!cell || !cell.__dt || cell.__dt.cs > 1) continue;
      if (mode === 'row') {
        add++;
      } else if (!seen.has(cell)) {
        seen.add(cell);
        add++;
      }
    }
    return add;
  };

  DTable.prototype.countRecords = function (list) {
    var mode = this.opts.countMode;
    if (mode === 'group') return list.length;
    var n = 0;
    var seen = new Set();
    for (var i = 0; i < list.length; i++) n += this.groupRecordCount(list[i], mode, seen);
    return n;
  };

  // 记录数前缀和：cum[i] = 前 i 个行组里的记录条数。
  // 分页按行组切片，而文案按记录数显示，需要用它把「第 a–b 条」换算成记录序号。
  DTable.prototype.recordPrefix = function (list) {
    var mode = this.opts.countMode;
    var cum = [0];
    var seen = new Set();
    var self = this;
    list.forEach(function (g) {
      cum.push(cum[cum.length - 1] + (mode === 'group' ? 1 : self.groupRecordCount(g, mode, seen)));
    });
    return cum;
  };

  DTable.prototype.update = function () {
    var self = this;
    var st = this.state;
    var opts = this.opts;

    // 1) 过滤
    var filtered = this.groups.filter(function (g) {
      return self.matchFilters(g) && self.matchSearch(g);
    });
    var isFiltered = filtered.length !== this.groups.length || st.search;

    // 2) 排序
    var sorted = this.sortGroups(filtered);

    // 3) 分页
    //    total 是「行组数」，只用于分页切片；
    //    计数文案一律用「记录数」（默认按第一列统计，colspan 行不计）
    var total = sorted.length;
    var recordTotal = this.countRecords(this.groups);
    var pageSize = st.pageSize || 15;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    if (st.page > pages) st.page = pages;
    if (st.page < 1) st.page = 1;
    var start = (st.page - 1) * pageSize;
    var end = Math.min(start + pageSize, total);

    // 记录数前缀和：cum[i] = 前 i 个行组里的记录条数，
    // 用于把「第 a–b 条」的分页区间换算成记录序号（中间夹着不计数的分区标题行）
    var cum = this.recordPrefix(sorted);
    var recordFiltered = cum[cum.length - 1];
    var pageSet;
    if (opts.mode === 'pagination') {
      pageSet = new Set(sorted.slice(start, start + pageSize));
    } else {
      pageSet = new Set(sorted);
    }

    // 4) DOM 重排 + 可见性
    //    注意：可见性必须基于全量 groups 设置 —— 被过滤掉的行要显式隐藏，
    //    否则会保留上一次 update 的可见状态
    if (this.tbody) {
      var frag = DOC.createDocumentFragment();
      sorted.forEach(function (g) { g.rows.forEach(function (tr) { frag.appendChild(tr); }); });
      this.tbody.appendChild(frag); // appendChild 移动现有节点，空态行自然落到末尾
      var visIdx = 0;
      this.groups.forEach(function (g) {
        var show = pageSet.has(g);
        g.rows.forEach(function (tr) {
          tr.style.display = show ? '' : 'none';
          if (show) {
            tr.classList.toggle('dtable-alt', self.opts.stripe && visIdx % 2 === 1);
            visIdx++;
          } else {
            tr.classList.remove('dtable-alt');
          }
        });
      });
      this.emptyRow.style.display = filtered.length ? 'none' : '';

      // 4.5) 搜索高亮：先清除旧高亮，再对当前可见行重新包裹（
      //      含分页后新页、筛选后可见行；不改动空态行与表尾统计行）
      clearHighlight(this.tbody);
      if (st.search) {
        var q = st.search;
        sorted.forEach(function (g) {
          if (!pageSet.has(g)) return;
          g.rows.forEach(function (tr) {
            toArray(tr.cells).forEach(function (cell) {
              if (cell.tagName !== 'TH') highlightIn(cell, q);
            });
          });
        });
      }
    }

    // 5) 工具栏计数（count:false 时不渲染文案，容器已隐藏）
    var L = this.lang;
    if (opts.count !== false) {
      if (opts.mode === 'pagination') {
        var b = cum[end];
        var a = b === 0 ? 0 : Math.min(cum[start] + 1, b);
        this.countEl.textContent = L.range
          .replace('{a}', a).replace('{b}', b).replace('{n}', recordFiltered);
      } else {
        this.countEl.textContent = isFiltered
          ? L.filteredTotal.replace('{n}', recordFiltered).replace('{m}', recordTotal)
          : L.total.replace('{n}', recordTotal);
      }
    }

    // 6) 分页器
    if (opts.mode === 'pagination') this.renderPager(total, pages);

    // 7) 表头状态（排序指示 / 筛选激活）
    this.refreshHeaderState();

    // 8) 外框：筛选 / 分页 / 搜索后可见行变了，
    //    上下外框必须重新落到新的首尾可见行上，否则末行会出现双线
    this.applyEdgeClasses();
  };

  DTable.prototype.refreshHeaderState = function () {
    var st = this.state;
    this.leafCols.forEach(function (lc) {
      var th = lc.th;
      th.classList.toggle('is-sorted-asc', st.sortCol === lc.col && st.sortDir === 1);
      th.classList.toggle('is-sorted-desc', st.sortCol === lc.col && st.sortDir === -1);
      if (st.sortCol === lc.col) {
        th.setAttribute('aria-sort', st.sortDir === 1 ? 'ascending' : 'descending');
      } else if (th.hasAttribute('aria-sort')) {
        th.removeAttribute('aria-sort');
      }
      var f = st.filters[lc.col];
      th.classList.toggle('is-filtered', !!f);
    });
  };

  /* ---------------- 5. 排序交互 ---------------- */
  DTable.prototype.cycleSort = function (col) {
    var st = this.state;
    if (st.sortCol === col) {
      if (st.sortDir === 1) st.sortDir = -1;
      else { st.sortCol = null; st.sortDir = 1; }
    } else {
      st.sortCol = col;
      st.sortDir = 1;
    }
    st.page = 1;
    this.update();
  };

  /* ---------------- 6. 筛选浮层 ---------------- */
  DTable.prototype.togglePopover = function (lc, btn) {
    if (this._popover && this._popover._col === lc.col) {
      this.closePopover();
      return;
    }
    this.closePopover();
    this.openPopover(lc, btn);
  };

  DTable.prototype.openPopover = function (lc, btn) {
    var self = this;
    var L = this.lang;

    // 收集该列全部取值（含行组内多值）并按类型排序
    var valueCount = {};
    this.groups.forEach(function (g) {
      var vals = g.valueSets[lc.col] || new Set();
      vals.forEach(function (v) { valueCount[v] = (valueCount[v] || 0) + 1; });
    });
    var values = Object.keys(valueCount);
    values.sort(function (x, y) {
      if (lc.type === 'number') return (parseNum(x) || 0) - (parseNum(y) || 0);
      if (lc.type === 'date') return (parseDate(x) || 0) - (parseDate(y) || 0);
      return String(x).localeCompare(String(y), 'zh-CN');
    });

    var pop = DOC.createElement('div');
    pop.className = 'dtable-popover';
    pop._col = lc.col;

    // 选项搜索框（值较多时显示）
    var popSearch = DOC.createElement('div');
    popSearch.className = 'dtable-pop-search';
    var psInput = DOC.createElement('input');
    psInput.type = 'text';
    psInput.placeholder = L.filterPlaceholder;
    popSearch.appendChild(psInput);
    pop.appendChild(popSearch);

    var list = DOC.createElement('div');
    list.className = 'dtable-pop-list';
    pop.appendChild(list);

    var footer = DOC.createElement('div');
    footer.className = 'dtable-pop-footer';
    var selInfo = DOC.createElement('span');
    selInfo.className = 'dtable-pop-info';
    var clearBtn = DOC.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dtable-pop-clear';
    clearBtn.textContent = L.clear;
    footer.appendChild(selInfo);
    footer.appendChild(clearBtn);
    pop.appendChild(footer);

    // 当前选中态
    var current = this.state.filters[lc.col] || null; // null = 全选
    var checkedMap = {};
    values.forEach(function (v) {
      checkedMap[v] = current ? current.has(v) : true;
    });

    function label(v) { return v === '' ? L.blank : v; }

    function renderList(q) {
      list.innerHTML = '';
      var ql = (q || '').toLowerCase();
      values.forEach(function (v) {
        if (ql && label(v).toLowerCase().indexOf(ql) < 0) return;
        var lab = DOC.createElement('label');
        lab.className = 'dtable-pop-item';
        var cb = DOC.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!checkedMap[v];
        var txt = DOC.createElement('span');
        txt.className = 'dtable-pop-val';
        txt.textContent = label(v);
        txt.title = label(v);
        var cnt = DOC.createElement('span');
        cnt.className = 'dtable-pop-cnt';
        cnt.textContent = String(valueCount[v]);
        lab.appendChild(cb);
        lab.appendChild(txt);
        lab.appendChild(cnt);
        on(cb, 'change', function () {
          checkedMap[v] = cb.checked;
          apply(false);
        });
        list.appendChild(lab);
      });
      if (!list.children.length) {
        var none = DOC.createElement('div');
        none.className = 'dtable-pop-none';
        none.textContent = L.empty;
        list.appendChild(none);
      }
    }

    function apply(close) {
      var allChecked = values.every(function (v) { return checkedMap[v]; });
      if (allChecked) {
        delete self.state.filters[lc.col];
      } else {
        var set = new Set();
        values.forEach(function (v) { if (checkedMap[v]) set.add(v); });
        self.state.filters[lc.col] = set;
      }
      var selN = values.filter(function (v) { return checkedMap[v]; }).length;
      selInfo.textContent = selN + ' / ' + values.length;
      self.state.page = 1;
      self.update();
      if (close) self.closePopover();
    }

    function selectAll(sel) {
      values.forEach(function (v) { checkedMap[v] = sel; });
      renderList(psInput.value);
      apply(false);
    }

    // 顶部全选快捷键
    on(psInput, 'input', function () { renderList(psInput.value); });
    on(psInput, 'keydown', function (e) {
      if (e.key === 'Enter') { selectAll(true); }
      if (e.key === 'Escape') { self.closePopover(); }
      e.stopPropagation();
    });
    on(clearBtn, 'click', function () { selectAll(true); self.closePopover(); });

    // 初始渲染
    DOC.body.appendChild(pop);
    renderList('');
    var selN = values.filter(function (v) { return checkedMap[v]; }).length;
    selInfo.textContent = selN + ' / ' + values.length;
    popSearch.style.display = values.length > 10 ? '' : 'none';

    // 定位（fixed，避免被滚动容器裁剪）
    var rect = btn.getBoundingClientRect();
    pop.style.visibility = 'hidden';
    pop.style.display = 'block';
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var left = Math.max(8, Math.min(rect.left, global.innerWidth - pw - 8));
    var top = rect.bottom + 4;
    if (top + ph > global.innerHeight - 8) top = Math.max(8, rect.top - ph - 4);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
    pop.style.visibility = '';

    this._popover = pop;
    this._popoverBtn = btn;
    btn.classList.add('is-open');

    // 关闭时机：点击外部 / ESC / 锚点被滚离原位
    //   （滚动仅在锚点按钮位置发生变化时才关闭，避免筛选导致内容变短、
    //     页面滚动位置被钳制时误关浮层）
    var anchorTop = btn.getBoundingClientRect().top;
    var anchorLeft = btn.getBoundingClientRect().left;
    var closeOnOuter = function (e) {
      if (pop.contains(e.target) || btn.contains(e.target)) return;
      self.closePopover();
    };
    var closeOnScroll = function () {
      var r = btn.getBoundingClientRect();
      if (Math.abs(r.top - anchorTop) > 2 || Math.abs(r.left - anchorLeft) > 2) {
        self.closePopover();
      }
    };
    var closeOnKey = function (e) { if (e.key === 'Escape') self.closePopover(); };
    on(DOC, 'click', closeOnOuter, true);
    on(global, 'scroll', closeOnScroll, true);
    on(DOC, 'keydown', closeOnKey, true);
    this._popoverUnload = function () {
      DOC.removeEventListener('click', closeOnOuter, true);
      global.removeEventListener('scroll', closeOnScroll, true);
      DOC.removeEventListener('keydown', closeOnKey, true);
    };
    if (values.length <= 10) psInput.focus();
  };

  DTable.prototype.closePopover = function () {
    if (this._popover) {
      if (this._popoverUnload) { this._popoverUnload(); this._popoverUnload = null; }
      if (this._popoverBtn) this._popoverBtn.classList.remove('is-open');
      this._popover.parentNode.removeChild(this._popover);
      this._popover = null;
      this._popoverBtn = null;
    }
  };

  /* ---------------- 7. 分页器 ---------------- */
  DTable.prototype.renderPager = function (total, pages) {
    var self = this;
    var st = this.state;
    var L = this.lang;
    this.footerEl.innerHTML = '';
    this.footerEl.style.display = '';

    // 每页条数选择
    var sizeBox = DOC.createElement('div');
    sizeBox.className = 'dtable-pagesize';
    var sel = DOC.createElement('select');
    sel.className = 'dtable-pagesize-select';
    var optsArr = this.opts.pageSizeOptions.slice();
    if (optsArr.indexOf(st.pageSize) < 0) optsArr.push(st.pageSize);
    optsArr.sort(function (a, b) { return a - b; });
    optsArr.forEach(function (n) {
      var o = DOC.createElement('option');
      o.value = String(n);
      o.textContent = L.pageSize.replace('{n}', n);
      if (n === st.pageSize) o.selected = true;
      sel.appendChild(o);
    });
    on(sel, 'change', function () {
      st.pageSize = parseInt(sel.value, 10) || 15;
      st.page = 1;
      self.update();
    });
    sizeBox.appendChild(sel);
    this.footerEl.appendChild(sizeBox);

    // 页码按钮
    var pager = DOC.createElement('div');
    pager.className = 'dtable-pager';
    var cur = st.page;
    var window_ = Math.max(3, this.opts.pagerCount | 1);
    var half = Math.floor(window_ / 2);

    function btn(page, text, title, disabled, active) {
      var b = DOC.createElement('button');
      b.type = 'button';
      b.className = 'dtable-page-btn' + (active ? ' is-active' : '') + (disabled ? ' is-disabled' : '');
      b.textContent = text;
      if (title) b.title = title;
      if (disabled) { b.disabled = true; }
      else {
        on(b, 'click', function () {
          st.page = page;
          self.update();
          // 翻页后滚到表格顶部
          var r = self.root.getBoundingClientRect();
          if (r.top < 0) global.scrollBy(0, r.top - 8);
        });
      }
      pager.appendChild(b);
    }

    btn(1, '«', L.first, cur === 1);
    btn(Math.max(1, cur - 1), '‹', L.prev, cur === 1);

    var pagesToShow = [];
    var from = Math.max(1, cur - half);
    var to = Math.min(pages, from + window_ - 1);
    from = Math.max(1, to - window_ + 1);
    if (from > 1) { pagesToShow.push(1); if (from > 2) pagesToShow.push('…'); }
    for (var p = from; p <= to; p++) pagesToShow.push(p);
    if (to < pages) { if (to < pages - 1) pagesToShow.push('…'); pagesToShow.push(pages); }

    pagesToShow.forEach(function (p) {
      if (p === '…') {
        var ell = DOC.createElement('span');
        ell.className = 'dtable-page-ellipsis';
        ell.textContent = '…';
        pager.appendChild(ell);
      } else {
        btn(p, String(p), '', false, p === cur);
      }
    });

    btn(Math.min(pages, cur + 1), '›', L.next, cur === pages);
    btn(pages, '»', L.last, cur === pages);

    this.footerEl.appendChild(pager);
  };

  /* ---------------- 8. 布局：自动列宽 + sticky 偏移 ---------------- */
  DTable.prototype.layout = function () {
    var table = this.table;
    // table-layout: fixed 必须无条件最先设置：
    //   1. 列宽完全由 colgroup 决定，起长内容（URL、长代码）也不会把表格撑宽；
    //   2. 不能放在 fixColWidths 末尾 —— 那样容器宽度暂时为 0（如折叠面板内）
    //      提前 return 时表格会遇留在 auto 布局，被内容撑出大片横向空白。
    table.style.tableLayout = 'fixed';
    if (!this.hasManualWidth) this.fixColWidths(0);
    this.fixStickyOffsets();
  };

  DTable.prototype.fixColWidths = function (passes) {
    passes = passes || 0;
    var table = this.table;
    // 可用宽度 = min(容器宽度, 内容区最大宽度 --content-max-width)。
    // 上限保证表格在任何屏幕下都不超过内容区；容器更窄时（手机）
    // 表格不会被强行压缩——见下方 total > avail 分支：
    // th[data-width] 固定列永不缩放，装不下就横向滚动。
    var containerW = this.scrollEl.clientWidth;
    var cap = contentMaxWidth();
    var avail = cap > 0 ? Math.min(containerW, cap) : containerW;
    if (!avail) {
      // 容器暂无宽度（折叠面板、渲染过渡期等）：退化为百分比宽 + 均分列，
      // 待尺寸就绪后由 ResizeObserver / fonts.ready 触发重新精算
      table.style.width = '100%';
      findColgroups(table).forEach(function (cg) { table.removeChild(cg); });
      return;
    }

    var font = cssFontOf(table);
    var need = new Array(this.colCount).fill(0);

    // 单元格内边距（水平方向合计）
    var cellPad = 26; // th/td 左右 padding 合计（与 CSS 中 .dtable-table th/td 的 padding 8px 13px 对齐）

    var self = this;
    function measureRow(tr) {
      toArray(tr.cells).forEach(function (cell) {
        var meta = cell.__dt;
        if (!meta) return;
        var lines = cellLines(cell);
        var w = 0;
        lines.forEach(function (s) { w = Math.max(w, measureText(s, font)); });
        if (!w) w = 20; // 空单元格给一个基础宽度
        var totalNeed = Math.ceil(w) + cellPad;
        // colspan 单元格：需求均摊到覆盖列
        for (var j = 0; j < meta.cs; j++) {
          need[meta.col + j] = Math.max(need[meta.col + j], totalNeed / meta.cs);
        }
      });
    }

    // 表头行
    this.headRows.forEach(function (tr) {
      toArray(tr.cells).forEach(function (cell) {
        var meta = cell.__dt;
        if (!meta) return;
        var leafCol = meta.cs === 1 ? self.leafCols.find(function (lc) { return lc.th === cell; }) : null;
        var hasBtn = !!leafCol && (leafCol.sortable || leafCol.filterable);
        var w = 0;
        cellLines(cell).forEach(function (s) { w = Math.max(w, measureText(s, font)); });
        if (!w) w = 20;
        var extra = hasBtn ? 46 : 0;
        var totalNeed = Math.ceil(w) + cellPad + extra;
        for (var j = 0; j < meta.cs; j++) {
          need[meta.col + j] = Math.max(need[meta.col + j], totalNeed / meta.cs);
        }
      });
    });
    // 表体行（抽样：前后各 200 行，兼顾性能）
    var rows = this.bodyRows;
    var sample = rows.length > 400 ? rows.slice(0, 200).concat(rows.slice(-200)) : rows;
    sample.forEach(function (tr) { measureRow(tr); });
    // 表尾行
    this.footRows.forEach(function (tr) { measureRow(tr); });

    // 固定列宽（th[data-width]）覆盖
    //   px 写法：绝对值，桌面 / 移动端严格一致
    //   %  写法：相对 avail 换算成 px，随内容区宽度等比缩放
    // 两者都不参与后续放大 / 收缩，装不下就横向滚动。
    var fixed = new Array(this.colCount).fill(null);
    var pctCols = [];
    this.leafCols.forEach(function (lc) {
      if (lc.widthPct != null) {
        fixed[lc.col] = avail * lc.widthPct / 100;
        pctCols.push(lc.col);
      } else if (lc.fixedWidth != null) {
        fixed[lc.col] = lc.fixedWidth;
      }
    });

    // 跨列表头（th[colspan] data-width）：约束「整组」总宽
    //   组内已单独声明 data-width 的列保持原值，剩余宽度按内容需要分摊给其余列；
    //   组内所有列都未声明时，整组按内容需要比例分摊总宽。
    //   下限：每列不窄于 minColWidth，否则窄屏上标题会被压成竖排。
    this.spanCols.forEach(function (sc) {
      if (!sc.width) return;

      var groupCols = [];
      for (var k = 0; k < sc.cs; k++) {
        var gc = sc.col + k;
        if (gc >= 0 && gc < self.colCount) groupCols.push(gc);
      }
      if (!groupCols.length) return;

      var target = sc.width.pct != null ? avail * sc.width.pct / 100 : sc.width.px;
      target = Math.max(target, self.opts.minColWidth * groupCols.length);

      var freeCols = [];
      var presetSum = 0;
      groupCols.forEach(function (c) {
        if (fixed[c] != null) presetSum += fixed[c];
        else freeCols.push(c);
      });

      if (!freeCols.length) {
        // 组内列全部单独指定了宽度：按比例缩放到组宽
        if (presetSum > 0) {
          var ratio = target / presetSum;
          groupCols.forEach(function (c) { fixed[c] = fixed[c] * ratio; });
        }
        return;
      }

      var rest = target - presetSum;
      if (rest <= 0) {
        // 单独指定的列已占满 / 超出组宽：保持原值，不考虑剩余列
        return;
      }

      var weights = freeCols.map(function (c) {
        return Math.max(need[c], self.opts.minColWidth);
      });
      var weightSum = weights.reduce(function (a, b) { return a + b; }, 0);

      freeCols.forEach(function (c, idx) {
        fixed[c] = weightSum > 0
          ? rest * weights[idx] / weightSum
          : rest / freeCols.length;
      });
    });

    // clamp
    var widths = new Array(this.colCount);
    for (var c = 0; c < this.colCount; c++) {
      if (fixed[c] != null) { widths[c] = fixed[c]; continue; }
      widths[c] = Math.min(Math.max(Math.ceil(need[c]), this.opts.minColWidth), this.opts.maxColWidth);
    }
    var total = widths.reduce(function (a, b) { return a + b; }, 0);

    if (total < avail && this.opts.fitWidth) {
      // 按比例放大填满容器，但每列不超过 maxColWidth（固定列不参与放大）。
      // 若所有列都到顶后仍填不满容器，表格保持较窄宽度，剩余空间留白 ——
      // 这样 maxColWidth 对最终列宽严格生效，不会出现“设了没反应”的观感
      var caps = [];
      var capSum = 0;
      for (var c2 = 0; c2 < this.colCount; c2++) {
        var growCap = fixed[c2] == null ? Math.max(0, this.opts.maxColWidth - widths[c2]) : 0;
        caps.push(growCap);
        capSum += growCap;
      }
      if (capSum > 0) {
        var give = Math.min(avail - total, capSum);
        for (var c3 = 0; c3 < this.colCount; c3++) {
          if (caps[c3] > 0) widths[c3] = widths[c3] + give * (caps[c3] / capSum);
        }
        total = widths.reduce(function (a, b) { return a + b; }, 0);
      }
    } else if (total > avail) {
      // 先收缩非固定列（不低于最小列宽）
      var overflow = total - avail;
      var shrinkable = 0;
      for (var c4 = 0; c4 < this.colCount; c4++) {
        if (fixed[c4] == null) shrinkable += Math.max(0, widths[c4] - this.opts.minColWidth);
      }
      if (shrinkable >= overflow) {
        for (var c5 = 0; c5 < this.colCount; c5++) {
          if (fixed[c5] == null && shrinkable > 0) {
            var cut = overflow * (Math.max(0, widths[c5] - this.opts.minColWidth) / shrinkable);
            widths[c5] -= cut;
          }
        }
      } else {
        // 非固定列已压到 minColWidth 仍放不下（列数过多 / 手机窄屏）：
        // 保持各列自然宽度，超出部分由 .dtable-scroll 横向滚动承载。
        // 绝不按比例整体缩放——那会让 data-width 列在不同屏宽下得到不同宽度。
        // 仅当自然总宽已超过 content-max-width 上限时，把非固定列压到最小列宽，
        // 尽量贴近上限（data-width 列仍保持原值）。
        if (cap > 0 && total > cap) {
          for (var c10 = 0; c10 < this.colCount; c10++) {
            if (fixed[c10] == null) widths[c10] = this.opts.minColWidth;
          }
        }
      }
      total = widths.reduce(function (a, b) { return a + b; }, 0);
    }

    // 写入 colgroup：先逐列取整，再以整数列宽之和作为表格宽度。
    // 若逐列 round 与 round(total) 各自取整，两者可能相差 1~2px，
    // 这点微小溢出就足以触发横向滚动条。
    var rounded = [];
    for (var c6 = 0; c6 < this.colCount; c6++) {
      rounded.push(Math.max(1, Math.round(widths[c6])));
    }
    var totalRounded = rounded.reduce(function (a, b) { return a + b; }, 0);

    // 逐列取整后总和可能比 avail 多 1~2px（四舍五入累积），扣回这几像素，
    // 确保 table 宽度严格不超出可用宽度（否则会多出 1px 横向滚动条）。
    // 扣除顺序：非固定列 → 百分比列。px 列是用户硬指定的绝对值，不动。
    if (total <= avail && totalRounded > avail) {
      var over = totalRounded - avail;
      var pctSet = {};
      pctCols.forEach(function (c) { pctSet[c] = true; });
      for (var k = 0; k < over; k++) {
        var widest = -1;
        for (var c7 = 0; c7 < this.colCount; c7++) {
          if (fixed[c7] == null && rounded[c7] > (widest < 0 ? 0 : rounded[widest])) widest = c7;
        }
        // 没有可伸缩列（全是固定列）时，退而扣百分比列
        if (widest < 0) {
          for (var c7b = 0; c7b < this.colCount; c7b++) {
            if (pctSet[c7b] && rounded[c7b] > (widest < 0 ? 0 : rounded[widest])) widest = c7b;
          }
        }
        if (widest >= 0 && rounded[widest] > 1) rounded[widest] -= 1;
        else break;
      }
      totalRounded = rounded.reduce(function (a, b) { return a + b; }, 0);
    }

    // 先移除所有旧 colgroup（包括历史上因误用 colGroup API 累积的多份），
    // 再写入唯一一份，避免多份列定义叠加使表格宽度成倍膨胀
    findColgroups(table).forEach(function (cg) { table.removeChild(cg); });
    var colgroup = DOC.createElement('colgroup');
    table.insertBefore(colgroup, table.firstChild);
    for (var c8 = 0; c8 < this.colCount; c8++) {
      var col = DOC.createElement('col');
      col.style.width = rounded[c8] + 'px';
      colgroup.appendChild(col);
    }
    table.style.width = totalRounded + 'px';
    // 供 CSS 绘制「滚动视口底边线」：线宽跟随表格宽度，
    // 表格窄于容器时不会拉出一条悬空的线
    this.scrollEl.style.setProperty('--dt-table-w', totalRounded + 'px');
    this.applyEdgeClasses();

    // 表格宽于视口时开启右边缘线（outline 不占布局，不会引起重算循环）
    this.scrollEl.classList.toggle(
      'is-hscroll',
      this.scrollEl.scrollWidth > this.scrollEl.clientWidth + 1
    );

    // 收敛检查：列宽变化 → 行高变化 → 竖向滚动条出现/消失 → 可用宽度变化。
    // 仅当布局基准退化为容器宽度（未定义 --content-max-width）时才需要重算；
    // 有明确 content-max-width 时列宽与容器宽度无关，无需收敛。
    if (passes < 2 && cap <= 0 && Math.abs(this.scrollEl.clientWidth - containerW) > 1) {
      this.fixColWidths(passes + 1);
    }
  };

  DTable.prototype.fixStickyOffsets = function () {
    if (!this.thead || this.opts.mode !== 'scroll' || this.opts.maxHeight <= 0) return;
    var top = 0;
    toArray(this.thead.rows).forEach(function (tr) {
      var h = tr.offsetHeight;
      toArray(tr.cells).forEach(function (th) {
        th.style.setProperty('--dt-sticky-top', top + 'px');
      });
      top += h;
    });
    // tfoot 吸底（表尾统计行）
    if (this.tfoot) {
      toArray(this.tfoot.rows).forEach(function (tr) {
        toArray(tr.cells).forEach(function (td) {
          td.style.setProperty('--dt-sticky-bottom', '0px');
        });
      });
    }
  };

  /* ---------------- 9. 事件绑定 ---------------- */
  DTable.prototype.bind = function () {
    var self = this;

    // 工具栏搜索
    if (this.searchInput) {
      var onInput = debounce(function () {
        self.state.search = self.searchInput.value.trim().toLowerCase();
        self.state.page = 1;
        self.update();
        if (self.opts.mode === 'scroll' && self.scrollEl) self.scrollEl.scrollTop = 0;
      }, 200);
      on(this.searchInput, 'input', onInput);
      on(this.searchInput, 'keydown', function (e) { e.stopPropagation(); });
    }

    // 滚动阴影
    if (this.scrollEl) {
      on(this.scrollEl, 'scroll', function () {
        self.root.classList.toggle('is-scrolled', self.scrollEl.scrollTop > 0);
      });
    }

    // 尺寸自适应
    var relayout = debounce(function () { self.layout(); }, 120);
    this._relayout = relayout;
    on(global, 'resize', relayout);
    if (global.ResizeObserver) {
      this._ro = new ResizeObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
          if (entries[i].target === self.scrollEl) { relayout(); break; }
        }
      });
      this._ro.observe(this.scrollEl);
    }
  };

  DTable.prototype.destroy = function () {
    this.closePopover();
    if (this._ro) { try { this._ro.disconnect(); } catch (e) {} this._ro = null; }
    if (this._relayout) global.removeEventListener('resize', this._relayout);
  };

  /* ---------------- 初始化入口 ---------------- */
  DTable.prototype.init = function () {
    this.normalize();
    this.buildModel();
    this.render();
    this.bind();
    this.update();
    this.layout();
    var self = this;
    if (DOC.fonts && DOC.fonts.ready) {
      DOC.fonts.ready.then(function () { setTimeout(function () { self.layout(); }, 60); });
    }
    return this;
  };

  /* ======================================================================
   * docsify 插件注册与全局入口
   * ==================================================================== */
  var activeInstances = [];
  var _relayoutAll = debounce(function () {
    activeInstances.forEach(function (ins) { ins.layout(); });
  }, 150);

  function parseDataOptions(table, globalOpts) {
    var o = assign({}, DEFAULTS, globalOpts || {});
    function attr(name) { return table.getAttribute(name); }
    var m = attr('data-mode');
    if (m === 'pagination' || m === 'scroll' || m === 'full') o.mode = m;
    var ps = attr('data-page-size');
    if (ps) { ps = parseInt(ps, 10); if (ps > 0) o.pageSize = ps; }
    var mh = attr('data-max-height');
    if (mh != null) { mh = parseInt(mh, 10); if (mh >= 0) o.maxHeight = mh; }
    var cm = attr('data-count-mode');
    if (cm === 'group' || cm === 'first-column' || cm === 'row') o.countMode = cm;
    var bools = { 'data-sortable': 'sortable', 'data-filterable': 'filterable', 'data-searchable': 'searchable', 'data-fit-width': 'fitWidth', 'data-stripe': 'stripe', 'data-count': 'count' };
    Object.keys(bools).forEach(function (k) {
      var v = attr(k);
      if (v === 'false' || v === 'true') o[bools[k]] = v === 'true';
    });
    var mn = attr('data-min-col-width');
    if (mn) { mn = parseInt(mn, 10); if (mn > 0) o.minColWidth = mn; }
    var mx = attr('data-max-col-width');
    if (mx) { mx = parseInt(mx, 10); if (mx > 0) o.maxColWidth = mx; }
    return o;
  }

  function enhanceAll(ctx, globalOpts) {
    // 外部手动调用 enhance 时可能只传部分配置，这里先合并默认值
    globalOpts = assign({}, DEFAULTS, globalOpts || {});

    // 清理上一页实例与残留浮层
    activeInstances.forEach(function (ins) { ins.destroy(); });
    activeInstances = [];
    toArray(DOC.querySelectorAll('.dtable-popover')).forEach(function (p) { p.parentNode.removeChild(p); });

    if (!ctx) return;
    var tables = toArray(ctx.querySelectorAll('table'));
    tables.forEach(function (table) {
      if (table.getAttribute('data-dtable')) return;         // 已增强
      if (table.closest && table.closest('.dtable')) return; // 已在增强容器内（嵌套表格不处理）
      if (table.closest('.no-dtable')) return;
      var explicit = table.classList.contains('dtable');
      if (!globalOpts.auto && !explicit) return;
      // 记录原位置，增强失败时可以把表格放回去，避免内容丢失
      var parent = table.parentNode;
      var next = table.nextSibling;
      try {
        var ins = new DTable(table, parseDataOptions(table, globalOpts)).init();
        activeInstances.push(ins);
      } catch (e) {
        // 增强失败时回退原生渲染，不影响文档内容
        table.removeAttribute('data-dtable');
        table.classList.remove('dtable-table');
        try {
          if (parent && parent.parentNode) parent.insertBefore(table, next);
          else if (parent) parent.appendChild(table);
        } catch (e2) { /* 尽力而为 */ }
        if (global.console) console.warn('[docsify-dtable] 表格增强失败，已回退原生渲染：', e);
      }
    });

    // 检测插件 CSS 是否生效：若 .dtable-scope 上读不到插件定义的 CSS 变量，
    // 说明 docsify-dtable.css 未加载或引入顺序在主题之前，给出明确提示
    // （布局关键属性已有 JS 内联兜底，但样式仍会缺失）
    var probe = DOC.querySelector('.markdown-section .dtable-scope');
    if (probe && global.getComputedStyle(probe).getPropertyValue('--dt-accent') === '' && global.console) {
      console.warn('[docsify-dtable] 未检测到插件 CSS 的作用（.dtable-scope 上缺少 --dt-accent 变量）。' +
        '请确认 docsify-dtable.css 已引入，且位于主题 CSS 之后；否则表格样式会异常。');
    }

    if (DOC.fonts && DOC.fonts.ready) {
      DOC.fonts.ready.then(function () { setTimeout(_relayoutAll, 60); });
    }
  }

  function docsifyDTablePlugin(hook, vm) {
    var globalOpts = assign({}, DEFAULTS, ((vm && vm.config) || global.$docsify || {}).dtable || {});
    hook.doneEach(function () {
      var ctx = DOC.querySelector('.markdown-section');
      enhanceAll(ctx, globalOpts);
    });
  }

  // 全局 API（便于调试与手动增强）
  var api = {
    version: VERSION,
    defaults: DEFAULTS,
    plugin: docsifyDTablePlugin,
    enhance: enhanceAll
  };
  global.docsifyDTable = api;

  // 自动注册到 docsify
  if (global.$docsify) {
    global.$docsify.plugins = toArray(global.$docsify.plugins || []);
    global.$docsify.plugins.push(docsifyDTablePlugin);
  }
})(window);
