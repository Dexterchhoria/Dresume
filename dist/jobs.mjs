export const maxJobs = 10;
export const jobSeparator = '\n\n---\n\n';
export const maxJobCharacters = 500000;
export const maxBatchCharacters = 2000000;
export const maxPageBytes = 4 * 1024 * 1024;

export function splitJobs(input) {
  return input.split(/^[ \t]*---[ \t]*\r?$|(?=^[ \t]*(?:#{1,6}[ \t]+)?JD[ \t]*#?\d+[ \t]*[:.)-])/gim)
    .map(job => job.trim()).filter(Boolean);
}

export function jobTitle(job) {
  const line = job.split(/\r?\n/).map(value => value.replace(/^\s*#+\s*/, '').trim()).find(value =>
    value && !/^skip to (?:main )?content$/i.test(value)) || 'Job description';
  return line.length > 100 ? line.slice(0, 97) + '…' : line;
}

const number = String.raw`(?:\d+(?:\.\d+)?|zero|one(?: and a half)?|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
const duration = new RegExp(String.raw`\b(${number})(?:\s*(?:[-–—]|to)\s*(${number}))?\s*(?:\+|or more|plus)?[\s-]*(years?|yrs?|months?|mos?)\b`, 'gi');
const words = 'zero one two three four five six seven eight nine ten eleven twelve'.split(' ');
const experienceCue = /\b(?:experience|exp\.?|minimum|min\.?|at least|typically|usually|generally|preferred|required|more than|greater than|over)\b/i;

export function localExperience(job) {
  let minimumMonths = null;
  let evidence = '';
  // PDF and webpage extractors can wrap a duration mid-phrase.
  const joined = job.replace(/(\S)[ \t]*\r?\n[ \t]*(?=(?:years?|yrs?|months?|mos?)\b)/gi, '$1 ');
  for (const line of joined.split(/\r?\n/)) {
    for (const statement of line.split(/;\s*|\.(?=\s|$)/)) {
      const clause = statement.trim();
      if (!clause || /\b(?:not required|no experience required)\b/i.test(clause)) continue;
      if (/\b(?:our company|we have|company has|founded|anniversary|contract duration|fixed.term contract)\b/i.test(clause)) continue;
      for (const match of clause.matchAll(duration)) {
        const before = clause.slice(0, match.index);
        const after = clause.slice(match.index + match[0].length);
        if (!experienceCue.test(clause) && !/^\s*[-*•]?\s*$/.test(before)) continue;
        if (/^\s*(?:(?:of|long)\s+)?(?:contract|program|term|training|degree|internship duration|age|warranty)\b/i.test(after) ||
            /\b(?:contract|program|training|warranty|benefits?)\s*(?:lasts|for|of|:)?\s*$/i.test(before)) continue;
        const raw = (match[2] ?? match[1]).toLowerCase();
        const value = raw === 'one and a half' ? 1.5 : /^\d/.test(raw) ? Number(raw) : words.indexOf(raw);
        const months = value * (/^y/i.test(match[3]) ? 12 : 1);
        const strictFloor = /\b(?:more than|greater than|over)\s*$/i.test(before) && months === 12 ? 12.01 : months;
        if (minimumMonths === null || strictFloor > minimumMonths) { minimumMonths = strictFloor; evidence = clause.trim(); }
      }
    }
  }
  return { minimumMonths, evidence };
}

export function experienceMessage({ minimumMonths, evidence }) {
  if (minimumMonths === null) return 'No numeric experience expectation found.';
  const duration = minimumMonths === 12.01 ? 'more than 1 year' : minimumMonths % 12 === 0
    ? minimumMonths / 12 + (minimumMonths === 12 ? ' year' : ' years')
    : minimumMonths + (minimumMonths === 1 ? ' month' : ' months');
  if (minimumMonths > 12) {
    return 'Skipped. This JD states ' + duration + ' of experience, above your 1-year limit.' +
      (evidence ? ' JD: “' + evidence + '”' : '');
  }
  return 'Stated experience: ' + duration + (evidence ? ' · “' + evidence + '”' : '');
}
