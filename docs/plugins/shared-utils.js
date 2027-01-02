/*!
 * shared-utils.js
 * 构建期（Node）与运行期（浏览器）共用的工具：
 *   - frontmatter 解析（单一实现，消除 build.js / frontmatter-render.js 两套解析器差异）
 *   - 文章排序（自然序目录 + order + date，消除字典序 / 自然序分歧）
 *
 * UMD：Node 环境通过 module.exports 导出，浏览器挂到 window.docsifyShared。
 * 浏览器使用前需在 index.html 中先于其余插件引入本文件。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.docsifyShared = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function escapeRegExp(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // frontmatter 字段统一转为数组（支持 "a, b" 字符串与 YAML 数组）
  function toList(value) {
    if (Array.isArray(value)) return value;
    if (typeof value === 'string') return value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return [];
  }

  // 解析 frontmatter（兼容 CRLF / 数组 / 行内数组）。
  // 值统一保留为字符串，不做数字/布尔自动转换，保证构建期与运行期行为一致。
  function parseFrontMatter(content) {
    if (typeof content !== 'string') return {};
    var match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
    if (!match) return {};

    var obj = {};
    var currentKey = null;
    var currentArray = [];
    var isArray = false;

    match[1].split(/\r?\n/).forEach(function (rawLine) {
      var line = rawLine.trim();
      if (line === '') return;

      if (currentKey && line.indexOf('- ') === 0) {
        isArray = true;
        currentArray.push(line.substring(2).trim().replace(/^['"]|['"]$/g, ''));
        return;
      }

      if (isArray) {
        if (currentArray.length > 0) obj[currentKey] = currentArray;
        currentArray = [];
        isArray = false;
      }

      var sep = line.indexOf(':');
      if (sep === -1) return;

      var key = line.slice(0, sep).trim();
      var val = line.slice(sep + 1).trim();
      if (val.indexOf('[') === 0 && val.lastIndexOf(']') === val.length - 1) {
        obj[key] = val.slice(1, -1).split(',').map(function (s) {
          return s.trim().replace(/^['"]|['"]$/g, '');
        }).filter(Boolean);
      } else if (val === '') {
        currentKey = key;
        currentArray = [];
      } else {
        obj[key] = val;
      }
    });
    if (isArray && currentArray.length > 0) obj[currentKey] = currentArray;

    return obj;
  }

  // 自然序比较（zh-CN，数字自然序：P2 < P10 而非字典序的 P10 < P2）
  var collator = (function () {
    try {
      return new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
    } catch (e) {
      return null;
    }
  })();

  function naturalCompare(a, b) {
    a = String(a == null ? '' : a);
    b = String(b == null ? '' : b);
    if (a === b) return 0;
    if (collator) return collator.compare(a, b);
    return a < b ? -1 : 1;
  }

  function dirOf(p) {
    var s = String(p || '');
    var i = s.lastIndexOf('/');
    return i === -1 ? '' : s.slice(0, i);
  }

  // order 归一化为数字，非法值返回 null
  function toOrder(v) {
    if (v == null || v === '') return null;
    var n = parseInt(v, 10);
    return isNaN(n) ? null : n;
  }

  // ---------- 基于 frontmatter 包装的文章排序（build.js / tag-plugin-lite.js） ----------
  function compareArticles(a, b) {
    var fa = a.frontmatter;
    var fb = b.frontmatter;
    var orderA = toOrder(fa.order);
    var orderB = toOrder(fb.order);
    var hasOrderA = orderA !== null;
    var hasOrderB = orderB !== null;
    var dateA = fa.date || '';
    var dateB = fb.date || '';

    if (hasOrderA && !hasOrderB) return -1;
    if (!hasOrderA && hasOrderB) return 1;
    if (hasOrderA && hasOrderB) {
      if (orderA !== orderB) return orderA - orderB;
      if (dateA && dateB && dateA !== dateB) return dateA > dateB ? -1 : 1;
      return 0;
    }
    if (!dateA && !dateB) return 0;
    if (!dateA) return 1;
    if (!dateB) return -1;
    return dateA > dateB ? -1 : 1;
  }

  function sortArticles(articles) {
    var groups = {};
    (articles || []).forEach(function (a) {
      var dir = dirOf(a.link);
      if (!groups[dir]) groups[dir] = [];
      groups[dir].push(a);
    });
    // 目录按自然序排序（与 search-pro 对齐，修复 P2/P10 字典序错位）
    return Object.keys(groups).sort(naturalCompare).reduce(function (result, dir) {
      return result.concat(groups[dir].sort(compareArticles));
    }, []);
  }

  // ---------- 基于扁平字段的结果排序（search-pro.js） ----------
  function compareGroups(a, b) {
    var byDir = naturalCompare(dirOf(a.path), dirOf(b.path));
    if (byDir !== 0) return byDir;

    var orderA = toOrder(a.order);
    var orderB = toOrder(b.order);
    var hasA = orderA !== null;
    var hasB = orderB !== null;
    if (hasA && !hasB) return -1;
    if (!hasA && hasB) return 1;
    if (hasA && hasB && orderA !== orderB) return orderA - orderB;

    var da = a.date || '';
    var db = b.date || '';
    if (da !== db) {
      if (!da) return 1;
      if (!db) return -1;
      return naturalCompare(db, da);   // 降序：新的在前
    }

    return naturalCompare(a.path || '', b.path || '');
  }

  return {
    escapeRegExp: escapeRegExp,
    toList: toList,
    parseFrontMatter: parseFrontMatter,
    naturalCompare: naturalCompare,
    dirOf: dirOf,
    toOrder: toOrder,
    compareArticles: compareArticles,
    sortArticles: sortArticles,
    compareGroups: compareGroups
  };
});
