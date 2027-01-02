// build.js
const fs = require('fs');
const path = require('path');

const TAGS_JSON = './tags.json';
const TARGET_DIRS = ['Laws', 'Standards'];
const START_MARKER = '<!-- sidebar/category-content-start -->';
const END_MARKER = '<!-- sidebar/category-content-end -->';

// ==================== 通用工具（来自 plugins/shared-utils.js，与运行期插件共用） ====================
const {
  escapeRegExp,
  toList,
  parseFrontMatter,
  sortArticles
} = require('./plugins/shared-utils.js');

// ==================== 1. 生成 tags.json ====================
function buildTagsJson() {
  const DOCS_DIR = '.';
  const OUTPUT_FILE = './tags.json';

  function getAllMdFiles(dir, fileList = []) {
    fs.readdirSync(dir).forEach((file) => {
      const fullPath = path.join(dir, file);
      if (fs.statSync(fullPath).isDirectory()) {
        if (file === 'node_modules' || file === '.git') return;
        getAllMdFiles(fullPath, fileList);
      } else if (file.endsWith('.md')) {
        fileList.push(fullPath);
      }
    });
    return fileList;
  }

  function extractTitleFromBody(content) {
    const match = content.match(/^#\s+(.*)/m);
    return match ? match[1].trim() : '';
  }

  const mdFiles = getAllMdFiles(DOCS_DIR);
  console.log(`📚 找到 ${mdFiles.length} 个 .md 文件`);

  const tagMap = {};
  const categoryMap = {};

  mdFiles.forEach((filePath) => {
    const content = fs.readFileSync(filePath, 'utf8');
    const fm = parseFrontMatter(content);
    const tags = toList(fm.tags);
    const categories = toList(fm.category);

    // 确保 title 字段存在（若 frontmatter 无 title，则从正文提取）
    if (!fm.title) {
      fm.title = extractTitleFromBody(content) || path.basename(filePath, '.md');
    }
    if (!fm.date) fm.date = '';

    const link = path.relative(DOCS_DIR, filePath).replace(/\\/g, '/').replace(/\.md$/i, '');

    // ★ 保留完整的 frontmatter 对象，不做任何裁剪
    const article = {
      link: link,
      frontmatter: fm   // 全量保留
    };

    tags.forEach((tag) => {
      if (!tagMap[tag]) tagMap[tag] = [];
      tagMap[tag].push(article);
    });

    categories.forEach((cat) => {
      if (!categoryMap[cat]) categoryMap[cat] = [];
      categoryMap[cat].push(article);
    });
  });

  const output = { tags: tagMap, categories: categoryMap };
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`✅ 生成 ${OUTPUT_FILE}，tags: ${Object.keys(tagMap).length} 个，categories: ${Object.keys(categoryMap).length} 个`);
}

