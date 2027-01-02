/*!
 * math-latex.js — docsify 的 LaTeX 公式插件（KaTeX 渲染）
 * 版本: 1.0.0
 *
 * ── 为什么不用现成的 docsify-katex / docsify-mathjax ──────────────────
 * 这类插件多数是在「渲染后的 HTML」上做 KaTeX auto-render。此时 marked 已经
 * 把 $a_1$ 里的 _ 解析成 <em>、把 * 解析成强调、把 \{ 当成转义，
 * 公式源码已经损坏；公式里出现两个以上下标时几乎必然出错。
 * 本项目还有 tabs 插件会在 beforeEach 里调用 vm.compiler.compile() 二次编译，
 * HTML 阶段的替换同样不可靠。
 *
 * 本插件改为在 beforeEach 阶段直接从 Markdown 源码里「摘出」公式，
 * 换成惰性占位元素（<span class="math-tex" data-tex="…">），等 DOM 落地后
 * 再交给 KaTeX 渲染。这样：
 *   1. 公式源码不经过 marked，_ ^ \ { } * 全部原样保留；
 *   2. 代码块 / 行内代码里的 $ 不会被误伤；
 *   3. 不依赖 docsify 内部 marked 的版本，docsify 4.x / 5.x 都能用；
 *   4. tabs、折叠块、引用块里写公式同样有效（占位符是纯 HTML，二次编译无损）。
 *
 * ── 用法 ─────────────────────────────────────────────────────────────
 * 1) 在 index.html 中引入本文件（放在 docsify 之后、需要公式的页面渲染之前）：
 *      <script src="plugins/math-latex.js"></script>
 * 2) 可选配置：
 *      window.$docsify.math = {
 *        singleDollar: true,          // 是否支持 $...$ 行内公式
 *        mhchem: true,                // 是否加载 mhchem（\ce{} 化学式）
 *        macros: { '\\RR': '\\mathbb{R}' },
 *        katex: 'https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.js',
 *        css:   'https://cdn.jsdelivr.net/npm/katex@0.19.1/dist/katex.min.css'
 *      };
 * 3) 写文章：$E=mc^2$、$$\int_a^b f(x)\,dx$$、\(...\)、\[...\] 均可，
 *    也支持直接写 \begin{align}…\end{align} 等环境（无需再加 $$）。
 */
