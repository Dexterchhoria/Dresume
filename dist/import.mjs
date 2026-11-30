const cdn = 'https://cdn.jsdelivr.net/npm';
const pdfPath = cdn + '/pdfjs-dist@5.4.624';
const ocrPath = cdn + '/tesseract.js@6.0.1/dist';
const scripts = new Map();

function loadScript(url, key) {
  if (!scripts.has(url)) {
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = url;
      script.crossOrigin = 'anonymous';
      script.onload = () => globalThis[key] ? resolve(globalThis[key]) : reject(new Error('Could not start the file reader.'));
      script.onerror = () => { script.remove(); reject(new Error('Could not load the file reader. Check your connection or paste the JD text.')); };
      document.head.append(script);
    });
    scripts.set(url, promise);
    promise.catch(() => scripts.delete(url));
  }
  return scripts.get(url);
}

async function createOcr() {
  const tesseract = await loadScript(ocrPath + '/tesseract.min.js', 'Tesseract');
  return tesseract.createWorker('eng', 1, { workerPath: ocrPath + '/worker.min.js' });
}

async function recognize(worker, image) {
  const { data } = await worker.recognize(image);
  return data.text;
}

async function pdfText(bytes, progress) {
  const pdfjs = await import(pdfPath + '/build/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = pdfPath + '/build/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    cMapUrl: pdfPath + '/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: pdfPath + '/standard_fonts/',
    wasmUrl: pdfPath + '/wasm/',
  });
  let worker;
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 30) throw new Error('This PDF has more than 30 pages. Upload the JD pages or paste the text.');
    const pages = [];
    for (let index = 1; index <= pdf.numPages; index++) {
      progress('Reading PDF page ' + index + ' of ' + pdf.numPages + '…');
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      let text = content.items.map(item => (item.str ?? '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
      if (text.length < 30) {
        progress('Reading scanned page ' + index + ' of ' + pdf.numPages + '…');
        worker ??= await createOcr();
        const normal = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(3, 2100 / Math.max(normal.width, normal.height)) });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
        text = (await recognize(worker, canvas)).trim() || text;
        canvas.width = 0;
      }
      pages.push(text);
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await Promise.allSettled([worker?.terminate(), task.destroy()]);
  }
}

function decode(bytes) {
  const charset = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
    bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function htmlText(source) {
  const template = document.createElement('template');
  template.innerHTML = source;
  template.content.querySelectorAll('script, style, noscript, title').forEach(node => node.remove());
  template.content.querySelectorAll('br, li, p, h1, h2, h3, div, tr').forEach(node => node.after('\n'));
  return template.content.textContent;
}

function cleanJob(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractLinkJobs(source, type = '') {
  if (type === 'text/plain') {
    const text = cleanJob(source);
    return text ? [text] : [];
  }
  const page = document.createElement('template');
  page.innerHTML = source;
  const jobs = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if ([value['@type']].flat().some(type => /(?:^|\/)JobPosting$/i.test(type ?? ''))) jobs.push(value);
    for (const child of Object.values(value)) visit(child);
  }
  for (const script of page.content.querySelectorAll('script[type="application/ld+json"]')) {
    try { visit(JSON.parse(script.textContent)); } catch { /* A page can have other malformed structured data. */ }
  }
  const parsed = [];
  const labels = {
    description: '', responsibilities: 'Responsibilities', qualifications: 'Qualifications',
    skills: 'Skills', experienceRequirements: 'Experience requirements', educationRequirements: 'Education requirements',
    jobBenefits: 'Benefits', employmentType: 'Employment type', jobLocation: 'Location', jobLocationType: 'Work arrangement',
  };
  for (const job of jobs) {
    const company = job.hiringOrganization?.name;
    const title = [job.title, company].filter(value => typeof value === 'string' && value.trim()).join(' — ');
    const details = Object.entries(labels).flatMap(([field, label]) => {
      return [job[field]].flat().flatMap(value => {
        const months = value?.monthsOfExperience;
        const text = typeof value === 'string' ? cleanJob(htmlText(value)) :
          field === 'experienceRequirements' && /^\d+(?:\.\d+)?$/.test(String(months)) ? 'Minimum ' + months + ' months of experience' :
          typeof value?.description === 'string' ? cleanJob(htmlText(value.description)) :
          field === 'jobLocation' && value?.address ? [value.address.addressLocality, value.address.addressRegion, value.address.addressCountry]
            .filter(part => typeof part === 'string').join(', ') :
          typeof value?.credentialCategory === 'string' ? value.credentialCategory : '';
        return text ? [label ? label + ':\n' + text : text] : [];
      });
    });
    if (details.length) parsed.push([cleanJob(htmlText(title)), ...details].filter(Boolean).join('\n\n'));
    if (parsed.length > maxJobs) break;
  }
  if (parsed.length) return [...new Set(parsed)];
  const title = page.content.querySelector('h1')?.textContent?.trim();
  page.content.querySelectorAll('a[href^="#"]').forEach(link => {
    if (/^skip to (?:main )?content$/i.test(link.textContent.trim())) link.remove();
  });
  page.content.querySelectorAll('script, style, noscript, header, nav, footer, aside, form, [hidden], [aria-hidden="true"]').forEach(node => node.remove());
  const main = page.content.querySelector('[itemprop="description"], [data-ui="job-description"], [data-testid="job-description"], #job-description, #job_description, .job-description, .posting-page, #content, main, article, [role="main"]');
  const fragment = main ?? page.content;
  fragment.querySelectorAll('br, li, p, h1, h2, h3, h4, div, section, tr').forEach(node => node.after('\n'));
  const text = cleanJob(fragment.textContent);
  if (text.length < 80 || /^(?:just a moment|please enable javascript|verify you are human|access denied)/i.test(text)) return [];
  return [title && !text.startsWith(title) ? title + '\n\n' + text : text];
}

export async function readJobFile(file, progress) {
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose a file under 20 MB or paste its text.');
  const extension = file.name.toLowerCase().match(/\.([^.]+)$/)?.[1];
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text;
  if (extension === 'pdf' || file.type === 'application/pdf' || decode(bytes.slice(0, 5)) === '%PDF-') {
    text = await pdfText(bytes, progress);
  } else if (extension === 'docx' || /wordprocessingml\.document$/.test(file.type)) {
    const mammoth = await loadScript(cdn + '/mammoth@1.11.0/mammoth.browser.min.js', 'mammoth');
    text = (await mammoth.extractRawText({ arrayBuffer: bytes.buffer })).value;
  } else if (/^(png|jpe?g|webp|bmp|gif)$/.test(extension) || /^image\/(png|jpeg|webp|bmp|gif)$/.test(file.type)) {
    progress('Reading text from the image…');
    const worker = await createOcr();
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const scale = Math.min(1, 3000 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      text = await recognize(worker, canvas);
    } finally {
      URL.revokeObjectURL(url);
      await worker.terminate();
    }
  } else {
    text = decode(bytes);
    if (/[\u0000-\u0008\u000E-\u001F]/.test(text) || /^(?:rtf|odt|doc)$/.test(extension)) {
      throw new Error('Open this file and paste its text, or export it as PDF, DOCX or TXT.');
    }
    if (/^html?$/.test(extension) || file.type === 'text/html') text = htmlText(text);
  }
  text = text.replace(/\r\n?/g, '\n').trim();
  if (!text) throw new Error('No readable text found. Try another file or paste the JD text.');
  if (text.length > maxJobCharacters) throw new Error('A JD can contain up to 500,000 characters. Split it or keep the relevant sections.');
  return text;
}
import { maxJobCharacters, maxJobs } from './jobs.mjs';
