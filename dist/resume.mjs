const skills = `Java|Python|SQL|JavaScript,JS|TypeScript,TS|C++|C#|Go,Golang|Kotlin|Swift|Bash|HTML|CSS|Spring Boot,SpringBoot|Spring Framework,Spring|Node.js,NodeJS,Node JS|Express.js,ExpressJS,Express JS,Express|React.js,ReactJS,React JS,React|Next.js,NextJS|Angular|Vue.js,VueJS,Vue|Django|Flask|FastAPI|.NET|ASP.NET|REST APIs,RESTful APIs,REST API,RESTful API,RESTful services|GraphQL|gRPC|Microservices,Microservice architecture|Object-Oriented Design,OOD|Object-Oriented Programming,OOP|Data Structures and Algorithms,Data Structures & Algorithms,DSA|System Design|Distributed Systems|PostgreSQL,Postgres|MySQL|MongoDB|RDBMS,Relational Database Management Systems|Relational Databases,Relational Database|Database Design,Schema Design|Query Optimization|Redis|DynamoDB|Elasticsearch|Kafka|RabbitMQ|Git|GitHub|GitHub Actions|Docker|Kubernetes,K8s|Terraform|Jenkins|Linux|Postman|Maven|Gradle|IntelliJ IDEA|CI/CD,Continuous Integration and Continuous Delivery|Unit Testing|Integration Testing|JUnit|Mockito|Selenium|Agile|Scrum|AWS,Amazon Web Services|Azure,Microsoft Azure|GCP,Google Cloud Platform|Amazon S3,AWS S3|Amazon EC2,AWS EC2|AWS Lambda|Generative AI,Gen AI,GenAI|LLMs,LLM,Large Language Models,Large Language Model|Prompt Engineering,Prompt Design|RAG,Retrieval-Augmented Generation,Retrieval Augmented Generation|AI Agents,Agentic AI|LangChain|LangGraph|Model Context Protocol,MCP|Vector Databases,Vector Database,Vector DB|Token Optimization|Machine Learning,ML|Deep Learning|NLP,Natural Language Processing|TensorFlow|PyTorch|Pandas|NumPy|Power BI|Tableau|Excel|Cross-Functional Collaboration,Cross-Functional Teams|Authentication|API Design|Backend Development,Backend Services,Backend Applications|Full-Stack Development,Full-Stack,Full Stack|Technical Writing,Technical White Papers|Data Engineering|ETL|Apache Spark,Spark|Snowflake`;

function normalize(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, ' ').trim();
}

