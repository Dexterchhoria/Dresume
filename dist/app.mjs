import { aiEvidence, applyAiEdits, parseResume, previewData, previewLine, tailorResume } from './resume.mjs';
import { generateGemini } from './gemini.mjs';
import { extractLinkJobs, readJobFile } from './import.mjs';
import { listApplications, saveApplication } from './history.mjs';
import { experienceMessage, jobSeparator, jobTitle, localExperience, maxBatchCharacters, maxJobCharacters, maxJobs, splitJobs } from './jobs.mjs';

const byId = id => document.getElementById(id);
const jd = byId('jd');
const preview = byId('preview');
const latexView = byId('latex-view');
const draft = byId('latex-input');
const historyPanel = byId('history-panel');
const historyList = byId('history-list');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const storageKey = 'dynamic-resume.base.v1';
const sample = [
  'Backend Software Engineer',
  '',
  'Build backend services and REST APIs using Java and Spring Boot. Design relational schemas and optimize SQL queries with PostgreSQL.',
  'Work with cross-functional teams in Agile sprints. Use Docker and Git in daily development.',
  'Nice to have: Kubernetes, CI/CD, and experience with Large Language Models and Retrieval-Augmented Generation.',
].join('\n');

let defaultSource = '';
let base;
let current;
let importedVersion = 0;
let importing = false;
let aiPending = false;
let generation = 0;
let activeView = 'preview';
let historyLoad = 0;
let batch = [];
let selectedJob = -1;
let currentInput;
const android = globalThis.DynamicResumeAndroid;
const nativeRequests = new Map();
let requestId = 0;

if (android) globalThis.receiveGemini = (id, code, body) => {
  nativeRequests.get(id)?.(new Response([204, 205, 304].includes(code) ? null : body, { status: code }));
  nativeRequests.delete(id);
};
if (android) globalThis.receiveJobLink = globalThis.receiveGemini;
if (android) {
  const settings = byId('gemini-settings');
  settings.hidden = false;
  settings.addEventListener('click', () => android.configureGemini());
}

function androidTransport(_url, request) {
  return new Promise((resolve, reject) => {
    const id = String(++requestId);
    const timeout = setTimeout(() => {
      nativeRequests.delete(id);
      reject(new Error('Gemini timed out. Please try again.'));
    }, 50000);
    nativeRequests.set(id, response => { clearTimeout(timeout); resolve(response); });
    android.generate(id, request.body);
  });
}

