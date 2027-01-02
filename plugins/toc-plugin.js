// ============================================
// TOC 插件 - 为 docsify 添加 [TOC] 目录功能
// 版本: 1.3.0
//
// 用法（参数写在“链接地址”里，因为 docsify 会把 [TOC](...) 渲染成 <a>）：
//   [TOC]                     默认层级（CONFIG.minLevel ~ CONFIG.maxLevel，即 H2~H5）
//   [TOC](level="3")          只输出三级标题
//   [TOC](level="2-3")        输出二级 + 三级标题
//   [TOC](level="2,4")        输出二级 + 四级标题（可跳级）
//   [TOC](level=1-6)          引号、空格均可省略
//   [TOC](min=2&max=4)        min / max 写法，等价于 level="2-4"
//   [TOC](2-3)                裸层级写法
//
// 注意事项：
// 1. docsify 会把链接地址原样写进 href 属性，双引号会破坏属性解析
//    （[TOC](level="3") 会变成 <a href="#/level=" 3"">），因此插件在
//    beforeEach 阶段先把参数里的引号去掉，再交给 docsify 渲染。
// 2. 同一页面可以写多个 [TOC]，各自参数独立生效；参数缺省或无法识别时
//    回落到默认层级。
// ============================================

(function() {
  'use strict';

  // ===== 插件配置 =====
  var CONFIG = {
    minLevel: 2,              // 无参数时的最小显示层级（从 H2 开始，不显示 H1）
    maxLevel: 5,              // 无参数时的最大显示层级
    listClass: 'toc-list',
    itemClass: 'toc-item',
    containerClass: 'toc-container'
  };

  var HEADING_MIN = 1;        // 标题层级下限
  var HEADING_MAX = 6;        // 标题层级上限
  var TOC_TEXT = /^\[\s*toc\s*\]$/i;
  var PLACEHOLDER_RE = /\[TOC\]\(\s*([^)\r\n]*)\)/gi;   // [TOC](参数)

  // ===== 插件核心代码 =====
  function install(hook) {
    // 渲染前先把带引号的参数改写成纯数字写法，避免 docsify 写坏 href 属性
    hook.beforeEach(function(markdown) {
      return normalizeMarkdown(markdown);
    });

    hook.doneEach(function() {
      var content = document.querySelector('.markdown-section');
      if (!content) return;

      var markers = collectMarkers(content);
      if (!markers.length) return;

      var headingNodes = content.querySelectorAll('h1, h2, h3, h4, h5, h6');
      if (!headingNodes.length) return;

      var currentPath = getCurrentPath();
      var headings = assignIds(headingNodes);

      for (var i = 0; i < markers.length; i++) {
        var tocHTML = buildTOC(headings, currentPath, resolveLevels(markers[i].params));
        replaceMarker(markers[i].node, tocHTML);
      }
    });
  }

  // ---------- 1. 渲染前规范化占位符 ----------

  // 逐行处理，跳过围栏代码块与行内代码，避免改到示例文字
  function normalizeMarkdown(markdown) {
    if (typeof markdown !== 'string') return markdown;
    if (markdown.toLowerCase().indexOf('[toc](') === -1) return markdown;

    var lines = markdown.split('\n');
    var fenceChar = '';

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fence = /^\s{0,3}(```+|~~~+)/.exec(line);

      if (fence) {
        var char = fence[1].charAt(0);
        if (!fenceChar) {
          fenceChar = char;
        } else if (char === fenceChar) {
          fenceChar = '';
        }
        continue;
      }

      if (!fenceChar) lines[i] = normalizeLine(line);
    }

    return lines.join('\n');
  }

  function normalizeLine(line) {
    if (line.toLowerCase().indexOf('[toc](') === -1) return line;

    // 逐段跳过反引号包裹的行内代码
    var segments = line.split('`');
    for (var i = 0; i < segments.length; i++) {
      if (i % 2 === 0) {
        segments[i] = segments[i].replace(PLACEHOLDER_RE, normalizePlaceholder);
      }
    }
    return segments.join('`');
  }

  function normalizePlaceholder(match, inner) {
    var spec = normalizeSpec(inner);
    return spec === null ? match : '[TOC](' + spec + ')';
  }

  // 去掉引号与空白，返回可安全写入 href 的参数串；无法识别时返回 null
  function normalizeSpec(inner) {
    var text = String(inner).trim().replace(/^\?/, '');
    if (!text) return null;

    // 裸层级写法：[TOC](2-3)
    if (/^[\d\s,\-~.]+$/.test(text)) {
      var bare = text.replace(/\s+/g, '');
      return parseLevelSpec(bare) ? bare : null;
    }

    var pairs = text.split(/[&;]/);
    var result = [];
    var hasParam = false;

    for (var i = 0; i < pairs.length; i++) {
      var pair = pairs[i].trim();
      if (!pair) continue;

      var index = pair.indexOf('=');
      if (index === -1) return null;

      var key = pair.slice(0, index).trim().toLowerCase();
      if (key !== 'level' && key !== 'levels' && key !== 'min' && key !== 'max') return null;

      var value = pair.slice(index + 1)
        .trim()
        .replace(/\s+/g, '')
        .replace(/^['"]+|['"]+$/g, '');

      if (!/^\d[\d,\-~.]*$/.test(value)) return null;

      hasParam = true;
      result.push(key + '=' + value);
    }

    return hasParam ? result.join('&') : null;
  }

  // ---------- 2. 占位符识别 ----------

  function isTOCPlaceholderText(text) {
    return TOC_TEXT.test(String(text == null ? '' : text).trim());
  }

  // 收集所有 [TOC] 占位，返回 [{ node, params }]，params 为 null 表示未带参数
  function collectMarkers(content) {
    var markers = [];

    // 带参数写法：<a href="#/level=3">TOC</a>
    var anchors = content.getElementsByTagName('a');
    for (var i = 0; i < anchors.length; i++) {
      var anchor = anchors[i];
      if (anchor.textContent.trim().toUpperCase() !== 'TOC') continue;

      var params = parseHrefParams(anchor.getAttribute('href'));
      if (!params) continue;

      markers.push({ node: pickRemovableNode(anchor), params: params });
    }

    // <p>[TOC]</p>
    var paragraphs = content.querySelectorAll('p');
    for (var j = 0; j < paragraphs.length; j++) {
      if (isTOCPlaceholderText(paragraphs[j].textContent)) {
        markers.push({ node: paragraphs[j], params: null });
      }
    }

    // 直接位于容器下的纯文本节点
    var childNodes = content.childNodes;
    for (var k = 0; k < childNodes.length; k++) {
      if (childNodes[k].nodeType === 3 && isTOCPlaceholderText(childNodes[k].textContent)) {
        markers.push({ node: childNodes[k], params: null });
      }
    }

    // 其他只含 [TOC] 的元素（如 blockquote / 自定义容器内的占位）
    var allElements = content.querySelectorAll('*');
    for (var m = 0; m < allElements.length; m++) {
      var element = allElements[m];
      if (element.children.length === 0 && isTOCPlaceholderText(element.textContent)) {
        markers.push({ node: element, params: null });
      }
    }

    return dedupeMarkers(markers);
  }

  // 去掉被已收集节点包含的重复占位（如 <p>[TOC]</p> 与其中的文本节点）
  function dedupeMarkers(markers) {
    var result = [];
    for (var i = 0; i < markers.length; i++) {
      var duplicated = false;
      for (var j = 0; j < result.length; j++) {
        var kept = result[j].node;
        if (kept === markers[i].node || kept.contains(markers[i].node)) {
          duplicated = true;
          break;
        }
      }
      if (!duplicated) result.push(markers[i]);
    }
    return result;
  }

  // 占位链接外层 <p> 只包含这个链接时整体移除，避免留下空段落
  function pickRemovableNode(anchor) {
    var parent = anchor.parentNode;
    if (parent && parent.nodeName === 'P' &&
        parent.textContent.trim().toUpperCase() === 'TOC') {
      return parent;
    }
    return anchor;
  }

  // ---------- 3. 参数解析 ----------

  // 从占位链接的 href 解析参数；不是参数写法时返回 null
  // docsify 会把相对地址改写成 #/level=3、#/dir/page?level=3 等形式
  function parseHrefParams(href) {
    if (!href) return null;

    var raw = String(href).trim().replace(/^#\/?/, '');

    var queryIndex = raw.lastIndexOf('?');
    if (queryIndex !== -1) raw = raw.slice(queryIndex + 1);

    var slashIndex = raw.lastIndexOf('/');
    if (slashIndex !== -1) raw = raw.slice(slashIndex + 1);

    if (!raw) return null;

    // 裸层级写法：[TOC](2-3)
    if (/^\d[\d,\-~.]*$/.test(raw)) {
      return parseLevelSpec(raw) ? { level: raw } : null;
    }

    if (!/^(level|levels|min|max)\s*=/i.test(raw)) return null;

    try {
      raw = decodeURIComponent(raw);
    } catch (e) {
      // 解码失败时保留原始串继续尝试
    }

    return parseParams(raw);
  }

  function parseParams(raw) {
    var params = {};
    var pairs = String(raw).split(/[&;]/);

    for (var i = 0; i < pairs.length; i++) {
      var pair = pairs[i];
      var index = pair.indexOf('=');
      if (index === -1) continue;

      var key = pair.slice(0, index).trim().toLowerCase();
      var value = pair.slice(index + 1).trim().replace(/^['"]+|['"]+$/g, '');
      if (key) params[key] = value;
    }

    return params;
  }

  // 解析层级写法：'3' / '2-3' / '2..3' / '2~3' / '2,4' / '2-3,5'
  // 返回 { list: [2, 3], min: 2, max: 3 }，无法识别时返回 null
  function parseLevelSpec(spec) {
    if (spec == null) return null;

    var text = String(spec).trim().toLowerCase()
      .replace(/[～~]|\.\./g, '-')
      .replace(/[，、]/g, ',');

    if (!text) return null;

    var tokens = text.split(',');
    var list = [];

    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i].trim();
      if (!token) continue;

      var range = /^(\d+)\s*-\s*(\d+)$/.exec(token);
      if (range) {
        var from = parseInt(range[1], 10);
        var to = parseInt(range[2], 10);
        if (from > to) {
          var swap = from;
          from = to;
          to = swap;
        }
        for (var level = from; level <= to; level++) list.push(level);
        continue;
      }

      if (/^\d+$/.test(token)) {
        list.push(parseInt(token, 10));
        continue;
      }

      return null;  // 出现无法识别的片段，整体按默认层级处理
    }

    return normalizeLevels(list);
  }

  // 过滤 1-6 之外的层级，去重并升序
  function normalizeLevels(list) {
    var seen = {};
    var levels = [];

    for (var i = 0; i < list.length; i++) {
      var level = list[i];
      if (!level || level < HEADING_MIN || level > HEADING_MAX) continue;
      if (seen[level]) continue;
      seen[level] = true;
      levels.push(level);
    }

    if (!levels.length) return null;

    levels.sort(function(a, b) { return a - b; });

    return {
      list: levels,
      min: levels[0],
      max: levels[levels.length - 1]
    };
  }

  // 参数缺省或非法时回落到 CONFIG 默认层级
  function resolveLevels(params) {
    if (params) {
      var levelSpec = params.level != null && params.level !== '' ?
        params.level : params.levels;

      if (levelSpec != null && levelSpec !== '') {
        var parsed = parseLevelSpec(levelSpec);
        if (parsed) return parsed;
      }

      if (params.min != null || params.max != null) {
        var from = parseInt(params.min, 10);
        var to = parseInt(params.max, 10);
        if (isNaN(from)) from = HEADING_MIN;
        if (isNaN(to)) to = HEADING_MAX;

        var range = [];
        for (var level = Math.min(from, to); level <= Math.max(from, to); level++) {
          range.push(level);
        }

        var byRange = normalizeLevels(range);
        if (byRange) return byRange;
      }
    }

    var fallback = [];
    for (var i = CONFIG.minLevel; i <= CONFIG.maxLevel; i++) fallback.push(i);

    return normalizeLevels(fallback) || {
      list: [CONFIG.minLevel],
      min: CONFIG.minLevel,
      max: CONFIG.minLevel
    };
  }

  // ---------- 4. 目录构建 ----------

  function getCurrentPath() {
    var config = window.$docsify || {};
    var path;

    if (config.routerMode === 'history') {
      path = window.location.pathname || '/';
      var base = config.basePath ? String(config.basePath).replace(/\/$/, '') : '';
      if (base && path.indexOf(base) === 0) path = path.slice(base.length);
    } else {
      // 与 docsify 一致：从 location.href 截取，避免浏览器对 location.hash 解码不一致
      var href = window.location.href || '';
      var index = href.indexOf('#');
      path = index === -1 ? '' : href.slice(index + 1);
    }

    path = path.replace(/^\/?/, '').replace(/\/$/, '');
    if (!path) return '';

    // 地址栏里的中文路径通常是百分号编码的，解码后目录链接更易读
    try {
      path = decodeURI(path);
    } catch (e) {
      // 含非法转义时保留原样
    }

    var queryIndex = path.indexOf('?');
    if (queryIndex !== -1) {
      path = path.substring(0, queryIndex);
    }

    return path;
  }

  // docsify 已给标题生成 id，这里只做兜底
  function assignIds(headingNodes) {
    var headings = [];

    for (var i = 0; i < headingNodes.length; i++) {
      var node = headingNodes[i];
      var id = node.id || generateId(node.textContent);
      if (id && !node.id) node.id = id;

      headings.push({
        level: parseInt(node.tagName.substring(1), 10),
        text: node.textContent.trim(),
        id: id
      });
    }

    return headings;
  }

  function buildTOC(headings, currentPath, levels) {
    var allowed = {};
    for (var i = 0; i < levels.list.length; i++) {
      allowed[levels.list[i]] = true;
    }

    var toc = [];
    var stack = [{ level: levels.min - 1, children: toc }];

    for (var j = 0; j < headings.length; j++) {
      var heading = headings[j];

      // 只保留参数指定的层级
      if (!allowed[heading.level]) continue;

      var item = {
        level: heading.level,
        text: heading.text,
        id: heading.id,
        children: []
      };

      while (stack.length > 1 && stack[stack.length - 1].level >= heading.level) {
        stack.pop();
      }

      stack[stack.length - 1].children.push(item);
      stack.push(item);
    }

    return renderTOC(toc, currentPath);
  }

  function renderTOC(items, currentPath) {
    if (!items || !items.length) return '';

    var html = '<ul class="' + CONFIG.listClass + '">';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];

      html += '<li class="' + CONFIG.itemClass + ' level-' + item.level + '">';
      html += '<a href="' + buildHeadingLink(currentPath, item.id) + '">' + escapeHtml(item.text) + '</a>';
      if (item.children.length) {
        html += renderTOC(item.children, currentPath);
      }
      html += '</li>';
    }
    html += '</ul>';
    return html;
  }

  // 用 docsify 自己的锚点格式：hash 模式 #/路径?id=标题id，history 模式 /路径?id=标题id
  // 这样首页（路径为空）也不会被当成路由跳转
  function buildHeadingLink(currentPath, headingId) {
    var path = String(currentPath || '')
      .replace(/\.md$/, '')
      .replace(/\.html$/, '');

    var id = encodeURIComponent(headingId);

    if (window.$docsify && window.$docsify.routerMode === 'history') {
      return (path ? '/' + path : '/') + '?id=' + id;
    }

    return '#/' + path + '?id=' + id;
  }

  function replaceMarker(node, tocHTML) {
    var parent = node.parentNode;
    if (!parent) return;

    if (tocHTML) {
      var container = document.createElement('div');
      container.className = CONFIG.containerClass;
      container.innerHTML = tocHTML;
      parent.insertBefore(container, node);
    }

    parent.removeChild(node);
  }

  function generateId(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  function escapeHtml(text) {
    var div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  if (window.$docsify) {
    if (!window.$docsify.plugins) {
      window.$docsify.plugins = [];
    }
    window.$docsify.plugins.push(install);
  }

})();