function pattern(value) {
  const escaped = normalize(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_+#])(${escaped})(?=$|[^\\p{L}\\p{N}_+#])`, 'gu');
}

function matches(text, value) {
  return typeof value === 'string' ? [...text.matchAll(pattern(value))] : value.flatMap(term => matches(text, term));
}

export function plain(value) {
  return value.replace(/(?<!\\)%[^\n]*/g, '')
    .replace(/\\href\{[^{}]*\}\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g, '$1')
    .replace(/\\faIcon\{[^}]*\}|\\fa[A-Z]\w*/g, '')
    .replace(/\\([&%$#_{}])/g, '\u0000$1')
    .replace(/\\(?:vspace|hspace)\{[^}]*\}/g, ' ')
    .replace(/\\[a-zA-Z]+\*?|\\[ ,;!\\]/g, ' ')
    .replace(/(?<!\u0000)[{}]/g, '').replace(/\u0000/g, '').replace(/~/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function escapeTex(value) {
  const map = { '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' };
  return value.replace(/[\\~^&%$#_{}]/g, char => map[char] ?? '\\' + char);
}

function group(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i++) {
    if (source[i] === '\\') { i++; continue; }
    if (source[i] === '%' && depth) {
      const end = source.indexOf('\n', i);
      if (end === -1) break;
      i = end;
    }
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return { start, end: i + 1, value: source.slice(start + 1, i) };
  }
  throw new Error('The LaTeX has an unclosed brace. Check the template and try again.');
}

function commands(source, name, count = 1) {
  const found = [];
  const command = new RegExp(`(?<!\\\\)\\\\${name}(?![A-Za-z])`, 'g');
  for (const match of source.matchAll(command)) {
    if (/(?<!\\)%/.test(source.slice(source.lastIndexOf('\n', match.index) + 1, match.index))) continue;
    let end = match.index + match[0].length;
    const args = [];
    for (let i = 0; i < count; i++) {
      end += source.slice(end).match(/^\s*/)[0].length;
      if (source[end] !== '{') break;
      const arg = group(source, end);
      args.push(arg.value);
      end = arg.end;
    }
    if (args.length === count) found.push({ start: match.index, end, args, raw: source.slice(match.index, end) });
  }
  return found;
}

export function parseResume(source) {
  const start = source.indexOf('\\begin{document}');
  const end = source.lastIndexOf('\\end{document}');
  if (!/\\documentclass\b/.test(source) || start < 0 || end <= start) {
    throw new Error('Load a complete LaTeX document with a document class, \\begin{document} and \\end{document}.');
  }
  const body = source.slice(start + '\\begin{document}'.length, end);
  const headings = commands(body, 'section');
  if (!headings.length) throw new Error('Add at least one \\section{...} so the app can identify your resume content.');
  return {
    prefix: source.slice(0, start + '\\begin{document}'.length),
    header: body.slice(0, headings[0].start),
    sections: headings.map((heading, index) => ({
      title: plain(heading.args[0]),
      heading: heading.raw,
      content: body.slice(heading.end, headings[index + 1]?.start),
    })),
    suffix: source.slice(end),
  };
}

function items(content) {
  return commands(content, 'resumeItemWithoutTitle');
}

function skillParts(value) {
  const trimmed = value.trim();
  if (!trimmed.startsWith('\\textbf{')) return null;
  const label = group(trimmed, '\\textbf'.length);
  if (!plain(label.value).endsWith(':')) return null;
  return { label: label.value, entries: trimmed.slice(label.end).trim().split(/,\s*/).filter(Boolean) };
}

function catalog(resume, jd) {
  const terms = skills.split('|').map(term => term.split(','));
  const known = new Set(terms.flat().map(normalize));
  for (const section of resume.sections.filter(section => /skills|technologies/i.test(section.title))) {
    for (const item of items(section.content)) {
      for (const entry of skillParts(item.args[0])?.entries ?? []) {
        const label = plain(entry).replace(/\s*\([^)]*\)$/, '');
        if (label && !known.has(normalize(label))) { terms.push([label]); known.add(normalize(label)); }
      }
    }
  }
  const job = normalize(jd);
  return terms.map(aliases => {
    const hits = aliases.map((label, index) => ({ label, index, count: matches(job, label).length })).filter(hit => hit.count);
    hits.sort((a, b) => b.count - a.count || a.index - b.index);
    return hits.length ? { label: hits[0].label, aliases } : null;
  }).filter(Boolean).filter((term, _, list) => !list.some(other =>
    other.label.length > term.label.length && matches(normalize(other.label), term.label).length &&
    matches(job, term.label).length === matches(job, other.label).length));
}

function replaceItems(source, nodes, replacements) {
  return nodes.reduceRight((result, node, index) => result.slice(0, node.start) + replacements[index] + result.slice(node.end), source);
}

function sectionKey(title) {
  if (/summary|profile|objective/i.test(title)) return 'summary';
  if (/skills|technologies/i.test(title)) return 'skills';
  if (/experience|employment|work history/i.test(title)) return 'experience';
  if (/projects/i.test(title)) return 'projects';
  if (/education/i.test(title)) return 'education';
  if (/achievement|award|certification/i.test(title)) return 'other';
  return '';
}

export function tailorResume(source, jd) {
  const resume = parseResume(source);
  const terms = catalog(resume, jd);
  const original = normalize(resume.sections.map(section => plain(section.content)).join(' '));
  const matched = terms.filter(term => matches(original, term.aliases).length);
  const gaps = terms.filter(term => !matched.includes(term));
  const exactBefore = matched.filter(term => matches(original, term.label).length).length;
  return {
    resume, latex: source,
    matched: matched.map(term => term.label), gaps: gaps.map(term => term.label), exactBefore, exactAfter: exactBefore,
    coverage: terms.length ? Math.round(100 * matched.length / terms.length) : null,
  };
}

function editableNodes(resume) {
  return resume.sections.flatMap((section, sectionIndex) => {
    const type = sectionKey(section.title);
    if (!['summary', 'experience', 'projects'].includes(type)) return [];
    const headings = commands(section.content, 'resumeSubheading', 4);
    return items(section.content).map((node, index) => {
      const rawText = node.args[0];
      const fixed = commands(rawText, 'textbf');
      const parts = replaceItems(rawText, fixed, fixed.map((_, i) => '[[' + (i + 1) + ']]'));
      if (/(?<!\\)[{}%]|\\(?![&%$#_{}])/.test(parts)) return null;
      return {
        id: sectionIndex + ':' + index, sectionIndex, node, fixed, section: section.title,
        context: plain(headings.filter(heading => heading.start < node.start).at(-1)?.args[0] ?? ''),
        text: plain(rawText), wording: plain(parts),
        emphasis: fixed.map(part => plain(part.args[0])),
      };
    });
  }).filter(item => item?.text);
}

export function aiEvidence(result) {
  return {
    skills: result.resume.sections.filter(section => sectionKey(section.title) === 'skills').map(section => plain(section.content)).join('\n'),
    entries: editableNodes(result.resume).map(({ id, section, context, text, wording, emphasis }) =>
      ({ id, section, context, text, wording, emphasis })),
  };
}

export function applyAiEdits(result, edits) {
  const nodes = editableNodes(result.resume);
  const rewrites = new Map(edits.map(edit => [edit.id, edit.text]));
  const quantities = text => text.match(/\b\d[\d,.]*(?:%|\+)?/g)?.map(number => number.replace(/[,.]$/, '')) ?? [];
  const summaryEvidence = [...nodes.map(item => item.text), aiEvidence(result).skills].join(' ');
  const sections = result.resume.sections.map((section, index) => {
    const eligible = nodes.filter(item => item.sectionIndex === index && rewrites.has(item.id));
    const replacements = eligible.map(({ id, text, node, fixed }) => {
      const updated = rewrites.get(id).trim().replace(/\s+/g, ' ');
      const markers = [...updated.matchAll(/\[\[(\d+)\]\]/g)];
      if (markers.length !== fixed.length || markers.some((match, i) => Number(match[1]) !== i + 1)) return node.raw;
      const expanded = updated.replace(/\[\[(\d+)\]\]/g, (_, index) => plain(fixed[Number(index) - 1].args[0]));
      const limit = Math.min(1000, Math.ceil(text.length * 1.1));
      const originalNumbers = new Set(quantities(sectionKey(section.title) === 'summary' ? summaryEvidence : text));
      if (!updated || expanded === text || expanded.length > limit ||
          quantities(expanded).some(number => !originalNumbers.has(number))) return node.raw;
      const rendered = escapeTex(updated).replace(/\[\[(\d+)\]\]/g, (_, index) => fixed[Number(index) - 1].raw);
      const start = node.raw.indexOf('{') + 1;
      const leading = node.args[0].match(/^\s*/)[0];
      const trailing = node.args[0].match(/\s*$/)[0];
      return node.raw.slice(0, start) + leading + rendered + trailing + '}';
    });
    return { ...section, content: replaceItems(section.content, eligible.map(item => item.node), replacements) };
  });
  const resume = { ...result.resume, sections };
  const latex = resume.prefix + resume.header + sections.map(section => section.heading + section.content).join('') + resume.suffix;
  const text = normalize(sections.map(section => plain(section.content)).join(' '));
  return { ...result, resume, latex, exactAfter: result.matched.filter(term => matches(text, term).length).length };
}

export function previewData(resume) {
  const name = resume.header.match(/\\Huge\s*\\textbf\s*\{([^{}]+)\}/)?.[1];
  const links = commands(resume.header, 'href', 2).map(({ args: [href, label] }) => ({ href, label: plain(label) }));
  return {
    name: plain(name ?? '') || plain(resume.header).split('|')[0].trim() || 'Resume',
    links,
    sections: resume.sections.map(section => {
      const headings = commands(section.content, 'resumeSubheading', 4);
      const bullets = body => items(body).map(item => item.args[0]).filter(value => plain(value));
      if (headings.length) return { title: section.title, entries: headings.map((heading, index) => ({
        heading: heading.args.map(plain), lines: bullets(section.content.slice(heading.end, headings[index + 1]?.start)),
        link: commands(heading.args[2], 'href', 2)[0]?.args[0],
      })) };
      const lines = bullets(section.content);
      return { title: section.title, entries: [{ lines: lines.length ? lines : [plain(section.content)].filter(Boolean) }] };
    }),
  };
}

export function previewLine(source) {
  const text = source.trim();
  const bold = commands(text, 'textbf');
  const segments = [];
  const withSpacing = value => {
    const content = plain(value);
    if (!content) return /\s/.test(value) ? ' ' : '';
    return (/^\s/.test(value) ? ' ' : '') + content + (/\s$/.test(value) ? ' ' : '');
  };
  let cursor = 0;
  for (const part of bold) {
    segments.push({ text: withSpacing(text.slice(cursor, part.start)), bold: false });
    segments.push({ text: plain(part.args[0]), bold: true });
    cursor = part.end;
  }
  segments.push({ text: withSpacing(text.slice(cursor)), bold: false });
  return segments;
}
