# Dynamic Resume

Run the app locally with Node.js:

```powershell
node .\dynamic-resume\serve.mjs
```

Open [Dynamic Resume locally](http://127.0.0.1:4176). The server automatically reads the parent workspace's `GEMINI_API_KEY` from `.env` at startup. PDF, DOCX, and image readers load on demand from a CDN and process file contents on your device. Scanned PDFs and images use English OCR. For unsupported documents, open the file and paste the job description.

Use **Edit template** to load or paste a complete LaTeX document. For the best automatic tailoring and preview, keep the supplied template's section headings and resume commands. The custom template is stored in the current browser.

Keyword coverage measures the share of detected JD terms supported by the resume. The app preserves the section order, macros, typography commands, and existing bold phrases in the LaTeX template. Compile **Download .tex** for the original layout, or use **Print / Save PDF** for a PDF of the browser preview.

Paste up to 10 job descriptions separated by a line containing three hyphens, or upload multiple JD files. Each job is screened individually. Any stated candidate experience figure above 12 months skips the job, including typical and preferred figures and the high end of a range. Fresher roles and jobs with no numeric experience expectation can proceed. Job results pair each eligible JD with its own resume and cover letter.

Paste a public HTTPS posting link to import its job details into the editor. The importer prefers structured job listings and falls back to visible posting text. For pages behind a sign-in, a browser challenge, or a JavaScript shell, open the posting and copy its text.

The editor preserves pasted text and reports its length. Tailoring accepts up to 500,000 characters per JD and 2,000,000 characters per batch, with an explicit message above either limit.

## Vercel

Enable Vercel Authentication and set `DRESUME_PROTECTED_HOST` to a stable alias covered by Deployment Protection. The app redirects home page visits on the public production domain to that alias and serves private routes only there. Configure `GEMINI_API_KEY` and optionally `DRESUME_TEMPLATE_BASE64` as sensitive production environment variables. Set the template variable to the Base64 encoding of your LaTeX file to use it as the default for signed-in visitors.

**Tailor with Gemini** sends the job description, skills, and editable resume entries to Gemini to produce one tailored resume and one matching cover letter. Open the **Cover letter** tab to copy the letter, download it as text, or print it to PDF. Review both documents before applying. The private hosted app gets its key from the Sites secret `GEMINI_API_KEY`. **Use keyword matching** works without a key and produces a resume.

The Android APK bundles the web interface and sends Gemini requests directly to Google. Enter a key once in **Gemini settings**. The app encrypts it with Android Keystore and reuses it across launches. Build from the workspace root using PowerShell 7 and the Android SDK with platform 36 and build tools 36.1.0.

Click **Dynamic Resume** to open **History**. Generated resumes and their cover letters are stored in the browser or Android app on the current device and can be reopened without generating a new result.

    pwsh -File .\dynamic-resume\android\build.ps1