(function () {
  'use strict';

  var KATEX_VERSION = '0.19.1';

  var DEFAULTS = {
    // 是否解析单美元 $...$（关掉后只认 $$...$$ / \(...\) / \[...\]，可避免金额误判）
    singleDollar: true,
    // 是否加载 mhchem 扩展（\ce{H2O}、\ce{SO4^2-}）
    mhchem: false,
    // 自定义宏：{ '\\RR': '\\mathbb{R}' }
    macros: {},
    // 资源地址；若页面已自行引入 KaTeX，把这两项设为 false 即可
    katex: 'https://cdn.jsdelivr.net/npm/katex@' + KATEX_VERSION + '/dist/katex.min.js',
    css: 'https://cdn.jsdelivr.net/npm/katex@' + KATEX_VERSION + '/dist/katex.min.css',
    mhchemUrl: 'https://cdn.jsdelivr.net/npm/katex@' + KATEX_VERSION + '/dist/contrib/mhchem.min.js',
    // KaTeX 选项
    throwOnError: false,           // 出错时红字显示源码，不打断整页渲染
    errorColor: '#cc0000',
    strict: false,
    trust: false,
    // 这些环境即使不写 $$ 也按独立公式渲染
    displayEnvs: [
      'equation', 'equation*', 'align', 'align*', 'alignat', 'alignat*',
      'gather', 'gather*', 'multline', 'multline*', 'flalign', 'flalign*',
      'split', 'aligned', 'alignedat', 'gathered', 'cases', 'dcases',
      'array', 'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix'
    ]
  };

  var CFG = (function () {
    var user = (window.$docsify && window.$docsify.math) || {};
    var cfg = {};
    Object.keys(DEFAULTS).forEach(function (key) { cfg[key] = DEFAULTS[key]; });
    Object.keys(user).forEach(function (key) { cfg[key] = user[key]; });
    // displayEnvs 支持增补
    if (Array.isArray(user.displayEnvs)) cfg.displayEnvs = user.displayEnvs;
    return cfg;
  })();

  var ENV_SET = Object.create(null);
  (CFG.displayEnvs || []).forEach(function (name) { ENV_SET[name] = true; });

  /* ==================================================================
   * 基础工具
   * ================================================================ */

  // UTF-8 安全的 base64（公式源码里常有中文 \text{…}）
  function encodeTex(text) {
    try {
      return btoa(unescape(encodeURIComponent(text)));
    } catch (e) {
      return '';
    }
  }

  function decodeTex(text) {
    try {
      return decodeURIComponent(escape(atob(text)));
    } catch (e) {
      return '';
    }
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // 公式源码 -> 可读纯文本。
  // 用途：① 渲染前的降级显示（KaTeX 加载失败/未启用 JS 时）② 让标题里的公式还能生成锚点
  function texFallback(tex) {
    return String(tex)
      .replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, ' ')
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
      .replace(/\\text\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\mathrm\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:times|cdot)\b/g, '×')
      .replace(/\\div\b/g, '÷')
      .replace(/\\leq?\b/g, '≤')
      .replace(/\\geq?\b/g, '≥')
      .replace(/\\neq\b/g, '≠')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\pm\b/g, '±')
      .replace(/\\infty\b/g, '∞')
      .replace(/\\sum\b/g, '∑')
      .replace(/\\int\b/g, '∫')
      .replace(/\\[a-zA-Z]+\*?/g, ' ')
      .replace(/[{}$]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSpace(ch) {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
  }

  // 从 from 开始找 delim，跳过 TeX 转义序列（\$、\\、\} 等不被当作结束符）
  function findDelim(text, from, delim) {
    var i = from;
    var n = text.length;
    while (i < n) {
      if (text.charAt(i) === '\\') { i += 2; continue; }
      if (text.substr(i, delim.length) === delim) return i;
      i++;
    }
    return -1;
  }

  function repeat(str, count) {
    var out = '';
    for (var i = 0; i < count; i++) out += str;
    return out;
  }

  /* ==================================================================
   * 占位符
   * ================================================================ */

  function makePlaceholder(tex, display) {
    var cls = 'math-tex ' + (display ? 'math-tex--display' : 'math-tex--inline');
    return '<span class="' + cls + '" data-tex="' + encodeTex(tex) + '">' +
      escapeHtml(texFallback(tex)) + '</span>';
  }

  /* ==================================================================
   * Markdown 源码扫描：摘出公式，跳过代码
   * ================================================================ */

  function protectText(text) {
    var out = '';
    var i = 0;
    var n = text.length;

    while (i < n) {
      var ch = text.charAt(i);

      // ---- 行内代码：原样保留，$ 不解析 ----
      if (ch === '`') {
        var run = 1;
        while (text.charAt(i + run) === '`') run++;
        var fence = repeat('`', run);
        var close = text.indexOf(fence, i + run);
        if (close !== -1) {
          out += text.slice(i, close + run);
          i = close + run;
          continue;
        }
        out += fence;
        i += run;
        continue;
      }

      // ---- 反斜杠：\$ 转义、\( \[ 定界符、\begin{…} 环境 ----
      if (ch === '\\') {
        var next = text.charAt(i + 1);

        if (next === '$') {          // 转义美元，留给 marked 输出字面 $
          out += '\\$';
          i += 2;
          continue;
        }

        if (next === '(') {
          var inlineEnd = findDelim(text, i + 2, '\\)');
          if (inlineEnd !== -1) {
            out += makePlaceholder(text.slice(i + 2, inlineEnd), false);
            i = inlineEnd + 2;
            continue;
          }
        }

        if (next === '[') {
          var blockEnd = findDelim(text, i + 2, '\\]');
          if (blockEnd !== -1) {
            out += makePlaceholder(text.slice(i + 2, blockEnd), true);
            i = blockEnd + 2;
            continue;
          }
        }

        if (text.substr(i, 7) === '\\begin{') {
          var envMatch = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(text.slice(i));
          if (envMatch && ENV_SET[envMatch[1]]) {
            var endTag = '\\end{' + envMatch[1] + '}';
            var envEnd = text.indexOf(endTag, i + envMatch[0].length);
            if (envEnd !== -1) {
              out += makePlaceholder(text.slice(i, envEnd + endTag.length), true);
              i = envEnd + endTag.length;
              continue;
            }
          }
        }

        out += ch;
        i++;
        continue;
      }

      // ---- 美元定界符 ----
      if (ch === '$') {
        if (text.charAt(i + 1) === '$') {
          var displayEnd = findDelim(text, i + 2, '$$');
          if (displayEnd !== -1) {
            out += makePlaceholder(text.slice(i + 2, displayEnd), true);
            i = displayEnd + 2;
            continue;
          }
          out += '$$';
          i += 2;
          continue;
        }

        if (CFG.singleDollar && !isSpace(text.charAt(i + 1))) {
          var closeDollar = findInlineEnd(text, i + 1);
          if (closeDollar !== -1) {
            out += makePlaceholder(text.slice(i + 1, closeDollar), false);
            i = closeDollar + 1;
            continue;
          }
        }

        out += '$';
        i++;
        continue;
      }

      out += ch;
      i++;
    }

    return out;
  }

  // 行内公式结束符：不跨行、前面不能是空白（避免把「价格 $5 与 $10」当公式）
  function findInlineEnd(text, from) {
    var i = from;
    while (i < text.length) {
      var ch = text.charAt(i);
      if (ch === '\n') return -1;
      if (ch === '\\') { i += 2; continue; }
      if (ch === '$') {
        if (i === from) return -1;                 // 空公式
        if (isSpace(text.charAt(i - 1))) return -1;
        return i;
      }
      i++;
    }
    return -1;
  }

  // 保护 ``` / ~~~ 围栏代码块，其余区域交给 protectText。
  // 注意不能逐行处理：$$ … $$ 与 \begin{align} … \end{align} 都可能跨行。
  function protectMarkdown(markdown) {
    var md = String(markdown);

    // frontmatter 不参与公式解析（标题等字段里的 $ 不应被替换成占位符）
    var head = '';
    var fmMatch = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(md);
    if (fmMatch) {
      head = fmMatch[0];
      md = md.slice(head.length);
    }

    var out = '';
    var pos = 0;
    var openRe = /^ {0,3}(`{3,}|~{3,})[^\n]*/gm;
    var match;

    while ((match = openRe.exec(md)) !== null) {
      var fence = match[1];
      var fenceStart = match.index;
      var bodyStart = match.index + match[0].length;
      if (md.charAt(bodyStart) === '\n') bodyStart++;

      // 找同字符、不短于开启标记、后面只有空白的结束行
      var closeRe = new RegExp('^ {0,3}' + fence.charAt(0) + '{' + fence.length + ',}[ \\t]*$', 'gm');
      closeRe.lastIndex = bodyStart;
      var close = closeRe.exec(md);
      var blockEnd = close ? close.index + close[0].length : md.length;

      out += protectText(md.slice(pos, fenceStart));
      out += md.slice(fenceStart, blockEnd);   // 代码块原样保留
      pos = blockEnd;

      if (!close) break;
      openRe.lastIndex = blockEnd;
    }

    out += protectText(md.slice(pos));
    return head + out;
  }

  /* ==================================================================
   * KaTeX 资源加载
   * ================================================================ */

  var katexState = 'idle';   // idle | loading | ready | failed
  var pendingCallbacks = [];

  function injectCss(href) {
    if (!href || !document.head) return;
    if (document.querySelector('link[data-math-latex-css]')) return;
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-math-latex-css', '1');
    document.head.appendChild(link);
  }

  function loadScript(src, onload, onerror) {
    var script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = onload;
    script.onerror = onerror;
    document.head.appendChild(script);
  }

  function whenKatexReady(callback) {
    if (window.katex) {
      katexState = 'ready';
      callback();
      return;
    }
    if (katexState === 'failed') return;
    pendingCallbacks.push(callback);
    if (katexState === 'loading') return;

    katexState = 'loading';
    injectCss(CFG.css);
    loadScript(CFG.katex, function () {
      if (!window.katex) {
        katexState = 'failed';
        console.error('[math-latex] KaTeX 已加载但 window.katex 不存在，请检查 katex 地址：' + CFG.katex);
        return;
      }
      if (CFG.mhchem && CFG.mhchemUrl) {
        loadScript(CFG.mhchemUrl, flush, flush);
      } else {
        flush();
      }
    }, function () {
      katexState = 'failed';
      console.error('[math-latex] KaTeX 加载失败：' + CFG.katex + '（离线部署请把 katex 下载到本地并修改 $docsify.math）');
    });
  }

  function flush() {
    katexState = 'ready';
    var callbacks = pendingCallbacks;
    pendingCallbacks = [];
    callbacks.forEach(function (fn) {
      try { fn(); } catch (e) { console.error('[math-latex]', e); }
    });
  }

  /* ==================================================================
   * 渲染
   * ================================================================ */

  function renderAll() {
    var root = document.querySelector('.markdown-section');
    if (!root || !window.katex) return;

    var nodes = root.querySelectorAll('.math-tex[data-tex]');
    for (var i = 0; i < nodes.length; i++) {
      renderOne(nodes[i]);
    }
    fixOverflow(root);
  }

  // KaTeX 的自动编号（equation/align 生成的 .eqn-num）会带来约 2px 的
  // 虚假横向溢出，触发 overflow-x:auto 的无意义滚动条。这里把这种
  // 微小溢出恢复为 visible，真正的长公式（溢出超过阈值）仍保留横向滚动。
  // 注意：overflow-x 与 overflow-y 需同时设置——CSS 规定当二者一个为
  // visible、另一个为 hidden/auto 时，visible 会被强制计算为 auto。
  function fixOverflow(root) {
    var nodes = root.querySelectorAll('.math-tex--display');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var delta = el.scrollWidth - el.clientWidth;
      if (delta > 0 && delta <= 8) {
        el.style.overflowX = 'visible';
        el.style.overflowY = 'visible';
      } else {
        el.style.overflowX = '';   // 回落到 extra.css 里的 overflow-x:auto
        el.style.overflowY = '';
      }
    }
  }

  function renderOne(el) {
    if (el.getAttribute('data-math-rendered') === '1') return;

    var tex = decodeTex(el.getAttribute('data-tex'));
    if (!tex) return;

    var display = el.className.indexOf('math-tex--display') !== -1;
    try {
      window.katex.render(tex, el, {
        displayMode: display,
        throwOnError: CFG.throwOnError,
        errorColor: CFG.errorColor,
        strict: CFG.strict,
        trust: CFG.trust,
        macros: CFG.macros || {},
        output: 'htmlAndMathml'
      });
      el.setAttribute('data-math-rendered', '1');
    } catch (err) {
      // throwOnError=false 时 KaTeX 自己会输出红字；走到这里通常是配置/资源问题
      el.setAttribute('data-math-error', '1');
      el.textContent = tex;
      console.error('[math-latex] 公式渲染失败：', tex, err);
    }
  }

  /* ==================================================================
   * 注册插件
   * ================================================================ */

  function plugin(hook) {
    hook.beforeEach(function (markdown) {
      try {
        return protectMarkdown(markdown);
      } catch (e) {
        console.error('[math-latex] 公式预处理失败，已跳过本次转换', e);
        return markdown;
      }
    });

    hook.doneEach(function () {
      if (katexState === 'ready') {
        renderAll();
      } else {
        whenKatexReady(renderAll);
        // KaTeX 未就绪时先重跑一次：把已渲染过的占位符补齐
        renderAll();
      }
    });
  }

  function register() {
    if (!window.$docsify) {
      console.warn('[math-latex] 未找到 window.$docsify，插件未注册');
      return;
    }
    window.$docsify.plugins = (window.$docsify.plugins || []).concat(plugin);

    // 首屏渲染前就把 KaTeX 拉起来，减少公式「先显示源码再变公式」的闪烁
    injectCss(CFG.css);
    whenKatexReady(function () { /* 预热 */ });
  }

  if (window.$docsify) {
    register();
  } else {
    document.addEventListener('DOMContentLoaded', register);
  }

  // 便于调试
  window.docsifyMathLatex = {
    version: '1.0.0',
    render: renderAll,
    config: CFG
  };
})();
