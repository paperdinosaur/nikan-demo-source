const zhihuHosts = new Set(['www.zhihu.com', 'zhihu.com', 'zhuanlan.zhihu.com']);
const sourceId = /^[a-zA-Z0-9_-]+$/;
const hasText = value => typeof value === 'string' && value.trim() !== '';
const hasId = value => typeof value === 'string' && sourceId.test(value);
const publicModes = new Set(['public-test', 'public-review', 'public-release']);

function isSourceUrl(value, external) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (external || zhihuHosts.has(url.hostname)) &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function validate(row) {
  if (row.status !== 'approved' || !hasId(row.id)) return 'approval';
  if (row.visibility !== 'public') return 'visibility';
  if (![row.title, row.byline, row.collectionSummary, row.readingLabel].every(hasText)) return 'copy';
  if (!Array.isArray(row.sources) || !row.sources.length) return 'sources';
  const sources = new Map();
  const urls = new Set();
  for (const source of row.sources) {
    if (!source || !hasId(source.id) || sources.has(source.id) || !hasText(source.title) ||
        !isSourceUrl(source.sourceUrl, source.kind === 'reference') || urls.has(source.sourceUrl)) return 'source-identity';
    if (source.kind !== 'question' &&
        (!['answer', 'article', 'reference'].includes(source.kind) || !hasText(source.body) || !hasText(source.bodyScope))) return 'source-body';
    if (['bodyLabel', 'auxiliaryTranslation'].some(field => source[field] !== undefined && !hasText(source[field]))) return 'source-body';
    sources.set(source.id, source);
    urls.add(source.sourceUrl);
    if (source.alternateSourceUrl !== undefined) {
      if (!isSourceUrl(source.alternateSourceUrl, false) || urls.has(source.alternateSourceUrl)) return 'source-identity';
      urls.add(source.alternateSourceUrl);
    }
  }
  const primary = sources.get(row.primaryId);
  const discussion = sources.get(row.discussionId);
  if (!primary || !['answer', 'article'].includes(primary.kind) || primary.sourceUrl !== row.sourceUrl || primary.title !== row.sourceTitle ||
      primary.body !== row.sourceText || primary.bodyScope !== row.sourceScope) return 'primary';
  if (row.discussionId === undefined) {
    if (primary.kind !== 'article' || row.questionUrl !== undefined || row.question !== primary.title) return 'discussion';
  } else if (discussion?.kind !== 'question' || discussion.title !== row.question ||
      discussion.sourceUrl !== row.questionUrl || !Array.isArray(discussion.answers) || !discussion.answers.length ||
      (primary.kind === 'answer' && !discussion.answers.includes(primary.id))) return 'discussion';
  for (const source of sources.values()) {
    if (source.kind === 'question' && source.answers !== undefined && (!Array.isArray(source.answers) ||
        new Set(source.answers).size !== source.answers.length ||
        source.answers.some(id => sources.get(id)?.kind !== 'answer'))) return 'question-answers';
    if (source.bodyLinks !== undefined) {
      const lines = typeof source.body === 'string' ? source.body.split(/\r?\n/) : [];
      if (!Array.isArray(source.bodyLinks) || source.bodyLinks.some(link =>
        !hasText(link?.text) || !lines.includes(link.text) || !sources.has(link.sourceId)) ||
        new Set(source.bodyLinks.map(link => link.text)).size !== source.bodyLinks.length) return 'body-links';
    }
  }
  if (!Array.isArray(row.recommendation) || !row.recommendation.length ||
      row.recommendation.some(paragraph => !Array.isArray(paragraph) || !paragraph.length ||
        paragraph.some(part => !part || !hasText(part.text) ||
          (part.sourceId !== undefined && !sources.has(part.sourceId))))) return 'recommendation';
  return '';
}

export function admitCatalog(data) {
  if (!publicModes.has(data?.mode) || !Array.isArray(data.ordinary) || !Array.isArray(data.discoveries)) {
    throw new TypeError('请加载独立的公开目录。');
  }
  const admissionRequired = data.mode === 'public-release';
  if (!admissionRequired && data.discoveries.length) {
    throw new TypeError('发现卡片须使用公开发行目录。');
  }
  const rejected = [];
  const idCounts = new Map();
  for (const row of data.discoveries) idCounts.set(row?.id, (idCounts.get(row?.id) ?? 0) + 1);
  const discoveries = data.discoveries.filter(row => {
    const reason = idCounts.get(row?.id) > 1 ? 'duplicate-discovery' :
      admissionRequired ? validate(row ?? {}) : '';
    if (reason) rejected.push({ id: hasId(row?.id) ? row.id : null, reason });
    return !reason;
  });
  return { catalog: { ...data, discoveries }, rejected };
}
