// tag-plugin-lite.js
(function() {
  var data = {};
  var isLoaded = false;

  var isLoading = false;
  var loadCallbacks = [];

  function loadIndex(callback) {
    if (isLoaded) {
      if (callback) callback();
      return;
    }
    if (callback) loadCallbacks.push(callback);
    if (isLoading) return;
    isLoading = true;

    function flush() {
      var cbs = loadCallbacks;
      loadCallbacks = [];
      cbs.forEach(function(cb) {
        try { cb(); } catch (e) { /* 忽略回调异常 */ }
      });
    }

    fetch('./tags.json')
      .then(function(res) {
        if (!res.ok) throw new Error('无法加载 tags.json');
        return res.json();
      })
      .then(function(json) {
        data = json;
        isLoaded = true;
        isLoading = false;
        flush();
      })
      .catch(function(err) {
        isLoading = false;
        console.error('[标签插件] 加载失败：', err);
        flush();
      });
  }

  // 文章排序复用共享模块（plugins/shared-utils.js，自然序目录 + order + date）
  var sortArticles = (window.docsifyShared && window.docsifyShared.sortArticles) ||
    function(articles) { return articles || []; };

  function slugify(text) {
    return text.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9\u4e00-\u9fa5-]/g, '');
  }

  function renderArticleList(articles, showTitle, titleText, listId) {
    if (!articles || articles.length === 0) {
      return '<p class="tag-plugin-empty">📭 没有相关文章</p>';
    }
    var sorted = sortArticles(articles);
    var prefix = window.location.href.split('#')[0];

    var html = '';
    if (showTitle && titleText) {
      html += '<h3 id="' + slugify(titleText) + '" class="tag-plugin-title">';
      html += '<i class="bi bi-tag-fill"></i>' + titleText;
      html += '</h3>';
    }

    html += '<ul class="tag-plugin-list"' + (listId ? ' id="' + listId + '"' : '') + '>';
    sorted.forEach(function(p) {
      var fm = p.frontmatter;
      var title = fm.title || p.link;
      var shortTitle = fm.shortTitle || '';
      var date = fm.date || '';
      var link = p.link === 'README' ? '' : p.link;
      var hasShort = !!shortTitle;
      html += '<li class="tag-plugin-item' + (hasShort ? ' has-short' : '') + '">';
      html += '<span class="tag-plugin-item-bullet">·</span>';
      html += '<span class="tag-plugin-item-title">';
      html += '<span class="tag-plugin-full-title"><a href="' + prefix + '#/' + link + '">' + title + '</a></span>';
      if (hasShort) {
        html += '<span class="tag-plugin-short-title"><a href="' + prefix + '#/' + link + '">' + shortTitle + '</a></span>';
      }
      html += '</span>';
      if (date) {
        html += '<span class="tag-plugin-item-date">' + date + '</span>';
      }
      html += '</li>';
    });
    html += '</ul>';
    return html;
  }

  function processTags(_match, tag) {
    var tagStr = tag.trim();
    var tagMap = data.tags || {};

    // 判断是否为 all 命令
    if (tagStr.startsWith('all')) {
      // 提取参数：去掉 "all" 前缀，剩余部分按逗号分割
      var rest = tagStr.substring(3).trim();
      var specified = rest
        ? rest.split(',').map(function(s) { return s.trim(); }).filter(Boolean)
        : [];

      // 获取所有标签名
      var allNames = Object.keys(tagMap);
      if (allNames.length === 0) {
        return '<p class="tag-plugin-empty">📭 当前没有任何标签</p>';
      }

      // 根据指定顺序和数量降序排列
      var ordered = [];

      if (specified.length > 0) {
        // 先按指定顺序添加存在的标签
        specified.forEach(function(name) {
          if (tagMap[name] && ordered.indexOf(name) === -1) {
            ordered.push(name);
          }
        });
        // 剩余标签按数量降序
        allNames
          .filter(function(name) { return ordered.indexOf(name) === -1; })
          .sort(function(a, b) { return tagMap[b].length - tagMap[a].length; })
          .forEach(function(name) { ordered.push(name); });
      } else {
        // 无指定顺序，直接按数量降序
        ordered = allNames.sort(function(a, b) {
          return tagMap[b].length - tagMap[a].length;
        });
      }

      // 生成导航
      var navHtml = '<div class="tag-nav">';
      ordered.forEach(function(t) {
        navHtml += '<span class="frontmatter-btn">' + '<a href="#/Others/tags?id=' + slugify(t) + '">' + t + '</a>' + '</span>';
      });
      navHtml += '</div>';

      // 生成每个标签的内容（带标题）
      var bodyHtml = '';
      ordered.forEach(function(t) {
        bodyHtml += renderArticleList(tagMap[t] || [], true, t);
      });
      return navHtml + bodyHtml;
    }

    // 指定标签：不显示标题，ul 添加 id
    return renderArticleList(tagMap[tagStr] || [], false, '', slugify(tagStr));
  }

  function processCategory(_match, cat) {
    var catName = cat.trim();
    var articles = (data.categories || {})[catName] || [];
    return renderArticleList(articles, false, '', slugify(catName));
  }

  function processContent(html) {
    html = html.replace(/<!--\s*docsify\/tags\s+(.*?)\s*-->/g, processTags);
    html = html.replace(/<!--\s*docsify\/category\s+(.*?)\s*-->/g, processCategory);
    return html;
  }

  // 兜底：处理渲染完成时 tags.json 尚未加载的情况
  function replacePlaceholdersInDOM() {
    if (!isLoaded) return;
    var contentEl = document.querySelector('.content');
    if (!contentEl) return;
    var html = contentEl.innerHTML;
    if (!html.includes('<!-- docsify/tags') && !html.includes('<!-- docsify/category')) {
      return;
    }
    var processedHtml = processContent(html);
    if (processedHtml !== html) {
      contentEl.innerHTML = processedHtml;
    }
  }

  window.$docsify = window.$docsify || {};
  if (!Array.isArray(window.$docsify.plugins)) window.$docsify.plugins = [];
  window.$docsify.plugins.push(function(hook) {
    // 懒加载：仅当当前页包含 tags/category 占位符时才加载 tags.json
    hook.beforeEach(function(content) {
      if (!isLoaded &&
          (content.indexOf('<!-- docsify/tags') !== -1 ||
           content.indexOf('<!-- docsify/category') !== -1)) {
        loadIndex(replacePlaceholdersInDOM);
      }
      return content;
    });

    hook.afterEach(function(html, next) {
      if (!isLoaded) {
        return next(html);
      }
      next(processContent(html));
    });

    hook.doneEach(function() {
      if (isLoaded) {
        setTimeout(replacePlaceholdersInDOM, 50);
      }
    });
  });
})();