// ==================== 2. 更新侧边栏 ====================
function updateSidebars() {
  if (!fs.existsSync(TAGS_JSON)) {
    console.error('❌ tags.json 不存在，请先运行生成步骤');
    process.exit(1);
  }
  const tagData = JSON.parse(fs.readFileSync(TAGS_JSON, 'utf8'));

  function getAllSidebarFiles(baseDir) {
    const files = [];
    TARGET_DIRS.forEach(dir => {
      const fullDir = path.join(baseDir, dir);
      if (fs.existsSync(fullDir)) walkDir(fullDir, files);
    });
    return files;
  }

  function walkDir(dir, fileList) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walkDir(fullPath, fileList);
      } else if (entry.isFile() && entry.name === '_sidebar.md') {
        fileList.push(fullPath);
      }
    });
    return fileList;
  }

  function generateSidebarHTML(articles, field) {
    if (!articles || articles.length === 0) return '';
    let html = '<ul>';
    sortArticles(articles).forEach(p => {
      const fm = p.frontmatter;
      const displayText = fm[field] || fm.title || p.link;
      const titleAttr = fm.title || p.link;
      const link = p.link === 'README' ? '' : p.link;
      html += `<li><a href="#/${link}" title="${titleAttr}">${displayText}</a></li>`;
    });
    html += '</ul>';
    return html;
  }

  function processSidebarFile(filePath) {
    const content = fs.readFileSync(filePath, 'utf8');
    const placeholderRe = /<!--\s*sidebar\/category(?:\.(\w+))?\s+([\w\u4e00-\u9fa5]+)\s*-->/g;
    let newContent = content;

    // 先整体收集占位符，再逐个替换（替换会改变字符串长度，不影响收集结果）
    const placeholders = [];
    let match;
    while ((match = placeholderRe.exec(content)) !== null) {
      placeholders.push({ fullMatch: match[0], field: match[1] || 'title', catName: match[2] });
    }

    placeholders.forEach(({ fullMatch, field, catName }) => {
      const html = generateSidebarHTML(tagData.categories[catName] || [], field);
      const replacement = `${fullMatch}\n${START_MARKER}\n${html ? html + '\n' : ''}${END_MARKER}`;

      // 连同上一次生成的块一起替换，保证重复执行结果一致（不清除占位符后续内容）
      const blockRe = new RegExp(
        escapeRegExp(fullMatch) +
        `(?:\\n*${escapeRegExp(START_MARKER)}[\\s\\S]*?${escapeRegExp(END_MARKER)})?`
      );
      newContent = newContent.replace(blockRe, () => replacement);
    });

    if (newContent !== content) {
      fs.writeFileSync(filePath, newContent, 'utf8');
      console.log(`✅ 已更新侧边栏文件: ${filePath}`);
    } else {
      console.log(`⏭️ 无占位符，跳过: ${filePath}`);
    }
  }

  const sidebarFiles = getAllSidebarFiles(path.resolve('.'));
  console.log(`📚 找到 ${sidebarFiles.length} 个 _sidebar.md 文件`);
  sidebarFiles.forEach(processSidebarFile);
  console.log('🎉 侧边栏生成完成');
}