function status(id, message = '', error = false) {
  const element = byId(id);
  element.textContent = message;
  element.classList.toggle('error', error);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function safeLink(text, href) {
  if (!href || !/^(https?:|mailto:|tel:)/i.test(href)) return element('span', text);
  const link = element('a', text);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function resumeLine(tag, line) {
  const node = element(tag);
  for (const segment of previewLine(line)) node.append(segment.bold ? element('strong', segment.text) : segment.text);
  return node;
}

function renderResume(resume) {
  const data = previewData(resume);
  const page = element('article', '', 'paper');
  page.append(element('h3', data.name));
  if (data.links.length) {
    const contacts = element('div', '', 'contacts');
    contacts.append(...data.links.map(link => safeLink(link.label, link.href)));
    page.append(contacts);
  }
  for (const section of data.sections) {
    const group = element('section');
    group.append(element('h4', section.title));
    for (const entry of section.entries) {
      const body = element('div', '', 'resume-entry');
      if (entry.heading) {
        const [title, date, subtitle, place] = entry.heading;
        const heading = element('p', '', 'resume-heading');
        heading.append(element('strong', title), element('span', date));
        const details = element('p', '', 'resume-heading');
        details.append(safeLink(subtitle, entry.link), element('span', place));
        body.append(heading, details);
      }
      if (entry.lines.length && (entry.heading || /achievement/i.test(section.title))) {
        const list = element('ul');
        list.append(...entry.lines.map(line => resumeLine('li', line)));
        body.append(list);
      } else {
        body.append(...entry.lines.map(line => resumeLine('p', line)));
      }
      group.append(body);
    }
    page.append(group);
  }
  preview.replaceChildren(page);
}

function setView(view) {
  activeView = view;
  const coverLetter = view === 'cover-letter';
  latexView.hidden = view !== 'latex';
  preview.hidden = view !== 'preview';
  byId('cover-letter-view').hidden = !coverLetter;
  for (const tab of ['preview', 'latex', 'cover-letter']) {
    byId('show-' + tab).setAttribute('aria-pressed', String(view === tab));
  }
  byId('resume-exports').hidden = coverLetter;
  byId('latex-note').hidden = coverLetter;
  byId('cover-letter-exports').hidden = !coverLetter;
  byId('copy').textContent = coverLetter ? 'Copy letter' : 'Copy LaTeX';
  status('output-status');
}

function chipList(id, terms, empty) {
  byId(id).replaceChildren(...(terms.length ? terms : [empty]).map(term => element('span', term, 'chip')));
}

function updateControls() {
  const stale = Boolean(current?.jd !== undefined && currentInput !== jd.value.trim());
  byId('tailor').disabled = !base || importing || !jd.value.trim() || aiPending;
  byId('tailor-ai').disabled = byId('tailor').disabled;
  byId('mode').textContent = stale ? 'JD edited · regenerate' : current?.ai ? 'Tailored with Gemini' :
    current?.jd !== undefined ? 'Keyword tailored' : 'Base template';
  byId('mode').classList.toggle('stale', stale);
  const canShowLetter = Boolean(current?.coverLetter && !stale);
  byId('show-cover-letter').hidden = !canShowLetter;
  if (activeView === 'cover-letter' && !canShowLetter) setView('preview');
  for (const id of ['copy', 'print', 'download']) byId(id).disabled = !current || stale;
  byId('analysis').hidden = stale || current?.jd === undefined;
}

function inputProblem(text, jobs = splitJobs(text)) {
  if (jobs.length > maxJobs) return 'Add up to 10 JDs per batch.';
  if (text.length > maxBatchCharacters) return 'The batch exceeds 2,000,000 characters. Split it into smaller batches.';
  const tooLong = jobs.findIndex(job => job.length > maxJobCharacters);
  return tooLong < 0 ? '' : 'JD ' + (tooLong + 1) + ' exceeds 500,000 characters. Shorten that JD before tailoring.';
}

function showResult(result, sourceInput = jd.value.trim()) {
  current = result;
  currentInput = sourceInput;
  status('history-save-status');
  renderResume(result.resume);
  latexView.textContent = result.latex;
  byId('cover-letter-text').textContent = result.coverLetter ?? '';
  if (result.jd !== undefined) {
    byId('coverage').textContent = result.coverage === null ? '—' : result.coverage + '%';
    byId('exact').textContent = result.coverage === null
      ? 'No recognized skills in this JD. Try including the requirements.'
      : result.matched.length + ' of ' + (result.matched.length + result.gaps.length) +
        ' detected terms supported · exact JD wording ' + result.exactBefore + ' → ' + result.exactAfter;
    chipList('matched', result.matched, 'No matches found');
    chipList('gaps', result.gaps, 'No gaps detected');
    byId('keyword-details').open = false;
  }
  updateControls();
}

function openApplication(record) {
  try {
    const resume = parseResume(record.latex);
    changeJD(record.jd);
    showResult({ ...record, resume });
    setView('preview');
    showHistory(false);
    byId('output-title').focus();
  } catch {
    status('history-status', 'Could not open this saved application.', true);
  }
}

async function renderHistory() {
  const version = ++historyLoad;
  status('history-status', 'Loading history…');
  try {
    const records = await listApplications();
    if (version !== historyLoad) return;
    historyList.replaceChildren(...records.map(record => {
      const title = record.jd.split(/\r?\n/)[0].replace(/^\s*#+\s*/, '').trim() || 'Application';
      const item = element('li');
      const button = element('button', '', 'history-item');
      button.type = 'button';
      const details = element('span');
      details.append(
        element('span', title.length > 110 ? title.slice(0, 107) + '…' : title, 'history-item-title'),
        element('span', dateFormat.format(record.savedAt) + ' · ' + (record.coverLetter ? 'Resume + cover letter' : 'Resume'), 'history-item-meta'),
      );
      button.append(details, element('span', 'Open →', 'history-open'));
      button.addEventListener('click', () => openApplication(record));
      item.append(button);
      return item;
    }));
    status('history-status', records.length ? '' : 'Generated applications will appear here.');
  } catch {
    if (version === historyLoad) status('history-status', 'History could not be loaded on this device.', true);
  }
}

function showHistory(open) {
  historyPanel.hidden = !open;
  byId('editor').hidden = open;
  byId('brand').setAttribute('aria-expanded', String(open));
  if (open) {
    renderHistory();
    byId('history-title').focus();
  } else {
    historyLoad++;
    byId('brand').focus();
  }
}

byId('brand').addEventListener('click', () => showHistory(historyPanel.hidden));
byId('back-to-editor').addEventListener('click', () => showHistory(false));

function setBase(source, name) {
  const resume = parseResume(source);
  generation++;
  clearBatch();
  base = { source, name };
  draft.value = source;
  byId('template-name').textContent = name;
  showResult({ resume, latex: source });
  status('action-status');
  status('output-status');
}

function storeTemplate(value) {
  try {
    if (value) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}

function changeJD(text) {
  importedVersion++;
  generation++;
  importing = false;
  clearBatch();
  jd.value = text;
  status('import-status');
  status('action-status');
  status('output-status');
  const problem = inputProblem(text);
  status('jd-size', problem || (text.length.toLocaleString() + ' characters · up to 500,000 per JD'), Boolean(problem));
  updateControls();
}

function addImportedJobs(initial, imported) {
  const merged = [initial, ...imported].filter(Boolean).join(jobSeparator);
  const problem = inputProblem(merged);
  if (problem) throw new Error(problem);
  changeJD(merged);
}

async function fetchJobLink(url) {
  if (!android) {
    return fetch('./api/import-job', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(20000),
    });
  }
  return new Promise((resolve, reject) => {
    const id = String(++requestId);
    const timer = setTimeout(() => {
      nativeRequests.delete(id);
      reject(new Error('The job link timed out. Open it and paste the JD text.'));
    }, 25000);
    nativeRequests.set(id, response => { clearTimeout(timer); resolve(response); });
    android.importJobLink(id, url);
  });
}

async function importJobLink(value) {
  const version = ++importedVersion;
  const initial = jd.value.trim();
  importing = true;
  updateControls();
  status('import-status', 'Reading job link…');
  try {
    const response = await fetchJobLink(value);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.page) throw new Error(data?.error || 'Could not read this link. Open the posting and paste the JD text.');
    if (version !== importedVersion) return;
    const jobs = extractLinkJobs(data.page, data.type);
    if (!jobs.length) throw new Error('No readable job description found. The page may require sign-in or JavaScript. Open it and paste the JD text.');
    addImportedJobs(initial, jobs);
    byId('job-link').value = '';
    status('import-status', 'Imported ' + jobs.length + (jobs.length === 1 ? ' job.' : ' jobs.') + ' Review the JD text before tailoring.');
  } catch (error) {
    if (version === importedVersion) status('import-status', error.message, true);
  } finally {
    if (version === importedVersion) importing = false;
    updateControls();
  }
}

const linkField = byId('job-link');
byId('job-link-form').addEventListener('submit', event => {
  event.preventDefault();
  importJobLink(linkField.value.trim());
});
linkField.addEventListener('paste', event => {
  const link = event.clipboardData?.getData('text').trim();
  if (!/^https:\/\/\S+$/i.test(link ?? '')) return;
  event.preventDefault();
  linkField.value = link;
  importJobLink(link);
});

async function importJD(files) {
  if (!files.length) return;
  const initial = jd.value.trim();
  if (splitJobs(initial).length + files.length > maxJobs) {
    status('import-status', 'Add up to ' + maxJobs + ' JDs per batch.', true);
    return;
  }
  const version = ++importedVersion;
  importing = true;
  updateControls();
  const loaded = [];
  try {
    for (const file of files) {
      status('import-status', 'Reading ' + file.name + '…');
      const text = await readJobFile(file, message => {
        if (version === importedVersion) status('import-status', message);
      });
      if (version !== importedVersion) return;
      loaded.push(text);
    }
    addImportedJobs(initial, loaded);
    status('import-status', 'Imported ' + files.length + (files.length === 1 ? ' file.' : ' files.') + ' Review the extracted text before tailoring.');
  } catch (error) {
    if (version !== importedVersion) return;
    const fallback = /failed to fetch|importing a module|network error/i.test(error.message);
    const password = error.name === 'PasswordException';
    status('import-status', fallback ? 'The file reader could not load. Check your connection or paste the JD text.' :
      password ? 'Unlock the PDF before uploading, or paste the JD text.' : (error.message || 'Could not read the file.') , true);
  } finally {
    if (version === importedVersion) importing = false;
    updateControls();
  }
}

jd.addEventListener('input', () => changeJD(jd.value));
jd.addEventListener('paste', event => {
  const link = event.clipboardData?.getData('text').trim();
  if (!/^https:\/\/\S+$/i.test(link ?? '')) return;
  event.preventDefault();
  linkField.value = link;
  importJobLink(link);
});
byId('sample').addEventListener('click', () => { changeJD(sample); jd.focus(); });
byId('add-jd').addEventListener('click', () => {
  if (/\n---\s*$/.test(jd.value)) { jd.focus(); return; }
  if (splitJobs(jd.value).length >= maxJobs) { status('action-status', 'Add up to ' + maxJobs + ' JDs per batch.', true); return; }
  const next = jd.value.trimEnd() ? jd.value.trimEnd() + jobSeparator : '';
  if (next.length > maxBatchCharacters) { status('action-status', 'The combined job descriptions are too long.', true); return; }
  changeJD(next);
  jd.focus();
  jd.setSelectionRange(next.length, next.length);
});
byId('jd-file').addEventListener('change', event => {
  importJD(Array.from(event.target.files));
  event.target.value = '';
});

const drop = byId('drop');
drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('dragging'); });
drop.addEventListener('dragleave', event => {
  if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
});
drop.addEventListener('drop', event => {
  event.preventDefault();
  drop.classList.remove('dragging');
  importJD(Array.from(event.dataTransfer.files));
});

