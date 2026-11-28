import { describe, expect, it } from 'vitest';
import { launchHeadlessChromium } from '../src/automation/browser.js';
import { extractFormFields } from '../src/automation/universal-filler.js';

describe('Universal Form Extractor', () => {
  it('extracts labels, inputs, selects, textareas, and file inputs from a Turkish/English form', async () => {
    const browser = await launchHeadlessChromium(true);
    try {
      const page = await browser.newPage();
      await page.setContent(`
        <!DOCTYPE html>
        <html>
          <head><title>Kariyer Başvuru Formu</title></head>
          <body>
            <form>
              <label for="fullname">Ad Soyad</label>
              <input id="fullname" name="full_name" type="text" required />

              <label for="email">E-posta</label>
              <input id="email" name="email" type="email" placeholder="ornek@mail.com" />

              <label for="work_mode">Çalışma Şekli</label>
              <select id="work_mode" name="work_mode">
                <option value="remote">Uzaktan</option>
                <option value="hybrid">Hibrit</option>
              </select>

              <label for="why">Neden bizimle çalışmak istiyorsunuz?</label>
              <textarea id="why" name="motivation"></textarea>

              <label for="cv">Özgeçmiş Yükle</label>
              <input id="cv" name="resume" type="file" />
            </form>
          </body>
        </html>
      `);

      const extracted = await extractFormFields(page);
      expect(extracted.pageTitle).toBe('Kariyer Başvuru Formu');
      expect(extracted.fields).toHaveLength(5);

      const fullName = extracted.fields.find((f) => f.name === 'full_name');
      expect(fullName?.label).toBe('Ad Soyad');
      expect(fullName?.required).toBe(true);

      const workMode = extracted.fields.find((f) => f.name === 'work_mode');
      expect(workMode?.options).toEqual(['Uzaktan', 'Hibrit']);

      const fileField = extracted.fields.find((f) => f.type === 'file');
      expect(fileField?.name).toBe('resume');
    } finally {
      await browser.close();
    }
  });
});