// ==================== 3. 生成全文搜索索引 ====================
// 设计取舍：
//   · 不建倒排表。实测 1896 段 / 5.7MB 正文，全量扫描最慢 1.3ms，
//     而倒排表要占 3.8MB（39%）—— 用 40% 体积换 1ms 不值得。
//   · 段级切分：H1~H4 + 超长段按句读二次切分，保证每段 ≤ MAX_CHUNK 字，
//     高亮片段与锚点跳转才精准。
function buildSearchIndex() {
  const OUT_DIR = './search';
  const MANIFEST = path.join(OUT_DIR, 'index.json');
  const SHARD_BYTES = 1024 * 1024;     // 每个分片的目标体积（按实际 JSON 字节数计）
  const MAX_CHUNK = 1200;              // 单段最大字符数
  const MIN_CHUNK = 18;                // 过短的段（如孤立序号）直接丢弃
  const SKIP_DIRS = new Set(['node_modules', '.git', '.trash', 'search', 'audit',
    'verify', 'orig', 'cmp', 'buildtest', 'buildtest2']);

  // docsify 的 slugify（逐字复刻 docsify@4.13.1 src/core/render/slugify.js）
  const SLUG_RE = /[\u2000-\u206F\u2E00-\u2E7F\\'!"#$%&()*+,./:;<=>?@[\]^`{|}~]/g;
  function createSlugger() {
    const cache = Object.create(null);
    return function slugify(str) {
      if (typeof str !== 'string') return '';
      let slug = str
        .trim()
        .replace(/[A-Z]+/g, (s) => s.toLowerCase())
        .replace(/<[^>]+>/g, '')
        .replace(SLUG_RE, '')
        .replace(/\s/g, '-')
        .replace(/-+/g, '-')
        .replace(/^(\d)/, '_$1');
      const count = Object.prototype.hasOwnProperty.call(cache, slug) ? cache[slug] + 1 : 0;
      cache[slug] = count;
      if (count) slug = slug + '-' + count;
      return slug;
    };
  }

  // ---------- frontmatter 模板占位符（与 plugins/frontmatter-render.js 语义对齐） ----------
  function formatDate(v) {
    if (!v) return '';
    const d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    return d.getFullYear() + '年' +
      String(d.getMonth() + 1).padStart(2, '0') + '月' +
      String(d.getDate()).padStart(2, '0') + '日';
  }

  function listJoin(v) {
    if (v == null) return '';
    return Array.isArray(v) ? v.join(' ') : String(v);
  }

  // 把 {{ xxx }} 换成对应的纯文本值；无值的占位符直接删除
  function renderTemplate(text, fm) {
    // 块语法 {{#key}}...{{/key}}
    text = text.replace(/\{\{#(\w+)\}\}[\s\S]*?\{\{\/\1\}\}/g, (_, key) => listJoin(fm[key]));

    text = text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key) => {
      if (key === 'date') return formatDate(fm.date);
      // 条文号会产生大量数字噪音，且无检索价值
      if (key === 'rules') return '';
      if (key === 'category' || key.startsWith('category.')) return listJoin(fm.category);
      if (key === 'tags') return listJoin(fm.tags);
      if (key === 'title') return listJoin(fm.title);
      if (key === 'shortTitle') return listJoin(fm.shortTitle);
      return listJoin(fm[key]);
    });

    // 兜底：清掉未识别的占位符
    return text.replace(/\{\{[^}]*\}\}/g, '');
  }

  // ---------- Markdown -> 纯文本 ----------
  function stripMarkdown(md) {
    return md
      .replace(/^[ \t]*(```|~~~)[^\n]*$/gm, '')          // 代码围栏
      .replace(/<!--[\s\S]*?-->/g, ' ')                    // HTML 注释（docsify/tags、tabs 等）
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')     // script / style
      .replace(/\[![A-Z]+(?:[ \t|]+label:[^\]]*)?\]/gi, ' ')  // flexible-alerts 标记 [!NOTE] / [!WARNING label:x] / [!WARNING|x]
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' $1 ')         // 图片 -> alt
      .replace(/\[([^\]]*)\]\([^)]*\)/g, ' $1 ')          // 链接 -> 文本
      .replace(/\[([^\]]*)\]\[[^\]]*\]/g, ' $1 ')         // 引用式链接
      .replace(/<((?:https?|mailto):[^>]+)>/gi, ' ')      // 自动链接
      .replace(/^[ \t]*\|?[ \t:|-]+\|[ \t:|-]*$/gm, ' ')  // 表格分隔行
      .replace(/<\/?[a-zA-Z][^>]*>/g, ' ')                 // HTML 标签
      .replace(/&emsp;|&ensp;|&thinsp;/g, ' ')
      .replace(/[*_~`]{1,3}/g, '')                        // 强调 / 删除线 / 行内代码
      .replace(/^[ \t]*[>#]+[ \t]*/gm, ' ')               // 标题 / 引用
      .replace(/^[ \t]*[-*+][ \t]+/gm, ' ')                // 无序列表
      .replace(/^[ \t]*\d+[.)][ \t]+/gm, ' ')             // 有序列表
      .replace(/^[ \t]*([-*_])([ \t]*\1){2,}[ \t]*$/gm, ' ') // 水平线
      .replace(/\|/g, ' ')                                 // 表格竖线
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/[\t\u00a0\u3000]+/g, ' ')
      .replace(/ {2,}/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // ---------- 超长文本按句读切分 ----------
  const BREAKS = ['。', '；', '！', '？', ';', '!', '?', '\n'];

  function cutText(text, max) {
    const pieces = [];
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + max, text.length);
      if (end < text.length) {
        // 在 [start + max*0.55, end] 区间内找最后一个句读
        const floor = start + Math.floor(max * 0.55);
        let best = -1;
        for (const ch of BREAKS) {
          const idx = text.lastIndexOf(ch, end);
          if (idx > floor && idx > best) best = idx;
        }
        if (best > 0) end = best + 1;
      }
      const piece = text.slice(start, end).trim();
      if (piece) pieces.push(piece);
      start = end;
    }
    return pieces;
  }

  // ---------- 按标题切分 ----------
  function splitChunks(md, fallbackTitle, fm) {
    const slugify = createSlugger();
    const chunks = [];
    let heading = fallbackTitle || '';
    let anchor = '';
    let buffer = [];

    const flush = () => {
      if (!buffer.length) return;
      const text = renderTemplate(stripMarkdown(buffer.join('\n')), fm).replace(/\s+/g, ' ').trim();
      buffer = [];
      if (text.length < MIN_CHUNK) return;

      if (text.length <= MAX_CHUNK) {
        chunks.push({ heading, anchor, text });
      } else {
        cutText(text, MAX_CHUNK).forEach((piece) => {
          if (piece.length >= MIN_CHUNK) chunks.push({ heading, anchor, text: piece });
        });
      }
    };

    for (const line of md.split('\n')) {
      const m = /^(#{1,4})[ \t]+(.*?)[ \t]*#*[ \t]*$/.exec(line);
      if (m) {
        flush();
        heading = renderTemplate(stripMarkdown(m[2]), fm).trim();
        anchor = slugify(m[2]);
        continue;
      }
      buffer.push(line);
    }
    flush();

    return chunks;
  }

  // ---------- 收集文档 ----------
  function walk(dir, out) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name), out);
      } else if (entry.isFile() && entry.name.endsWith('.md') && !entry.name.startsWith('_')) {
        out.push(path.join(dir, entry.name));
      }
    }
    return out;
  }

  const started = Date.now();
  const files = walk('.', []).sort();
  console.log(`🔎 建立搜索索引：${files.length} 个 .md 文件`);

  const docs = [];
  const allChunks = [];

  files.forEach((filePath) => {
    const raw = fs.readFileSync(filePath, 'utf8');
    const fm = parseFrontMatter(raw);
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');

    const relPath = path.relative('.', filePath).replace(/\\/g, '/').replace(/\.md$/i, '');
    const heading = body.match(/^#{1,4}[ \t]+(.+)$/m);
    const title = fm.title || (heading ? heading[1] : path.basename(filePath, '.md'));

    const docIndex = docs.length;
    // order 用于结果排序（数字字符串转数字，非数字保留原值）
    var orderVal = fm.order;
    if (orderVal != null && orderVal !== '' && !isNaN(orderVal)) orderVal = Number(orderVal);

    docs.push({
      p: relPath,
      t: renderTemplate(stripMarkdown(String(title)), fm),
      s: fm.shortTitle || '',
      d: fm.date || '',
      o: orderVal == null || orderVal === '' ? null : orderVal,
      c: Array.isArray(fm.category) ? fm.category : (fm.category ? [fm.category] : []),
      g: Array.isArray(fm.tags) ? fm.tags : (fm.tags ? [fm.tags] : [])
    });

    splitChunks(body, title, fm).forEach((c) => {
      allChunks.push({ doc: docIndex, anchor: c.anchor, heading: c.heading, text: c.text });
    });
  });

  // ---------- 分片：按实际序列化字节数装箱 ----------
  const shards = [];
  let current = { chunks: [], bytes: 0 };
  allChunks.forEach((chunk) => {
    // 每段额外约 40 字节的 JSON 骨架（doc/anchor/heading/len 与符号）
    const size = Buffer.byteLength(JSON.stringify(
      [chunk.doc, chunk.anchor, chunk.heading, chunk.text, chunk.text.length]), 'utf8');
    if (current.bytes > 0 && current.bytes + size > SHARD_BYTES) {
      shards.push(current);
      current = { chunks: [], bytes: 0 };
    }
    current.chunks.push(chunk);
    current.bytes += size;
  });
  if (current.chunks.length) shards.push(current);

  // ---------- 写出 ----------
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const shardFiles = [];

  shards.forEach((shard, idx) => {
    const payload = {
      chunks: shard.chunks.map((c) => [c.doc, c.anchor, c.heading, c.text, c.text.length])
    };
    const file = `shard-${idx}.json`;
    const json = JSON.stringify(payload);
    fs.writeFileSync(path.join(OUT_DIR, file), json);
    shardFiles.push(`search/${file}`);
    console.log(`  · ${file}：${shard.chunks.length} 段，${(json.length / 1024).toFixed(0)} KB`);
  });

  const totalChars = allChunks.reduce((n, c) => n + c.text.length, 0);
  fs.writeFileSync(MANIFEST, JSON.stringify({
    v: 3,
    generated: new Date().toISOString(),
    avgLen: allChunks.length ? +(totalChars / allChunks.length).toFixed(1) : 1,
    docs,
    shards: shardFiles
  }));

  const totalBytes = shardFiles.reduce(
    (n, f) => n + fs.statSync(path.join('.', f)).size, 0) + fs.statSync(MANIFEST).size;

  console.log(
    `✅ 搜索索引完成：${docs.length} 篇 / ${allChunks.length} 段 / ` +
    `${(totalBytes / 1024 / 1024).toFixed(2)} MB，耗时 ${Date.now() - started} ms`
  );
}

// ==================== 主流程 ====================
console.log('🚀 开始构建...\n');
buildTagsJson();
console.log('\n' + '='.repeat(50) + '\n');
updateSidebars();
console.log('\n' + '='.repeat(50) + '\n');
buildSearchIndex();
console.log('\n✨ 全部完成！');