function clearBatch() {
  batch = [];
  selectedJob = -1;
  byId('batch-panel').hidden = true;
  byId('application-output').hidden = false;
}

function renderBatch() {
  byId('batch-panel').hidden = !batch.length;
  byId('application-output').hidden = selectedJob < 0;
  byId('batch-results').replaceChildren(...batch.map((job, index) => {
    const item = element('li');
    item.append(element('strong', (index + 1) + '. ' + jobTitle(job.jd)));
    const details = element('details');
    details.append(element('summary', 'View JD'), element('p', job.jd, 'job-description'));
    item.append(details);
    const checked = job.result || job.experience.minimumMonths > 12;
    item.append(element('p', job.error || (checked ? experienceMessage(job.experience) : 'Waiting for experience check…'), 'status'));
    if (job.result) {
      const button = element('button', job.result.coverLetter ? 'Open resume and cover letter' : 'Open resume and keyword analysis', 'text-button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(index === selectedJob));
      button.addEventListener('click', () => {
        selectBatchResult(index);
        byId('output-title').focus();
      });
      item.append(button);
    }
    return item;
  }));
}

function selectBatchResult(index) {
  selectedJob = index;
  showResult(batch[index].result);
  setView('preview');
  renderBatch();
}

async function requestApplication(input) {
  if (android) return generateGemini(input, undefined, androidTransport);
  const response = await fetch('./api/tailor', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(55000),
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('The Gemini service is unavailable. Reopen the app and try again.');
  }
  const application = await response.json();
  if (!response.ok) throw new Error(application.error || 'Gemini could not prepare the application.');
  return application;
}

async function runBatch(useAi) {
  if (!base || !jd.value.trim() || aiPending || importing) return;
  const descriptions = splitJobs(jd.value);
  const problem = inputProblem(jd.value, descriptions);
  if (problem || !descriptions.length) {
    status('action-status', problem || 'Add a job description before tailoring.', true);
    return;
  }
  const jobs = descriptions.map(description => ({ jd: description, experience: localExperience(description) }));
  if (useAi && android && jobs.some(job => !(job.experience.minimumMonths > 12)) && !android.hasGeminiKey()) {
    android.configureGemini();
    status('action-status', 'Set your Gemini key once, then select Tailor with Gemini.');
    return;
  }
  const version = ++generation;
  const source = base.source;
  batch = jobs;
  selectedJob = -1;
  aiPending = true;
  updateControls();
  status('history-save-status');
  renderBatch();
  try {
    for (const [index, job] of batch.entries()) {
      if (version !== generation) return;
      if (job.experience.minimumMonths > 12) continue;
      status('action-status', 'Checking JD ' + (index + 1) + ' of ' + descriptions.length + '…');
      try {
        const ranked = tailorResume(source, job.jd);
        if (useAi) {
          const application = await requestApplication({ jd: job.jd, ...aiEvidence(ranked) });
          if (version !== generation) return;
          job.experience = application.experience?.minimumMonths === null || !application.experience
            ? job.experience : application.experience;
          if (application.skipped || job.experience.minimumMonths > 12) { renderBatch(); continue; }
          if (!Array.isArray(application.coverLetter) || !application.coverLetter.length) {
            throw new Error('The cover letter is missing. Refresh the app and try again.');
          }
          const tailored = applyAiEdits(ranked, application.edits);
          const name = previewData(tailored.resume).name;
          const signature = name === 'Resume' ? 'Regards,' : 'Regards,\n' + name;
          const coverLetter = ['Dear Hiring Team,', ...application.coverLetter, signature].join('\n\n');
          job.result = { ...tailored, jd: job.jd, ai: true, coverLetter };
        } else {
          job.result = { ...ranked, jd: job.jd };
        }
        if (selectedJob < 0) selectBatchResult(index);
        else renderBatch();
        try {
          await saveApplication(job.result);
          if (!historyPanel.hidden) renderHistory();
        } catch {
          if (version === generation) status('history-save-status', 'A result could not be saved to History on this device.', true);
        }
      } catch (error) {
        if (version !== generation) return;
        job.error = error.message || 'Could not prepare this application.';
        renderBatch();
      }
    }
    if (version !== generation) return;
    const ready = batch.filter(job => job.result).length;
    const skipped = batch.filter(job => job.experience.minimumMonths > 12).length;
    const failed = batch.filter(job => job.error).length;
    status('action-status', ready + ' ready · ' + skipped + ' skipped' + (failed ? ' · ' + failed + ' failed' : ''), Boolean(failed));
  } finally {
    aiPending = false;
    updateControls();
  }
}

byId('tailor').addEventListener('click', () => runBatch(false));
byId('tailor-ai').addEventListener('click', () => runBatch(true));

byId('edit-template').addEventListener('click', event => {
  const editor = byId('template-editor');
  editor.hidden = !editor.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!editor.hidden));
  event.currentTarget.textContent = editor.hidden ? 'Edit template' : 'Close editor';
  if (!editor.hidden) draft.focus();
});

