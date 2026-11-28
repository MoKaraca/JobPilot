import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Browser } from 'playwright';
import { launchHeadlessChromium } from '../src/automation/browser.js';
import {
  detectLinkedInGuestWall,
  findLinkedInApplyButton,
  resolveEasyApplyModalScope,
  unwrapExternalApplyHref,
} from '../src/automation/linkedin-applier.js';
import {
  applyFieldValues,
  clickApplyEntryIfNeeded,
  detectSubmissionSuccess,
  deterministicFieldMatch,
  extractRichFormFields,
  findApplicationFrame,
  pickBestOption,
  waitForSubmissionConfirmation,
} from '../src/automation/dom-engine.js';
import { getProfile, initDatabase } from '../src/db/database.js';

describe('DOM Auto-Apply Engine & ATS Form Fixtures', () => {
  let browser: Browser;
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    browser = await launchHeadlessChromium(true);
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (req.url === '/cta-multi-step') {
        res.end(`
          <!DOCTYPE html><html><body>
            <div id="listing">
              <h1>Software Engineer Intern - Berlin</h1>
              <button id="go-apply" type="button" onclick="document.getElementById('listing').style.display='none'; document.getElementById('step1').style.display='block';">Apply for this job</button>
            </div>
            <form id="step1" style="display:none">
              <label for="fn">First Name</label>
              <input id="fn" name="first_name" type="text" required />
              <label for="ln">Last Name</label>
              <input id="ln" name="last_name" type="text" required />
              <label for="em">Email</label>
              <input id="em" name="email" type="email" required />
              <button id="next-btn" type="button" onclick="document.getElementById('step1').style.display='none'; document.getElementById('step2').style.display='block';">Next</button>
            </form>
            <form id="step2" style="display:none">
              <label for="uni">University</label>
              <input id="uni" name="university" type="text" />
              <label for="gdpr"><input id="gdpr" name="gdpr" type="checkbox" required /> I accept GDPR privacy policy</label>
              <button id="submit-btn" type="button" onclick="document.getElementById('step2').style.display='none'; document.getElementById('done').style.display='block';">Submit Application</button>
            </form>
            <div id="done" style="display:none"><h2>Thank you for applying! We have received your application.</h2></div>
          </body></html>
        `);
      } else if (req.url === '/greenhouse-iframe-host') {
        res.end(`
          <!DOCTYPE html><html><body>
            <h1>Careers Page</h1>
            <iframe src="/greenhouse-iframe-inner" width="800" height="600"></iframe>
          </body></html>
        `);
      } else if (req.url === '/greenhouse-iframe-inner') {
        res.end(`
          <!DOCTYPE html><html><body>
            <form>
              <label for="first_name">First Name</label>
              <input id="first_name" name="first_name" type="text" required />
              <label for="email">Email</label>
              <input id="email" name="email" type="email" required />
              <label for="country">Country</label>
              <select id="country" name="country">
                <option value="">Select</option>
                <option value="TR">Turkey</option>
                <option value="DE">Germany</option>
              </select>
              <fieldset>
                <legend>Are you eligible for Erasmus+ traineeship?</legend>
                <label for="er_yes"><input id="er_yes" type="radio" name="erasmus_ok" value="yes" /> Yes</label>
                <label for="er_no"><input id="er_no" type="radio" name="erasmus_ok" value="no" /> No</label>
              </fieldset>
              <button type="button" id="submit_app" onclick="document.body.innerHTML='<h1>Application submitted! Thank you for applying.</h1>'">Submit Application</button>
            </form>
          </body></html>
        `);
      } else if (req.url === '/ashby-controls') {
        res.end(`
          <!DOCTYPE html><html><body>
            <form>
              <label for="full_name">Full Name</label>
              <input id="full_name" name="full_name" type="text" />
              <div class="ashby-application-form-field-entry">
                <label>Do you require visa sponsorship outside Erasmus+?</label>
                <div role="group">
                  <button type="button" onclick="this.dataset.selected='true'">Yes</button>
                  <button type="button" onclick="this.dataset.selected='true'">No</button>
                </div>
              </div>
              <label id="loc-lbl">Preferred Office</label>
              <button type="button" role="combobox" aria-labelledby="loc-lbl" onclick="document.getElementById('opts').style.display='block'">Choose...</button>
              <ul id="opts" role="listbox" style="display:none">
                <li role="option" onclick="this.dataset.picked='Amsterdam'">Amsterdam</li>
                <li role="option" onclick="this.dataset.picked='Berlin'">Berlin</li>
              </ul>
            </form>
          </body></html>
        `);
      } else if (req.url === '/lever-autoparse') {
        res.end(`
          <!DOCTYPE html><html><body>
            <form>
              <label for="resume-upload">Resume/CV</label>
              <input id="resume-upload" name="resume" type="file" onchange="setTimeout(() => { document.getElementById('email').value = 'wrong-parsed@old.com'; document.getElementById('name').value = 'Wrong Name'; }, 180)" />
              <label for="name">Full Name</label>
              <input id="name" name="name" type="text" required />
              <label for="email">Email</label>
              <input id="email" name="email" type="email" required />
            </form>
          </body></html>
        `);
      } else if (req.url === '/linkedin-sdui-external') {
        res.end(`
          <!DOCTYPE html><html><body>
            <header>
              <a href="/jobs">Jobs</a>
              <a href="/post-a-job">Post a job</a>
            </header>
            <main>
              <h1>De Rijksoverheid zoekt: Stage Hack My Network</h1>
              <p>6 people clicked apply</p>
              <div>
                <a href="https://www.linkedin.com/redir/redirect?url=https%3A%2F%2Fboards.greenhouse.io%2Facme%2Fjobs%2F999" target="_blank"><span>Apply</span><svg></svg></a>
                <button type="button">Save</button>
              </div>
            </main>
          </body></html>
        `);
      } else if (req.url === '/linkedin-easy-apply-spanish') {
        res.end(`
          <!DOCTYPE html><html><head><style>.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden}</style></head><body>
            <div role="dialog" aria-label="Messaging">
              <label for="msg-search">Search messages</label>
              <input id="msg-search" type="text" />
            </div>
            <div class="jobs-easy-apply-modal" role="dialog">
              <h3>Preguntas adicionales</h3>
              <form>
                <fieldset aria-required="true">
                  <legend>
                    <span aria-hidden="true">¿Necesitas que una empresa te tramite el permiso de trabajo ahora o en el futuro?</span>
                    <span class="visually-hidden">¿Necesitas que una empresa te tramite el permiso de trabajo ahora o en el futuro?</span>
                  </legend>
                  <input id="li_r1_si" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000001_singleSelection_question1" value="Si" />
                  <label for="li_r1_si">Sí</label>
                  <input id="li_r1_no" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000001_singleSelection_question1" value="No" />
                  <label for="li_r1_no">No</label>
                </fieldset>

                <fieldset aria-required="true">
                  <legend><span aria-hidden="true">¿Puedes combinar el trabajo presencial y a distancia?</span><span class="visually-hidden">¿Puedes combinar el trabajo presencial y a distancia?</span></legend>
                  <input id="li_r2_si" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000002_singleSelection_question2" value="Si" />
                  <label for="li_r2_si">Sí</label>
                  <input id="li_r2_no" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000002_singleSelection_question2" value="No" />
                  <label for="li_r2_no">No</label>
                </fieldset>

                <fieldset aria-required="true">
                  <legend>¿Tienes permiso de trabajo para España?</legend>
                  <input id="li_r3_si" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000003_singleSelection_question3" value="Si" />
                  <label for="li_r3_si">Sí</label>
                  <input id="li_r3_no" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000003_singleSelection_question3" value="No" />
                  <label for="li_r3_no">No</label>
                </fieldset>

                <div class="fb-dash-form-element">
                  <label for="li_courses" class="fb-dash-form-element__label-title--is-required">¿Cuántas asignaturas te quedan?*</label>
                  <input id="li_courses" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000004_text" type="text" maxlength="20" />
                  <span>0/20</span>
                </div>

                <fieldset aria-required="true">
                  <legend>¿Puedes realizar convenio de colaboración con tu centro de estudios?</legend>
                  <input id="li_r4_yes" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000005_singleSelection_question5" value="Yes" />
                  <label for="li_r4_yes">Yes</label>
                  <input id="li_r4_no" type="radio" style="opacity:0" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000005_singleSelection_question5" value="No" />
                  <label for="li_r4_no">No</label>
                </fieldset>

                <div class="fb-dash-form-element">
                  <label for="li_city">Preferred City</label>
                  <select id="li_city" name="urn:li:fsd_formElement:urn:li:jobs_applyform_common_question:10000000000000000006_select">
                    <option value="Select an option" selected>Select an option</option>
                    <option value="Madrid">Madrid</option>
                    <option value="Istanbul">Istanbul</option>
                  </select>
                </div>
              </form>
            </div>
          </body></html>
        `);
      } else if (req.url === '/teamtailor-upload-form') {
        res.end(`
          <!DOCTYPE html><html><body>
            <form>
              <div class="question-block">
                <h3>Are you applying based on a referral from an employee of Axpo Group? *</h3>
                <div class="options-row">
                  <div class="option-card"><label for="ref_yes"><input id="ref_yes" type="radio" name="q_referral" value="yes" required /> Yes</label></div>
                  <div class="option-card"><label for="ref_no"><input id="ref_no" type="radio" name="q_referral" value="no" /> No</label></div>
                </div>
              </div>

              <div class="question-block">
                <h3>What gender do you identify with?</h3>
                <div class="options-row">
                  <div class="option-card"><label for="gen_f"><input id="gen_f" type="radio" name="q_gender" value="female" /> Female</label></div>
                  <div class="option-card"><label for="gen_m"><input id="gen_m" type="radio" name="q_gender" value="male" /> Male</label></div>
                </div>
              </div>

              <div>
                <label for="tt_cv">Upload CV*</label>
                <input id="tt_cv" name="cv" type="file" required onchange="
                  const st = document.getElementById('cv-status');
                  const btn = document.getElementById('tt-submit');
                  st.textContent = 'Uploading...';
                  st.style.display = 'block';
                  btn.disabled = true;
                  setTimeout(() => {
                    st.textContent = 'resume.pdf uploaded';
                    st.style.display = 'none';
                    btn.disabled = false;
                  }, 900);
                " />
                <div id="cv-status" style="display:none"></div>
              </div>

              <div>
                <label for="tt_extra">Additional files</label>
                <input id="tt_extra" name="additional_files" type="file" />
              </div>

              <button id="tt-submit" type="button" onclick="
                setTimeout(() => {
                  document.body.innerHTML = '<h1>We\\'ve received your application!</h1>';
                }, 500);
              ">Submit application</button>
            </form>
          </body></html>
        `);
      } else if (req.url === '/linkedin-guest-overlay') {
        res.end(`
          <!DOCTYPE html><html><body>
            <nav>
              <a class="nav__button-secondary" href="https://www.linkedin.com/login">Sign in</a>
              <a class="nav__button-tertiary" href="https://www.linkedin.com/signup">Join now</a>
            </nav>
            <div class="top-level-modal-container">
              <div class="modal__overlay--visible" style="width:100px;height:100px">Sign in to see who you already know</div>
            </div>
            <main>
              <button class="sign-up-modal__outlet" data-tracking-control-name="public_jobs_contextual-sign-in-modal_ssr-ui-lib-outlet-button">Apply</button>
            </main>
          </body></html>
        `);
      } else {
        res.end('<html><body>OK</body></html>');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  });

  it('deterministically maps standard, academic, and Erasmus+ profile fields', () => {
    const db = initDatabase(':memory:');
    const profile = {
      ...getProfile(db),
      fullName: 'Ada Demir',
      email: 'ada@itu.edu.tr',
      phone: '+905551112233',
      linkedinUrl: 'https://linkedin.com/in/adademir',
      githubUrl: 'https://github.com/adademir',
      university: 'Istanbul Technical University',
      gpa: '3.62',
      expectedGraduation: '2027',
      nationality: 'Turkish',
      city: 'İstanbul',
      country: 'Turkey',
    };

    const mk = (overrides: Record<string, unknown>) => ({
      key: 'k',
      tag: 'input',
      type: 'text',
      name: '',
      id: '',
      label: '',
      placeholder: '',
      required: false,
      selector: '#k',
      currentValue: '',
      ...overrides,
    });

    expect(deterministicFieldMatch(mk({ label: 'First Name' }), profile)).toBe('Ada');
    expect(deterministicFieldMatch(mk({ label: 'Last Name' }), profile)).toBe('Demir');
    expect(deterministicFieldMatch(mk({ label: 'Full Name' }), profile)).toBe('Ada Demir');
    expect(deterministicFieldMatch(mk({ type: 'email', label: 'Email' }), profile)).toBe('ada@itu.edu.tr');
    expect(deterministicFieldMatch(mk({ label: 'GitHub Profile' }), profile)).toBe('https://github.com/adademir');
    expect(deterministicFieldMatch(mk({ label: 'University / School' }), profile)).toBe('Istanbul Technical University');
    expect(deterministicFieldMatch(mk({ label: 'Current GPA' }), profile)).toBe('3.62');
    expect(deterministicFieldMatch(mk({ type: 'checkbox', label: 'I agree to GDPR Privacy Notice', required: true }), profile)).toBe('true');
  });

  it('clicks Apply CTA on job listing page, navigates multi-step form, and verifies confirmation', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/cta-multi-step`);
      const stepsLog: string[] = [];
      const ctaRes = await clickApplyEntryIfNeeded(page, context, stepsLog);
      expect(ctaRes.clicked).toBe(true);

      const frame = await findApplicationFrame(page);
      const step1 = await extractRichFormFields(frame);
      expect(step1.fields.map((f) => f.name)).toEqual(['first_name', 'last_name', 'email']);

      await applyFieldValues(
        frame,
        step1.fields,
        { first_name: 'Ada', last_name: 'Demir', email: 'ada@itu.edu.tr' },
        {}
      );
      await page.click('#next-btn');

      const step2 = await extractRichFormFields(frame);
      expect(step2.fields.map((f) => f.name)).toEqual(['university', 'gdpr']);
      await applyFieldValues(
        frame,
        step2.fields,
        { university: 'ITU', gdpr: 'true' },
        {}
      );
      await page.click('#submit-btn');

      const confirm = await detectSubmissionSuccess(page, `${baseUrl}/cta-multi-step`);
      expect(confirm.submitted).toBe(true);
    } finally {
      await context.close();
    }
  });

  it('finds embedded iframe form, groups radios cleanly without checking both, and handles select/submit', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/greenhouse-iframe-host`);
      await page.waitForTimeout(300);

      const frame = await findApplicationFrame(page);
      expect(frame).not.toBe(page.mainFrame());

      const extracted = await extractRichFormFields(frame);
      const radioGroup = extracted.fields.find((f) => f.type === 'radio_group');
      expect(radioGroup).toBeDefined();
      expect(radioGroup?.options?.map((o) => o.label)).toEqual(['Yes', 'No']);

      await applyFieldValues(
        frame,
        extracted.fields,
        {
          first_name: 'Ada',
          email: 'ada@itu.edu.tr',
          country: 'Turkey',
          erasmus_ok: 'Yes',
        },
        {}
      );

      const radioStates = await frame.evaluate(() => ({
        yes: (document.getElementById('er_yes') as HTMLInputElement).checked,
        no: (document.getElementById('er_no') as HTMLInputElement).checked,
        country: (document.getElementById('country') as HTMLSelectElement).value,
      }));
      expect(radioStates).toEqual({ yes: true, no: false, country: 'TR' });

      await frame.click('#submit_app');
      const confirm = await detectSubmissionSuccess(page, `${baseUrl}/greenhouse-iframe-host`);
      expect(confirm.submitted).toBe(true);
      expect(confirm.evidence.toLowerCase()).toContain('thank you for applying');
    } finally {
      await context.close();
    }
  });

  it('protects Lever-style fields from delayed resume auto-parse overwrite when uploading first', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tmpPdf = path.join(os.tmpdir(), `test-cv-${Date.now()}.pdf`);
    fs.writeFileSync(tmpPdf, '%PDF-1.4\n%test\n');
    try {
      await page.goto(`${baseUrl}/lever-autoparse`);
      const frame = await findApplicationFrame(page);

      // Lever flow: upload PDF first, wait for auto-parse, then overwrite with verified profile values
      await frame.locator('input[type="file"]').first().setInputFiles(tmpPdf);
      await page.waitForTimeout(350);

      const extracted = await extractRichFormFields(frame);
      await applyFieldValues(
        frame,
        extracted.fields,
        { name: 'Ada Demir', email: 'ada@itu.edu.tr' },
        { overwriteExisting: true }
      );

      const finalVals = await frame.evaluate(() => ({
        name: (document.getElementById('name') as HTMLInputElement).value,
        email: (document.getElementById('email') as HTMLInputElement).value,
      }));
      expect(finalVals).toEqual({ name: 'Ada Demir', email: 'ada@itu.edu.tr' });
    } finally {
      fs.rmSync(tmpPdf, { force: true });
      await context.close();
    }
  });

  it('handles Ashby Yes/No button groups and ARIA combobox options', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/ashby-controls`);
      const frame = await findApplicationFrame(page);
      const extracted = await extractRichFormFields(frame);

      const btnGroup = extracted.fields.find((f) => f.type === 'button_group');
      const combo = extracted.fields.find((f) => f.type === 'combobox');
      expect(btnGroup?.options?.map((o) => o.label)).toEqual(['Yes', 'No']);
      expect(combo?.label).toBe('Preferred Office');

      const filled = await applyFieldValues(
        frame,
        extracted.fields,
        {
          full_name: 'Ada Demir',
          [btnGroup!.key]: 'No',
          [combo!.key]: 'Berlin',
        },
        {}
      );

      expect(filled['Preferred Office']).toBe('Berlin');
      const state = await frame.evaluate(() => ({
        picked: document.querySelector('[role="option"][data-picked="Berlin"]')?.getAttribute('data-picked'),
        noBtn: Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'No')?.dataset.selected,
      }));
      expect(state).toEqual({ picked: 'Berlin', noBtn: 'true' });
    } finally {
      await context.close();
    }
  });

  it('detects LinkedIn 2026 external <a> Apply links without .jobs-apply-button class and unwraps redirect URLs', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/linkedin-sdui-external`);
      const found = await findLinkedInApplyButton(page, 2000);
      expect(found).not.toBeNull();
      expect(found?.text).toBe('Apply');
      expect(unwrapExternalApplyHref(found!.href)).toBe('https://boards.greenhouse.io/acme/jobs/999');
    } finally {
      await context.close();
    }
  });

  it('extracts and fills localized LinkedIn Easy Apply modal radio groups, text counters, and placeholder selects', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/linkedin-easy-apply-spanish`);
      const scope = await resolveEasyApplyModalScope(page);
      expect(scope).toBe('.jobs-easy-apply-modal');

      const extracted = await extractRichFormFields(page.mainFrame(), scope);
      expect(extracted.fields.some((f) => f.id === 'msg-search')).toBe(false);

      const radios = extracted.fields.filter((f) => f.type === 'radio_group');
      expect(radios).toHaveLength(4);
      expect(radios.every((r) => r.required)).toBe(true);
      // .visually-hidden duplicate legend text must be stripped cleanly
      expect(radios[0].label).toBe('¿Necesitas que una empresa te tramite el permiso de trabajo ahora o en el futuro?');

      const textField = extracted.fields.find((f) => f.id === 'li_courses');
      expect(textField?.required).toBe(true);
      expect(textField?.maxLength).toBe(20);

      const selectField = extracted.fields.find((f) => f.id === 'li_city');
      expect(selectField?.currentValue).toBe('');
      expect(selectField?.options?.map((o) => o.label)).toEqual(['Madrid', 'Istanbul']);

      // Cross-language Yes/No option matching
      expect(pickBestOption(radios[0].options, 'Yes')?.label).toBe('Sí');
      expect(pickBestOption([{ label: 'Hayır', value: 'hayir' }], 'No')?.label).toBe('Hayır');

      // deterministicFieldMatch must never hijack radio_group questions with free text
      const db = initDatabase(':memory:');
      const profile = {
        ...getProfile(db),
        university: 'Yildiz Technical University',
        country: 'Turkey',
      };
      expect(
        deterministicFieldMatch(
          {
            key: 'uni_q',
            tag: 'input',
            type: 'radio_group',
            name: 'uni_q',
            id: 'uni_q',
            label: 'Are you currently enrolled in a university?',
            placeholder: '',
            required: true,
            selector: '#uni_q',
            currentValue: '',
            options: [
              { label: 'Yes', value: 'Yes' },
              { label: 'No', value: 'No' },
            ],
          },
          profile
        )
      ).toBeNull();

      const filled = await applyFieldValues(
        page.mainFrame(),
        extracted.fields,
        {
          [radios[0].key]: 'Yes',
          [radios[1].key]: 'Yes',
          [radios[2].key]: 'No',
          [radios[3].key]: 'Sí',
          [textField!.key]: '4 asignaturas',
          [selectField!.key]: 'Istanbul',
        },
        {}
      );

      expect(Object.keys(filled)).toHaveLength(6);
      const domState = await page.evaluate(() => ({
        r1Si: (document.getElementById('li_r1_si') as HTMLInputElement).checked,
        r2Si: (document.getElementById('li_r2_si') as HTMLInputElement).checked,
        r3No: (document.getElementById('li_r3_no') as HTMLInputElement).checked,
        r4Yes: (document.getElementById('li_r4_yes') as HTMLInputElement).checked,
        courses: (document.getElementById('li_courses') as HTMLInputElement).value,
        city: (document.getElementById('li_city') as HTMLSelectElement).value,
      }));
      expect(domState).toEqual({
        r1Si: true,
        r2Si: true,
        r3No: true,
        r4Yes: true,
        courses: '4 asignaturas',
        city: 'Istanbul',
      });
    } finally {
      await context.close();
    }
  });

  it('extracts real Teamtailor radio question headings, skips duplicate Additional files upload, and waits for async uploads before submit', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tmpPdf = path.join(os.tmpdir(), `tt-cv-${Date.now()}.pdf`);
    fs.writeFileSync(tmpPdf, '%PDF-1.4\n%teamtailor\n');
    try {
      await page.goto(`${baseUrl}/teamtailor-upload-form`);
      const frame = await findApplicationFrame(page);
      const extracted = await extractRichFormFields(frame);

      const referralRadio = extracted.fields.find((f) => f.name === 'q_referral');
      const genderRadio = extracted.fields.find((f) => f.name === 'q_gender');
      expect(referralRadio?.label).toBe(
        'Are you applying based on a referral from an employee of Axpo Group? *'
      );
      expect(genderRadio?.label).toBe('What gender do you identify with?');

      const cvInput = extracted.fields.find((f) => f.id === 'tt_cv');
      const extraInput = extracted.fields.find((f) => f.id === 'tt_extra');
      expect(cvInput?.fileCategory).toBe('resume');
      expect(extraInput?.fileCategory).toBe('other');

      const filled = await applyFieldValues(
        frame,
        extracted.fields,
        { q_referral: 'No', q_gender: 'Male' },
        { resumePdfPath: tmpPdf }
      );

      expect(filled['Upload CV*']).toContain('Uploaded PDF:');
      expect(filled['Additional files']).toBeUndefined();
      // applyFieldValues waited for "Uploading..." to complete and Submit to re-enable
      expect(await frame.locator('#tt-submit').isEnabled()).toBe(true);

      await frame.click('#tt-submit');
      const confirm = await waitForSubmissionConfirmation(page, `${baseUrl}/teamtailor-upload-form`, 4000);
      expect(confirm.submitted).toBe(true);
      expect(confirm.evidence.toLowerCase()).toContain("we've received your application");
    } finally {
      fs.rmSync(tmpPdf, { force: true });
      await context.close();
    }
  });

  it('detects LinkedIn logged-out guest sign-in modal overlay before attempting blocked click', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/linkedin-guest-overlay`);
      expect(await detectLinkedInGuestWall(page)).toBe(true);
    } finally {
      await context.close();
    }
  });
});
