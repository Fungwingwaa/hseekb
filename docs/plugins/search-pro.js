/*!
 * docsify-search-pro v1.2.0
 * 面向中文的本地全文搜索：构建期索引 + 运行时检索，零依赖。
 *
 * v1.1.0（兼容性修复，检索逻辑与性能未改动）
 *   - 移除 body{position:fixed} 式滚动锁：iOS 上「body 固定 + 输入框聚焦」会锁死页面
 *   - 新增 touchmove 拦截，替代 iOS 14 不支持的 overscroll-behavior
 *   - 上下键不再使用 scrollIntoView(options)（iOS 15.4 前不支持参数对象）
 *   - 跳转定位按 scrollBehavior 能力选择 scrollTo 写法
 *
 * v1.2.0（关闭路径修复）
 *   - 移动端补上显式关闭按钮：原先整屏弹层没有任何可点出口，只能按 Esc（手机没有）
 *   - touchmove 增加 6px 阈值，不再因为手指抖动就 preventDefault 而吞掉 click
 *   - 点遮罩改用 click + touchend 判定（mousedown 在触摸链上不可靠）
 *   - 移动端打开时压入一条历史记录：「返回」即关闭搜索
 *   - 路由变化（后退/锚点）时自动收起，并跳过滚动还原
 *
 * 特点：
 *   - 段级全文扫描，中文 / 英文 / 数字 / 混排均可检索
 *   - BM25 排序 + 短语 / 标题 / 路径加权
 *   - 结果片段高亮、分类标签、日期、面包屑
 *   - 封面页搜索框 + 侧边栏入口 + 全站弹层（Ctrl/Cmd+K）
 *   - 键盘导航、输入法安全（composition）、暗色主题、移动端自适应
 *
 * 索引由 build.js 生成（只存段落文本，不建倒排表），运行时不抓取任何 Markdown 文件。
 */