byId('tex-file').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 1024 * 1024) throw new Error('Choose a .tex file under 1 MB.');
    draft.value = await file.text();
    status('template-status', 'Loaded ' + file.name + '. Select “Use this template” to save it.');
  } catch (error) {
    status('template-status', error.message, true);
  }
});

byId('save-template').addEventListener('click', () => {
  try {
    const value = draft.value.trim().replace(/^\x60{3}(?:latex|tex)?\s*|\s*\x60{3}$/gi, '');
    if (value.length > 1024 * 1024) throw new Error('The LaTeX template is too long.');
    setBase(value, 'Custom resume · LaTeX');
    status('template-status', storeTemplate(base) ? 'Template saved in this browser.' : 'Template is active for this session.');
  } catch (error) {
    status('template-status', error.message, true);
  }
});

function useDefaultTemplate() {
  setBase(defaultSource, previewData(parseResume(defaultSource)).name + ' · Default LaTeX');
}

byId('reset-template').addEventListener('click', () => {
  if (!defaultSource) return;
  useDefaultTemplate();
  status('template-status', storeTemplate(null) ? 'Default template restored.' : 'Default template restored for this session.');
});

byId('show-preview').addEventListener('click', () => setView('preview'));
byId('show-latex').addEventListener('click', () => setView('latex'));
byId('show-cover-letter').addEventListener('click', () => setView('cover-letter'));
byId('copy').addEventListener('click', async () => {
  if (!current) return;
  const letter = activeView === 'cover-letter';
  const source = letter ? current.coverLetter : current.latex;
  const label = letter ? 'Cover letter' : 'LaTeX';
  try {
    if (android) android.copy(source);
    else await navigator.clipboard.writeText(source);
    status('output-status', label + ' copied.');
  } catch {
    if (!letter) setView('latex');
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(letter ? byId('cover-letter-text') : latexView);
    selection.removeAllRanges();
    selection.addRange(range);
    status('output-status', label + ' selected. Press Ctrl+C or Command+C to copy.');
  }
});

function downloadText(name, source, type, label) {
  if (android) { android.save(name, source); return; }
  const url = URL.createObjectURL(new Blob([source], { type }));
  const link = element('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status('output-status', label + ' downloaded.');
}

byId('download').addEventListener('click', () => {
  if (!current) return;
  const name = current.jd !== undefined ? 'tailored-resume.tex' : 'base-resume.tex';
  downloadText(name, current.latex, 'application/x-tex;charset=utf-8', 'LaTeX');
});

byId('download-cover-letter').addEventListener('click', () => {
  if (current?.coverLetter) downloadText('cover-letter.txt', current.coverLetter, 'text/plain;charset=utf-8', 'Cover letter');
});

byId('print').addEventListener('click', () => { setView('preview'); if (android) android.print('Tailored Resume'); else window.print(); });
byId('print-cover-letter').addEventListener('click', () => { if (android) android.print('Cover Letter'); else window.print(); });

async function initialize() {
  const bundled = byId('bundled-template');
  if (bundled) {
    defaultSource = JSON.parse(bundled.textContent);
  } else {
    const response = await fetch('./default-resume.tex');
    if (!response.ok) throw new Error('Could not load the default template. You can load a .tex file in the editor.');
    defaultSource = await response.text();
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.source && saved?.name) {
      setBase(saved.source, saved.name);
      return;
    }
  } catch {
    // The default is available even if local storage is blocked or the saved source is invalid.
  }
  useDefaultTemplate();
}

initialize().catch(error => status('template-status', error.message, true));