(function (global) {
  'use strict';

  var VERSION = '1.2.0';
  var DOC = global.document;

  /* ======================================================================
   * 配置
   * ==================================================================== */
  var DEFAULTS = {
    indexUrl: 'search/index.json',
    placeholder: '搜索法规、标准、条文…',
    noData: '没有找到相关结果，换个关键词试试',
    hotkey: true,
    preload: true,
    coverpage: true,
    sidebar: true,
    debounce: 100,
    // 结果展示：按文档聚合，文档间按 路径 -> order -> date 排序
    maxDocs: 30,          // 最多显示多少篇文档
    maxHitsPerDoc: 3,     // 每篇文档默认显示几处命中，超出折叠
    highlight: true,      // 跳转后在正文里高亮关键词并定位到准确段落
    recentKey: 'docsify-search-pro:recent'
  };

  var PUNCT_RE = /[\s,，、;；。.．:：!！?？()（）[\]【】{}<>《》"“”'‘’|/\\]+/;
  // BM25 参数
  var K1 = 1.2;
  var B = 0.75;

  /* ======================================================================
   * 工具
   * ==================================================================== */
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }


  // 查询串 -> 词项数组（支持 "短语" 与常见标点分隔）
  function parseQuery(q) {
    var raw = String(q == null ? '' : q).replace(/\u3000/g, ' ').trim();
    if (!raw) return [];

    var phrases = [];
    raw = raw.replace(/"([^"]+)"/g, function (_, p) {
      p = p.trim();
      if (p) phrases.push(p);
      return ' ' + p + ' ';
    });

    var terms = raw.split(PUNCT_RE).filter(Boolean).concat(phrases);
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < terms.length; i++) {
      var key = terms[i].toLowerCase();
      if (!seen[key]) { seen[key] = 1; out.push(terms[i]); }
    }
    return out;
  }

  /* ======================================================================
   * 索引
   *
   * v2 只存「段」：{doc, anchor, heading, text, len}。
   * 不再建倒排表 —— 实测 1896 段 / 5.7MB 正文全量扫描 ≤1.3ms，
   * 而倒排表要占 3.8MB（39% 体积），性价比极低。
   * ==================================================================== */
  var state = {
    opts: null,
    docs: [],
    chunks: [],        // { doc, anchor, heading, text, len, _st }
    avgLen: 1,
    manifest: null,        // 已加载的 manifest（index.json，仅标题/路径/分类元数据）
    manifestLoading: null, // manifest 加载中的 Promise
    loading: null,         // 正文分片加载中的 Promise
    ready: false           // 正文分片是否全部就绪（可全文检索）
  };

  function fetchJson(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error(url + ' -> HTTP ' + res.status);
      return res.json();
    });
  }

  // 轻量阶段：只拉 index.json（标题/路径/分类元数据），不含正文分片。
  // 首屏 / 打开搜索框时预载，正文分片等真正输入关键词时再按需加载。
  function loadManifest() {
    if (state.manifest) return Promise.resolve(state.manifest);
    if (state.manifestLoading) return state.manifestLoading;

    state.manifestLoading = fetchJson(state.opts.indexUrl)
      .then(function (manifest) {
        state.manifest = manifest;
        state.docs = manifest.docs || [];
        state.avgLen = manifest.avgLen || 1;
        return manifest;
      })
      .catch(function (err) {
        state.manifestLoading = null;
        throw err;
      });

    return state.manifestLoading;
  }

  // 完整加载：manifest + 全部分片（正文）。首次搜索时按需调用。
  function loadIndex(onProgress) {
    if (state.ready) return Promise.resolve();
    if (state.loading) return state.loading;

    state.loading = loadManifest()
      .then(function (manifest) {
        var shardUrls = manifest.shards || [];
        var done = 0;
        var chunks = [];

        return Promise.all(shardUrls.map(function (url, idx) {
          return fetchJson(url).then(function (shard) {
            return { idx: idx, shard: shard };
          });
        })).then(function (parts) {
          // 按分片顺序拼接，保证 chunk id 全局递增
          parts.sort(function (a, b) { return a.idx - b.idx; });

          parts.forEach(function (part) {
            var list = part.shard.chunks || [];
            for (var i = 0; i < list.length; i++) {
              var c = list[i];
              chunks.push({
                doc: c[0],
                anchor: c[1] || '',
                heading: c[2] || '',
                text: c[3] || '',
                len: c[4] || 1
              });
            }
            done++;
            if (onProgress) onProgress(done, shardUrls.length);
          });

          state.chunks = chunks;
          state.ready = true;
          state.loading = null;
        });
      })
      .catch(function (err) {
        state.loading = null;
        throw err;
      });

    return state.loading;
  }

  /* ======================================================================
   * 检索
   * ==================================================================== */
  function searchTextOf(chunk) {
    if (chunk._st == null) chunk._st = (chunk.heading + '\n' + chunk.text).toLowerCase();
    return chunk._st;
  }

  function now() {
    return global.performance && global.performance.now ? global.performance.now() : Date.now();
  }

  function elapsed(started) {
    return Math.max(1, Math.round(now() - started));
  }

  // 统计 needle 在 hay 中出现的次数（不重叠）
  function countOccurrences(hay, needle) {
    var n = 0;
    var i = 0;
    while ((i = hay.indexOf(needle, i)) !== -1) {
      n++;
      i += needle.length;
    }
    return n;
  }

  // 文档分组排序复用共享模块（plugins/shared-utils.js：自然序目录 + order + date）
  var compareGroups = (global.docsifyShared && global.docsifyShared.compareGroups) ||
    function (a, b) { return 0; };

  // 返回按文档聚合的结果：{ groups, totalDocs, totalHits, ... }
  function search(rawQuery) {
    var started = now();
    var terms = parseQuery(rawQuery);
    if (!terms.length) {
      return { groups: [], totalDocs: 0, totalHits: 0, terms: [], elapsed: 0 };
    }

    var lowerTerms = terms.map(function (t) { return t.toLowerCase(); });
    var byDoc = new Map();
    var hitCount = 0;

    // 全量扫描：AND 语义，所有词项都必须出现
    for (var c = 0; c < state.chunks.length; c++) {
      var chunk = state.chunks[c];
      var st = searchTextOf(chunk);

      var ok = true;
      for (var t = 0; t < lowerTerms.length; t++) {
        if (st.indexOf(lowerTerms[t]) < 0) { ok = false; break; }
      }
      if (!ok) continue;

      var group = byDoc.get(chunk.doc);
      if (!group) {
        group = { docIndex: chunk.doc, hits: [], best: 0 };
        byDoc.set(chunk.doc, group);
      }
      var score = scoreChunk(chunk, st, lowerTerms);
      group.hits.push({ id: c, chunk: chunk, score: score });
      if (score > group.best) group.best = score;
      hitCount++;
    }

    var groups = [];
    byDoc.forEach(function (g) {
      var doc = state.docs[g.docIndex] || {};
      // 文档内按段落出现顺序排列，符合阅读逻辑
      g.hits.sort(function (a, b) { return a.id - b.id; });
      groups.push({
        path: doc.p || '',
        title: doc.t || (g.hits[0] && g.hits[0].chunk.heading) || doc.p || '',
        shortTitle: doc.s || '',
        date: doc.d || '',
        order: doc.o,
        category: doc.c || [],
        tags: doc.g || [],
        hits: g.hits,
        best: g.best
      });
    });

    groups.sort(compareGroups);

    var shown = groups.slice(0, state.opts.maxDocs);
    return {
      groups: shown,
      totalDocs: groups.length,
      totalHits: hitCount,
      terms: terms,
      lowerTerms: lowerTerms,
      elapsed: elapsed(started)
    };
  }

  // 打分：TF 饱和 + 段长归一化 + 短语 / 标题 / 路径加权。
  // 查询是 AND 语义（词项必现），稀有词本身就是强约束，因此不需要 idf。
  function scoreChunk(chunk, st, lowerTerms) {
    // 段长下限：导航 / 目录残片等极短段不应因「短」而获得高分
    var len = Math.max(chunk.len || 1, state.avgLen * 0.45);
    var score = 0;

    for (var i = 0; i < lowerTerms.length; i++) {
      var f = countOccurrences(st, lowerTerms[i]);
      if (!f) continue;
      score += (f * (K1 + 1)) / (f + K1 * (1 - B + B * len / state.avgLen));
    }

    // 多词相邻（短语整体命中）显著加权
    if (lowerTerms.length > 1 && st.indexOf(lowerTerms.join('')) >= 0) {
      score *= 1.25;
    }

    // 标题命中
    var heading = chunk.heading.toLowerCase();
    for (var h = 0; h < lowerTerms.length; h++) {
      if (heading.indexOf(lowerTerms[h]) >= 0) { score *= 1.9; break; }
    }

    // 路径命中（分类 / 法规名）
    var doc = state.docs[chunk.doc];
    if (doc && doc.p) {
      var pathStr = doc.p.toLowerCase();
      for (var q = 0; q < lowerTerms.length; q++) {
        if (pathStr.indexOf(lowerTerms[q]) >= 0) { score *= 1.12; break; }
      }
    }
    return score;
  }

  // 文档级链接（无锚点）
  function groupHref(group) {
    var path = (group.path || '').replace(/^\.?\//, '');
    if (path === 'README') path = '';
    return '#/' + path;
  }

  // 段落级链接
  function hitHref(group, hit) {
    var base = groupHref(group);
    var anchor = hit.chunk.anchor;
    return anchor ? base + '?id=' + anchor : base;
  }

  /* ======================================================================
   * 片段与高亮
   * ==================================================================== */
  function makeSnippet(chunk, lowerTerms) {
    var heading = chunk.heading || '';
    var text = chunk.text || '';
    var st = (heading + '\n' + text).toLowerCase();

    // 优先使用正文中的命中位置，避免片段只剩标题
    var offset = heading.length + 1;
    var pos = -1;
    for (var i = 0; i < lowerTerms.length; i++) {
      var idx = st.indexOf(lowerTerms[i], offset);
      if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
    }
    if (pos === -1) {
      for (var j = 0; j < lowerTerms.length; j++) {
        var idx2 = st.indexOf(lowerTerms[j]);
        if (idx2 !== -1 && (pos === -1 || idx2 < pos)) pos = idx2;
      }
    }
    if (pos === -1) pos = 0;

    var start = Math.max(0, pos - 30);
    var end = Math.min(st.length, start + 118);

    if (start > 0) {
      // 向前对齐到最近的句读，避免片段从词中间开始
      var cut = Math.max(st.lastIndexOf('，', pos), st.lastIndexOf('。', pos), st.lastIndexOf(' ', pos));
      if (cut > start - 14 && cut < pos) start = cut + 1;
    }
    // 去掉开头残留的标点与空白
    while (start < end && /[\s，。、；：,.;:!?？!）)】」』]/.test(st.charAt(start))) start++;

    var slice = st.slice(start, end).replace(/\s+/g, ' ');
    var html = highlight(slice, lowerTerms);
    return (start > 0 ? '…' : '') + html + (end < st.length ? '…' : '');
  }

  // 在已转义的片段上做高亮：先按原始文本切分，再逐段转义，避免破坏实体
  function highlight(text, lowerTerms) {
    var ranges = [];
    var lower = text.toLowerCase();

    for (var i = 0; i < lowerTerms.length; i++) {
      var q = lowerTerms[i];
      if (!q) continue;
      var from = 0;
      while (ranges.length < 200) {
        var idx = lower.indexOf(q, from);
        if (idx === -1) break;
        ranges.push([idx, idx + q.length]);
        from = idx + q.length;
      }
    }
    if (!ranges.length) return escapeHtml(text);

    ranges.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var merged = [ranges[0]];
    for (var r = 1; r < ranges.length; r++) {
      var last = merged[merged.length - 1];
      if (ranges[r][0] <= last[1]) {
        last[1] = Math.max(last[1], ranges[r][1]);
      } else {
        merged.push(ranges[r]);
      }
    }

    var out = '';
    var cursor = 0;
    for (var m = 0; m < merged.length; m++) {
      var seg = merged[m];
      out += escapeHtml(text.slice(cursor, seg[0]));
      out += '<mark class="sp-mark">' + escapeHtml(text.slice(seg[0], seg[1])) + '</mark>';
      cursor = seg[1];
    }
    out += escapeHtml(text.slice(cursor));
    return out;
  }

  // 生成定位指纹：取「第一个关键词前 16 字 + 关键词本身」，用于跳转后在正文里
  // 精确定位到段落。结尾落在关键词内，避免跨越文本节点导致定位偏移到下一句。
  function makeFingerprint(text, lowerTerms) {
    if (!text) return '';
    var lower = text.toLowerCase();
    var pos = text.length;
    var term = '';
    for (var i = 0; i < lowerTerms.length; i++) {
      var idx = lower.indexOf(lowerTerms[i]);
      if (idx !== -1 && idx < pos) { pos = idx; term = lowerTerms[i]; }
    }
    if (pos >= text.length) pos = 0;
    var start = Math.max(0, pos - 12);
    var end = Math.min(text.length, pos + (term ? term.length : 0) + 12);
    // 去掉所有空白：chunk.text 用空格连接换行，而 DOM textContent 里换行被 HTML
    // 结构消化（无空格），去空白后两者才能对齐匹配
    return text.slice(start, end).replace(/\s+/g, '');
  }

  /* ======================================================================
   * 界面
   * ==================================================================== */
  var ui = {
    overlay: null,
    panel: null,
    input: null,
    results: null,
    count: null,
    loading: null,
    activeIndex: -1,
    items: [],
    lastFocus: null,
    indexState: 'idle'   // idle | loading | ready | error
  };

  var ICON_SEARCH =
    '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">' +
    '<circle cx="8.6" cy="8.6" r="5.8" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
    '<path d="M13 13l4.4 4.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  var ICON_CLOSE =
    '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" focusable="false">' +
    '<path d="M5 5l10 10M15 5L5 15" fill="none" stroke="currentColor" ' +
    'stroke-width="1.9" stroke-linecap="round"/></svg>';

  function buildOverlay() {
    if (ui.overlay) return;

    var overlay = DOC.createElement('div');
    overlay.className = 'sp-overlay';
    overlay.setAttribute('hidden', '');

    var panel = DOC.createElement('div');
    panel.className = 'sp-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', '全站搜索');

    panel.innerHTML =
      '<div class="sp-head">' +
        '<span class="sp-icon">' + ICON_SEARCH + '</span>' +
        '<input class="sp-input" type="search" autocomplete="off" autocorrect="off" ' +
          'autocapitalize="off" spellcheck="false" aria-label="搜索关键词" ' +
          'aria-controls="sp-results" />' +
        '<span class="sp-spinner" hidden></span>' +
        '<button class="sp-clear" type="button" aria-label="清空" hidden>&times;</button>' +
        '<kbd class="sp-kbd">Esc</kbd>' +
        '<button class="sp-close" type="button" aria-label="关闭搜索">' + ICON_CLOSE + '</button>' +
      '</div>' +
      '<div class="sp-meta">' +
        '<span class="sp-count"></span>' +
        '<span class="sp-tip">↑↓ 选择 · Enter 打开 · Esc 关闭</span>' +
      '</div>' +
      '<div class="sp-results" id="sp-results" role="region" aria-label="搜索结果"></div>' +
      '<div class="sp-foot">' +
        '<span class="sp-brand">搜索由本地索引提供 · 支持中文分词</span>' +
      '</div>';

    overlay.appendChild(panel);
    DOC.body.appendChild(overlay);

    ui.overlay = overlay;
    ui.panel = panel;
    ui.input = panel.querySelector('.sp-input');
    ui.results = panel.querySelector('.sp-results');
    ui.count = panel.querySelector('.sp-count');
    ui.loading = panel.querySelector('.sp-spinner');
    ui.clearBtn = panel.querySelector('.sp-clear');
    ui.closeBtn = panel.querySelector('.sp-close');

    bindUi();
  }

  function bindUi() {
    var input = ui.input;

    // 关闭按钮（手机上没有 Esc 键，这是主要出口）
    // 键盘弹起时 iOS 偶尔把第一次点按只当作「收起键盘」，click 会丢，
    // 所以直接在 touchend 上关闭，并阻止后续重复的合成 click。
    var closeTapped = false;
    ui.closeBtn.addEventListener('touchend', function (e) {
      closeTapped = true;
      global.setTimeout(function () { closeTapped = false; }, 700);
      if (e.cancelable) e.preventDefault();
      close();
    }, { passive: false });
    ui.closeBtn.addEventListener('click', function () {
      if (closeTapped) return;
      close();
    });

    // 点遮罩空白关闭。
    // 只在 target 就是遮罩本身时生效；不再用 mousedown —— 触屏上 touchmove
    // 一旦被 preventDefault，浏览器就不再补发 mousedown/click，原本「点一下
    // 没反应」就是这么来的。触摸路径改由 bindTouchGuard 里的 touchend 兜底。
    ui.overlay.addEventListener('click', function (e) {
      if (e.target === ui.overlay) close();
    });

    input.addEventListener('input', function () {
      if (input.isComposing) return;
      ui.clearBtn.hidden = !input.value;
      onQuery();
    });

    // 中文输入法：组合期间不检索
    input.addEventListener('compositionstart', function () { input.isComposing = true; });
    input.addEventListener('compositionend', function () {
      input.isComposing = false;
      ui.clearBtn.hidden = !input.value;
      onQuery();
    });

    // 绑定到面板而非输入框：点击「展开」等按钮后焦点会离开 input，
    // 此时上下键 / 回车仍应可用
    ui.panel.addEventListener('keydown', onKeydown);

    ui.clearBtn.addEventListener('click', function () {
      input.value = '';
      ui.clearBtn.hidden = true;
      onQuery();
      input.focus();
    });

    // 移动端滚动穿透拦截（iOS 14 不支持 overscroll-behavior）
    bindTouchGuard();

    // 结果点击（事件委托）
    ui.results.addEventListener('click', function (e) {
      var more = e.target.closest ? e.target.closest('.sp-more') : null;
      if (more) { toggleGroup(more); return; }

      var item = e.target.closest ? e.target.closest('.sp-hit, .sp-group-head') : null;
      if (item) navigateFromEl(item);
    });

    ui.results.addEventListener('mousemove', function (e) {
      var item = e.target.closest ? e.target.closest('.sp-hit, .sp-group-head') : null;
      if (item) {
        var idx = Number(item.getAttribute('data-nav'));
        if (idx !== ui.activeIndex) setActive(idx, false);
      }
    });

    DOC.addEventListener('keydown', function (e) {
      if (!ui.overlay || ui.overlay.hasAttribute('hidden')) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      if (e.key === 'Tab') trapFocus(e);
    }, true);

    // 浏览器前进/后退、点击文档内锚点时收起浮层，
    // 避免「退不出去」——尤其 iOS 侧滑返回会直接改路由
    var closeOnRoute = function () {
      // 刚由 close() 主动 back 出来的那一次 popstate 不要当真，
      // 否则「关掉后马上重新打开」会被自己触发的后退立刻又关一次
      if (ignoreNextPop) { ignoreNextPop = false; return; }
      historyPushed = false;      // 已经在后退了，不要再 back 一次
      if (ui.overlay && !ui.overlay.hasAttribute('hidden')) close(true);
    };
    global.addEventListener('popstate', closeOnRoute);
    global.addEventListener('hashchange', closeOnRoute);
  }

  function trapFocus(e) {
    var focusables = ui.panel.querySelectorAll('input, button, [href], [tabindex]:not([tabindex="-1"])');
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (e.shiftKey && DOC.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && DOC.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function onKeydown(e) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(Math.min(ui.activeIndex + 1, ui.items.length - 1), true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(ui.activeIndex - 1, -1), true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (ui.activeIndex >= 0 && ui.items[ui.activeIndex]) {
        navigateFromEl(ui.items[ui.activeIndex]);
      } else if (ui.items[0]) {
        navigateFromEl(ui.items[0]);
      }
    }
  }

  function setActive(idx, scroll) {
    if (ui.activeIndex >= 0 && ui.items[ui.activeIndex]) {
      ui.items[ui.activeIndex].classList.remove('is-active');
    }
    ui.activeIndex = idx;
    if (idx >= 0 && ui.items[idx]) {
      var el = ui.items[idx];
      el.classList.add('is-active');
      if (scroll !== false) scrollItemIntoView(el);
    }
  }

  // 键盘上下键时让条目进入结果区可视范围。
  // 不用 scrollIntoView({block:'nearest'})：iOS 15.4 之前不支持参数对象，
  // 传对象会被当成 true，把整个页面直接滚到顶部。
  function scrollItemIntoView(el) {
    var box = ui.results;
    if (!box || !el.getBoundingClientRect) return;
    var boxRect = box.getBoundingClientRect();
    var elRect = el.getBoundingClientRect();
    if (elRect.top < boxRect.top + 4) {
      box.scrollTop += elRect.top - boxRect.top - 4;
    } else if (elRect.bottom > boxRect.bottom - 4) {
      box.scrollTop += elRect.bottom - boxRect.bottom + 4;
    }
  }

  // 从触摸点向上找可滚动的容器（结果列表 / 用户自定义 overflow 容器）
  function scrollableAncestor(node) {
    while (node && node !== ui.overlay && node.nodeType === 1) {
      var cs = global.getComputedStyle(node);
      var oy = cs.overflowY;
      if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
        node.scrollHeight > node.clientHeight + 1) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  // 锁住底层页面的滚动：
  // iOS 14 既不吃 overflow: hidden，也不认 overscroll-behavior，
  // 所以额外在遮罩上拦 touchmove；结果区内部仍可正常滑动。
  function bindTouchGuard() {
    if (ui.touchBound) return;
    ui.touchBound = true;

    var SLOP = 6;       // 手指抖动阈值：小于它仍算「点按」
    var TAP_MAX = 12;   // touchend 仍算点按的最大位移
    var startX = 0;
    var startY = 0;
    var box = null;
    var moved = false;
    var tapTarget = null;

    ui.overlay.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { tapTarget = null; return; }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      moved = false;
      tapTarget = e.target;
      box = scrollableAncestor(e.target);
    }, { passive: true });

    ui.overlay.addEventListener('touchmove', function (e) {
      if (e.touches.length !== 1) { if (e.cancelable) e.preventDefault(); return; }
      var dx = e.touches[0].clientX - startX;
      var dy = e.touches[0].clientY - startY;

      // 关键：微小的位移不能拦。touchmove 一旦 preventDefault，iOS 就不再
      // 补发后续的 mousedown/mouseup/click，按钮和遮罩会直接变成「点不动」。
      if (!moved) {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        moved = true;
      }

      if (Math.abs(dx) > Math.abs(dy)) return;   // 横向手势交给浏览器

      if (!box) { e.preventDefault(); return; }  // 不在可滚动区域：底层页面不动

      // 手指下滑(dy>0) → 需要 scrollTop 还能减；上滑(dy<0) → 需要还能加。
      // 到边界就拦掉，避免把滚动传给底下的文档（iOS 的橡皮筋回弹）
      var atTop = box.scrollTop <= 0;
      var atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
      if ((dy > 0 && atTop) || (dy < 0 && atBottom)) e.preventDefault();
    }, { passive: false });

    // 手指抬起：起点在遮罩空白、且基本没移动 → 当作「点遮罩关闭」。
    // 不等 click，因为上面的 preventDefault 可能已经把 click 取消了。
    ui.overlay.addEventListener('touchend', function (e) {
      var wasOverlay = tapTarget === ui.overlay;
      tapTarget = null;
      if (!wasOverlay || moved) return;
      var t = e.changedTouches && e.changedTouches[0];
      if (t && (Math.abs(t.clientX - startX) > TAP_MAX || Math.abs(t.clientY - startY) > TAP_MAX)) return;
      close();
    }, { passive: true });

    ui.overlay.addEventListener('touchcancel', function () { tapTarget = null; }, { passive: true });
  }

  var pendingQuery = null;
  function onQuery() {
    var q = ui.input.value;
    if (pendingQuery) clearTimeout(pendingQuery);
    pendingQuery = setTimeout(function () { runSearch(q); }, state.opts.debounce);
  }

  function runSearch(q) {
    if (!q.trim()) {
      renderRecent();
      return;
    }
    if (ui.indexState === 'error') {
      renderState('搜索索引加载失败，请先执行 <code>node build.js</code> 生成索引');
      return;
    }
    if (!state.ready) {
      renderState('正在加载索引…');
      ensureIndex().then(function () {
        if (ui.input.value.trim() === q.trim()) runSearch(ui.input.value);
      }).catch(function () {
        renderState('搜索索引加载失败，请先执行 <code>node build.js</code> 生成索引');
      });
      return;
    }

    var res = search(q);
    renderResults(res, q);
  }

  function ensureIndex() {
    if (state.ready) return Promise.resolve();
    if (ui.pendingIndex) return ui.pendingIndex;
    if (ui.indexState === 'error') {
      return Promise.reject(ui.indexError || new Error('索引不可用'));
    }
    ui.loading.hidden = false;
    ui.indexState = 'loading';
    ui.pendingIndex = loadIndex(function (done, total) {
      ui.count.textContent = '正在加载索引 ' + done + '/' + total;
    }).then(function () {
      ui.loading.hidden = true;
      ui.indexState = 'ready';
      ui.pendingIndex = null;
    }).catch(function (err) {
      ui.loading.hidden = true;
      ui.indexState = 'error';
      ui.indexError = err;
      ui.pendingIndex = null;
      if (global.console) console.warn('[search-pro] 索引加载失败：', err);
      throw err;
    });
    return ui.pendingIndex;
  }

  function renderState(text) {
    ui.results.innerHTML = '<div class="sp-state">' + text + '</div>';
    ui.count.textContent = '';
    ui.items = [];
    ui.activeIndex = -1;
  }

  function renderRecent() {
    var recent = readRecent();
    ui.count.textContent = '';
    if (!recent.length) {
      ui.results.innerHTML =
        '<div class="sp-state sp-state--hint">' +
          '<div class="sp-state-title">输入关键词开始检索</div>' +
          '<div class="sp-state-sub">支持中文、英文、数字与混排，例如「水污染」「GB 3095」「排污许可」</div>' +
        '</div>';
      ui.items = [];
      ui.activeIndex = -1;
      return;
    }
    var html = '<div class="sp-section">最近搜索</div>';
    recent.forEach(function (t) {
      html += '<button type="button" class="sp-recent" data-recent="' + escapeHtml(t) + '">' +
        ICON_SEARCH + '<span>' + escapeHtml(t) + '</span></button>';
    });
    ui.results.innerHTML = html;
    ui.items = [];
    ui.activeIndex = -1;

    ui.results.querySelectorAll('.sp-recent').forEach(function (btn) {
      btn.addEventListener('click', function () {
        ui.input.value = btn.getAttribute('data-recent');
        ui.clearBtn.hidden = false;
        ui.input.focus();
        onQuery();
      });
    });
  }

  // 折叠状态：groupIndex -> 是否展开
  var expanded = {};

  function renderResults(res, q) {
    ui.activeIndex = -1;
    expanded = {};

    if (!res.totalHits) {
      ui.results.innerHTML =
        '<div class="sp-state">' +
          '<div class="sp-state-title">' + escapeHtml(state.opts.noData) + '</div>' +
          '<div class="sp-state-sub">试试更短的关键词，或检查是否有错别字</div>' +
        '</div>';
      ui.count.textContent = '0 条结果';
      ui.items = [];
      return;
    }

    saveRecent(q);

    var parts = [res.totalDocs + ' 篇文档', res.totalHits + ' 处匹配'];
    var text = '找到 ' + parts.join(' · ') + ' · ' + res.elapsed + ' ms';
    if (res.totalDocs > res.groups.length) {
      text += '（显示前 ' + res.groups.length + ' 篇）';
    }
    ui.count.textContent = text;

    lastLowerTerms = res.lowerTerms.slice();
    ui.results.innerHTML = buildGroupsHtml(res.groups, res.lowerTerms);
    refreshItems();
  }

  function buildGroupsHtml(groups, lowerTerms) {
    var html = '';
    groups.forEach(function (g, gi) {
      var href = groupHref(g);
      var meta = [];
      if (g.category && g.category.length) meta.push(escapeHtml(g.category[0]));
      if (g.date) meta.push(escapeHtml(g.date));

      html += '<div class="sp-group" data-group="' + gi + '">';

      html += '<a class="sp-group-head" data-href="' + escapeHtml(href) + '">' +
        '<span class="sp-group-title">' + escapeHtml(g.title) + '</span>' +
        '<span class="sp-group-badge">' + g.hits.length + '</span>' +
      '</a>';

      if (meta.length) {
        html += '<div class="sp-group-meta">' + meta.join('<span class="sp-dot">·</span>') + '</div>';
      }

      html += '<div class="sp-hit-list">';
      g.hits.forEach(function (h, hi) {
        var hidden = hi >= state.opts.maxHitsPerDoc;
        html += '<a class="sp-hit' + (hidden ? ' is-folded' : '') + '"' +
          ' data-href="' + escapeHtml(hitHref(g, h)) + '"' +
          ' data-anchor="' + escapeHtml(h.chunk.anchor || '') + '"' +
          ' data-fp="' + escapeHtml(makeFingerprint(h.chunk.text, lowerTerms)) + '">' +
          '<span class="sp-hit-bullet">·</span>' +
          '<span class="sp-hit-body">' +
            (h.chunk.heading && h.chunk.heading !== g.title
              ? '<span class="sp-hit-heading">' + escapeHtml(h.chunk.heading) + '</span>'
              : '') +
            '<span class="sp-hit-snippet">' + makeSnippet(h.chunk, lowerTerms) + '</span>' +
          '</span>' +
        '</a>';
      });
      html += '</div>';

      var rest = g.hits.length - state.opts.maxHitsPerDoc;
      if (rest > 0) {
        html += '<button type="button" class="sp-more" data-group="' + gi + '">' +
          '展开其余 ' + rest + ' 处' +
        '</button>';
      }

      html += '</div>';
    });
    return html;
  }

  // 重建可键盘导航的条目列表（跳过折叠项）
  function refreshItems() {
    ui.items = Array.prototype.slice.call(
      ui.results.querySelectorAll('.sp-hit:not(.is-folded), .sp-group-head'));
    // 按 DOM 顺序编号，供上下键使用
    ui.items.forEach(function (el, i) { el.setAttribute('data-nav', i); });
    if (ui.activeIndex >= ui.items.length) ui.activeIndex = -1;
  }

  function toggleGroup(btn) {
    var gi = Number(btn.getAttribute('data-group'));
    var groupEl = ui.results.querySelector('.sp-group[data-group="' + gi + '"]');
    if (!groupEl) return;

    var isOpen = expanded[gi];
    expanded[gi] = !isOpen;

    var hits = groupEl.querySelectorAll('.sp-hit');
    for (var i = state.opts.maxHitsPerDoc; i < hits.length; i++) {
      hits[i].classList.toggle('is-folded', isOpen);
    }

    var total = hits.length;
    var rest = total - state.opts.maxHitsPerDoc;
    btn.textContent = isOpen ? '展开其余 ' + rest + ' 处' : '收起';

    refreshItems();
    ui.input.focus();
  }

  // docsify 在 hashchange（source=history）时不会自动滚动到 ?id=，
  // 因此记录待跳转信息，等 doneEach 渲染完成后做「段落级定位 + 关键词高亮」
  var pendingNav = null;
  var lastLowerTerms = [];
  var supportsScrollOptions = !!(DOC.documentElement.style && DOC.documentElement.style.scrollBehavior);

  // 从结果条目元素读取跳转信息（href / 标题锚点 / 文本指纹）
  function navigateFromEl(el) {
    if (!el) return;
    navigate(
      el.getAttribute('data-href'),
      el.getAttribute('data-anchor') || '',
      el.getAttribute('data-fp') || ''
    );
  }

  function navigate(href, anchor, fingerprint) {
    if (!href) return;
    pendingNav = {
      anchor: anchor || '',
      fingerprint: fingerprint || '',
      terms: lastLowerTerms.slice()
    };
    close(true, true);   // 跳转由这里接管滚动与历史，关浮层时不要抢

    if (global.location.hash === href) applyPageHighlight();
    else global.location.hash = href;
  }

  /* ===== 跳转后：正文关键词高亮 + 段落级定位 ===== */

  function applyPageHighlight() {
    if (!pendingNav) return;
    var nav = pendingNav;
    pendingNav = null;

    var root = DOC.querySelector('.markdown-section');
    if (!root) return;

    // 1. 清除上一次的高亮
    clearPageHighlights(root);

    // 2. 先于高亮定位目标元素（原始 DOM 上匹配指纹，避免 mark 干扰）
    var target = locateTarget(root, nav);

    // 2.5 展开目标所在的折叠 <details>，否则下方高亮/脉冲/定位都不可见
    expandDetailsAncestors(target);

    // 3. 高亮正文关键词（可按 highlight 开关关闭）
    if (state.opts.highlight && nav.terms.length) highlightPageTerms(root, nav.terms);

    // 4. 目标段落加脉冲提示，帮用户一眼定位
    flashTarget(target);

    // 5. 滚动到目标（多次校正，抵消表格 ResizeObserver 的布局漂移）
    scrollToTarget(target, nav.anchor);
  }

  function locateTarget(root, nav) {
    var anchorEl = nav.anchor ? DOC.getElementById(nav.anchor) : null;

    if (nav.fingerprint) {
      // 指纹限定在标题锚点之后匹配，避免匹配到文档里更早出现的相同文本
      var el = findElementByText(root, nav.fingerprint, anchorEl || undefined);
      if (el) return el;
    }
    if (anchorEl) return anchorEl;
    return null;
  }

  function blockAncestor(node) {
    var el = node.nodeType === 1 ? node : node.parentNode;
    while (el && el !== DOC.body) {
      if (/^(P|LI|H1|H2|H3|H4|H5|H6|TD|TH|DIV|BLOCKQUOTE|PRE|FIGURE|DETAILS)$/.test(el.nodeName)) {
        return el;
      }
      el = el.parentNode;
    }
    return el;
  }

  // 在正文文本流中查找 needle，返回所在块级元素。
  // afterEl 可选：只在其后的范围内匹配（用于把指纹限定在标题锚点之后）。
  function findElementByText(root, needle, afterEl) {
    if (!needle) return null;
    var walker = DOC.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentNode;
        if (p && (p.nodeName === 'MARK' || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE')) {
          return NodeFilter.FILTER_REJECT;
        }
        // 跳过 KaTeX 公式：在公式内部插 <mark> 会破坏排版
        if (p && p.closest && p.closest('.katex, .katex-display, .math-tex')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    var accumulated = '';
    var node;
    var started = !afterEl;
    while ((node = walker.nextNode())) {
      if (!started) {
        // 跳过 afterEl 及其之前的文本节点，只在其后匹配
        if (afterEl.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) started = true;
        else continue;
      }
      accumulated += node.nodeValue;
      // 去空白后再匹配（needle 本身已在 makeFingerprint 中去空白）
      if (accumulated.replace(/\s+/g, '').indexOf(needle) !== -1) return blockAncestor(node);
    }
    return null;
  }

  // 移除上一次插入的 <mark class="sp-page-mark">，恢复纯文本
  function clearPageHighlights(root) {
    var marks = root.querySelectorAll('mark.sp-page-mark');
    for (var i = 0; i < marks.length; i++) {
      var mark = marks[i];
      var parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(DOC.createTextNode(mark.textContent), mark);
    }
    try { root.normalize(); } catch (e) { /* 忽略 */ }
  }

  // 收集某段文本中所有词项的出现区间（排序 + 合并重叠）
  function findRanges(text, lowerTerms) {
    var lower = text.toLowerCase();
    var ranges = [];
    for (var i = 0; i < lowerTerms.length; i++) {
      var q = lowerTerms[i];
      if (!q) continue;
      var from = 0;
      while (ranges.length < 500) {
        var idx = lower.indexOf(q, from);
        if (idx === -1) break;
        ranges.push([idx, idx + q.length]);
        from = idx + q.length;
      }
    }
    if (!ranges.length) return null;

    ranges.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var merged = [ranges[0]];
    for (var r = 1; r < ranges.length; r++) {
      var last = merged[merged.length - 1];
      if (ranges[r][0] <= last[1]) last[1] = Math.max(last[1], ranges[r][1]);
      else merged.push(ranges[r]);
    }
    return merged;
  }

  // 遍历正文文本节点，把命中的关键词用 <mark class="sp-page-mark"> 包裹
  function highlightPageTerms(root, lowerTerms) {
    var walker = DOC.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentNode;
        if (p && (p.nodeName === 'MARK' || p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    var nodes = [];
    var node;
    while ((node = walker.nextNode())) nodes.push(node);

    nodes.forEach(function (textNode) {
      var ranges = findRanges(textNode.nodeValue, lowerTerms);
      if (!ranges) return;

      var frag = DOC.createDocumentFragment();
      var last = 0;
      ranges.forEach(function (range) {
        if (range[0] > last) {
          frag.appendChild(DOC.createTextNode(textNode.nodeValue.slice(last, range[0])));
        }
        var mark = DOC.createElement('mark');
        mark.className = 'sp-page-mark';
        mark.textContent = textNode.nodeValue.slice(range[0], range[1]);
        frag.appendChild(mark);
        last = range[1];
      });
      if (last < textNode.nodeValue.length) {
        frag.appendChild(DOC.createTextNode(textNode.nodeValue.slice(last)));
      }
      textNode.parentNode.replaceChild(frag, textNode);
    });
  }

  // 给定位到的段落加短暂脉冲背景，动画结束后移除类
  function flashTarget(target) {
    if (!target || !target.classList) return;
    target.classList.remove('sp-page-flash');
    // 强制回流以重启动画（连续点击同一段落时也能再次闪烁）
    void target.offsetWidth;
    target.classList.add('sp-page-flash');
    setTimeout(function () {
      if (target) target.classList.remove('sp-page-flash');
    }, 1800);
  }

  // 展开目标元素的所有 <details> 祖先。
  // 折叠状态下目标 display:none，getBoundingClientRect 全为 0，定位会失效。
  function expandDetailsAncestors(el) {
    var node = el;
    while (node && node.nodeType === 1 && node !== DOC.body) {
      if (node.nodeName === 'DETAILS' && !node.open) {
        node.open = true;
      }
      node = node.parentNode;
    }
  }

  // 判断元素是否为「可滚动容器」：overflow 为 auto/scroll/overlay，且内容确实溢出
  function isScrollable(el) {
    if (!el || el.nodeType !== 1) return false;
    var cs = global.getComputedStyle(el);
    var oy = cs.overflowY;
    if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
    return el.scrollHeight > el.clientHeight + 1;
  }

  // 让目标进入所有内部滚动容器的可视区（从内到外逐层滚动）。
  // 覆盖 docsify-dtable 的 .dtable-scroll 以及用户自定义的 overflow 容器。
  function scrollInnerContainers(el) {
    var containers = [];
    var node = el.parentNode;
    while (node && node.nodeType === 1 && node !== DOC.body) {
      if (isScrollable(node)) containers.push(node);
      node = node.parentNode;
    }
    // containers 天然是「内 → 外」顺序（从 el 往上收集）
    containers.forEach(function (c) {
      var cTop = c.getBoundingClientRect().top;
      var elTop = el.getBoundingClientRect().top;
      // 让 el 落在容器可视区顶部约 30% 处
      var delta = (elTop - cTop) - c.clientHeight * 0.3;
      if (Math.abs(delta) > 1) {
        c.scrollTop += delta;
      }
    });
  }

  function scrollToTarget(target, anchor) {
    var margin = (global.$docsify && global.$docsify.topMargin) || 0;
    var tries = 0;

    var getEl = function () {
      if (target && DOC.contains(target)) return target;
      if (anchor) return DOC.getElementById(anchor);
      return DOC.querySelector('.markdown-section mark.sp-page-mark');
    };

    var run = function () {
      var el = getEl();
      if (!el) return;

      // 1. 展开折叠的 <details> 祖先（兜底，applyPageHighlight 已做过一次）
      expandDetailsAncestors(el);

      // 2. 滚动内部滚动容器，让目标在其可视区内
      scrollInnerContainers(el);

      // 3. 滚动 window（含 topMargin 校正，抵消表格 ResizeObserver 布局漂移）
      var top = Math.max(0, el.getBoundingClientRect().top + (global.pageYOffset || 0) - margin - 8);
      // scrollTo(options) 里的 behavior 需要 Safari 15.4+，低版本退回两参数写法
      if (supportsScrollOptions) {
        global.scrollTo({ top: top, behavior: tries === 0 ? 'smooth' : 'auto' });
      } else {
        global.scrollTo(0, top);
      }

      if (++tries < 4) setTimeout(run, 180);
    };
    run();
  }

  /* ---------------- 最近搜索 ---------------- */
  function readRecent() {
    try {
      var arr = JSON.parse(global.localStorage.getItem(state.opts.recentKey) || '[]');
      return Array.isArray(arr) ? arr.slice(0, 5) : [];
    } catch (e) {
      return [];
    }
  }

  function saveRecent(q) {
    q = q.trim();
    if (!q) return;
    try {
      var arr = readRecent().filter(function (t) { return t !== q; });
      arr.unshift(q);
      global.localStorage.setItem(state.opts.recentKey, JSON.stringify(arr.slice(0, 5)));
    } catch (e) { /* 隐私模式下忽略 */ }
  }

  /* ---------------- 开关 ---------------- */
  function open(preset) {
    buildOverlay();
    if (!ui.overlay.hasAttribute('hidden')) return;

    ui.lastFocus = DOC.activeElement;
    ui.overlay.removeAttribute('hidden');
    pushHistory();
    DOC.body.classList.add('sp-lock');

    scrollLock(true);

    if (preset) {
      ui.input.value = preset;
      ui.clearBtn.hidden = false;
    }

    // preventScroll：iOS 键盘弹出时不要把页面顶走（不支持的浏览器会自动忽略）
    try {
      ui.input.focus({ preventScroll: true });
    } catch (e) {
      ui.input.focus();
    }
    if (ui.input.select) {
      try { ui.input.select(); } catch (e) { /* 忽略 */ }
    }

    if (!ui.input.value) renderRecent();

    // 首次打开时只预载轻量 manifest，正文分片等真正搜索时再按需加载
    if (state.opts.preload && ui.indexState === 'idle') {
      loadManifest().then(function () {
        if (!ui.input.value) renderRecent();
      }).catch(function () { /* 首次搜索时再提示 */ });
    }
  }

  // 移动端把浮层压入一条历史记录：「返回」= 关闭搜索，而不是直接离开页面
  var historyPushed = false;

  function pushHistory() {
    if (historyPushed) return;
    if (!global.history || typeof global.history.pushState !== 'function') return;
    if (!isCoarsePointer()) return;         // 桌面保留浏览器原有后退行为
    try {
      global.history.pushState({ spSearch: 1 }, '');
      historyPushed = true;
    } catch (e) { /* file:// 等环境忽略 */ }
  }

  function isCoarsePointer() {
    var mq = global.matchMedia;
    if (!mq) return false;
    try {
      return mq('(pointer: coarse)').matches || mq('(hover: none)').matches;
    } catch (e) { return false; }
  }

  // back=true 时把挤进去的那条记录退掉，避免历史栈被搜索框污染
  var ignoreNextPop = false;

  function popHistory(back) {
    if (!historyPushed) return;
    historyPushed = false;
    if (!back) return;
    ignoreNextPop = true;
    global.setTimeout(function () { ignoreNextPop = false; }, 800);
    try { global.history.back(); } catch (e) { ignoreNextPop = false; }
  }

  // silent：由路由变化触发时跳过滚动还原，交给 docsify 决定落点
  // keepHistory：跳转到结果页时不回退历史（紧接的 hash 变更会生成新的条目）
  function close(silent, keepHistory) {
    if (!ui.overlay || ui.overlay.hasAttribute('hidden')) return;

    // 先收软键盘：iOS 上键盘不会因为父元素 hidden 而自动收起，
    // 会盖在还原后的页面上，看起来像「没关干净」
    try { if (ui.input) ui.input.blur(); } catch (e) { /* 忽略 */ }

    ui.overlay.setAttribute('hidden', '');
    DOC.body.classList.remove('sp-lock');
    scrollLock(false, silent);
    popHistory(!silent && !keepHistory);
    if (ui.lastFocus && ui.lastFocus.focus) {
      // 先还原滚动位置再回焦，避免焦点把页面二次滚走
      try { ui.lastFocus.focus({ preventScroll: true }); }
      catch (e) { try { ui.lastFocus.focus(); } catch (e2) { /* 忽略 */ } }
    }
  }

  var scrollY = 0;
  var scrollLocked = false;
  // 只锁 overflow，不再给 body 设 position: fixed。
  // iOS 上「body 固定 + 输入框聚焦」会让 Safari 在键盘弹出/收起时把页面顶飞，
  // 而且固定层里的 fixed 弹层在部分版本上不参与重绘，表现为整页「卡住」。
  function scrollLock(lock, skipRestore) {
    if (lock) {
      if (scrollLocked) return;
      scrollLocked = true;
      scrollY = global.pageYOffset || DOC.documentElement.scrollTop || 0;
      DOC.documentElement.classList.add('sp-lock');
      DOC.body.classList.add('sp-lock');
    } else {
      if (!scrollLocked) return;
      scrollLocked = false;
      DOC.documentElement.classList.remove('sp-lock');
      DOC.body.classList.remove('sp-lock');
      // 键盘弹出/收起会把页面滚走，关闭时还原打开前的位置；
      // 但如果是因为路由变了（后退、点锚点）而关闭，就不要抢滚动了
      if (skipRestore) return;
      var nowY = global.pageYOffset || 0;
      if (Math.abs(nowY - scrollY) > 1) {
        try { global.scrollTo(0, scrollY); } catch (e) { /* 忽略 */ }
      }
    }
  }

  /* ======================================================================
   * 入口按钮：封面页 + 侧边栏
   * ==================================================================== */
  function createCoverBox() {
    var cover = DOC.querySelector('.cover-main');
    if (!cover || cover.querySelector('.sp-cover')) return;

    var box = DOC.createElement('div');
    box.className = 'sp-cover';
    box.innerHTML =
      '<button type="button" class="sp-cover-btn" aria-label="全站搜索">' +
        ICON_SEARCH +
        '<span class="sp-cover-text">' + escapeHtml(state.opts.placeholder) + '</span>' +
        (state.opts.hotkey ? '<kbd class="sp-cover-kbd">Ctrl K</kbd>' : '') +
      '</button>';

    // 插到最后一个含链接的段落之前（即按钮组之前），找不到就追加
    var paragraphs = cover.querySelectorAll('p');
    var anchor = null;
    for (var i = paragraphs.length - 1; i >= 0; i--) {
      if (paragraphs[i].querySelector('a')) { anchor = paragraphs[i]; break; }
    }
    if (anchor) cover.insertBefore(box, anchor);
    else cover.appendChild(box);

    box.querySelector('.sp-cover-btn').addEventListener('click', function () { open(); });
  }

  function createSidebarTrigger() {
    if (!state.opts.sidebar) return;
    var sidebar = DOC.querySelector('.sidebar');
    if (!sidebar || sidebar.querySelector('.sp-sidebar')) return;

    var wrap = DOC.createElement('div');
    wrap.className = 'sp-sidebar';
    wrap.innerHTML =
      '<button type="button" class="sp-sidebar-btn" aria-label="全站搜索">' +
        ICON_SEARCH +
        '<span>搜索</span>' +
        (state.opts.hotkey ? '<kbd>Ctrl K</kbd>' : '') +
      '</button>';

    var name = sidebar.querySelector('.app-name');
    if (name && name.nextSibling) sidebar.insertBefore(wrap, name.nextSibling);
    else sidebar.insertBefore(wrap, sidebar.firstChild);

    wrap.querySelector('.sp-sidebar-btn').addEventListener('click', function () { open(); });
  }

  function mountEntryPoints() {
    if (state.opts.coverpage) createCoverBox();
    createSidebarTrigger();
  }

  /* ======================================================================
   * 全局快捷键
   * ==================================================================== */
  function bindHotkey() {
    if (!state.opts.hotkey) return;
    DOC.addEventListener('keydown', function (e) {
      var isK = e.key === 'k' || e.key === 'K';
      if (isK && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (ui.overlay && !ui.overlay.hasAttribute('hidden')) close();
        else open();
      }
      // "/" 快速聚焦（仅在非输入状态下）
      if (e.key === '/' && !e.metaKey && !e.ctrlKey) {
        var tag = (DOC.activeElement && DOC.activeElement.tagName) || '';
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !DOC.activeElement.isContentEditable) {
          e.preventDefault();
          open();
        }
      }
    });
  }

  // 省流量 / 弱网环境下不预加载索引
  function shouldPreload() {
    if (!state.opts.preload) return false;
    var conn = global.navigator && global.navigator.connection;
    if (conn && (conn.saveData || /(^|-)2g$/.test(conn.effectiveType || ''))) return false;
    return true;
  }

  /* ======================================================================
   * 插件注册
   * ==================================================================== */
  function plugin(hook, vm) {
    var cfg = (vm && vm.config && vm.config.searchPro) || (global.$docsify && global.$docsify.searchPro) || {};
    state.opts = Object.assign({}, DEFAULTS, cfg);

    hook.mounted(function () {
      buildOverlay();
      mountEntryPoints();
      bindHotkey();

      if (shouldPreload() && global.requestIdleCallback) {
        global.requestIdleCallback(function () {
          if (ui.indexState === 'idle' && !state.manifest) {
            loadManifest().catch(function () { /* 首次搜索时再提示 */ });
          }
        }, { timeout: 4000 });
      }
    });

    hook.doneEach(function () {
      // 封面页 / 侧边栏在路由切换后会重建，重新挂载入口
      mountEntryPoints();
      if (pendingNav) setTimeout(applyPageHighlight, 60);
    });
  }

  // 对外 API
  global.docsifySearchPro = {
    version: VERSION,
    plugin: plugin,
    open: open,
    close: close,
    search: function (q) {
      if (!state.ready) return null;
      return search(q);
    }
  };

  if (global.$docsify) {
    global.$docsify.plugins = (global.$docsify.plugins || []).concat(plugin);
  }
})(window);
