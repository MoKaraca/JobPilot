import fs from 'fs';
import { BrowserContext, Frame, Locator, Page } from 'playwright';
import { generateJson, isAiConfigured } from '../brain/ai.js';
import { searchRelevantMemories } from '../brain/memory.js';
import { buildEmployerOutputSystemPrompt, detectEmployerLanguage } from '../brain/persona.js';
import {
  getProfile,
  listMemories,
  listVoiceSamples,
  MissingQuestion,
  UserProfile,
} from '../db/database.js';

export type FileCategory = 'resume' | 'cover_letter' | 'other';

export interface RichOption {
  label: string;
  value: string;
  selector?: string;
  labelSelector?: string;
}

export interface RichFormField {
  key: string;
  tag: string;
  type: string; // text | email | tel | number | textarea | select | checkbox | radio_group | file | combobox | button_group
  name: string;
  id: string;
  label: string;
  placeholder: string;
  required: boolean;
  selector: string;
  currentValue: string;
  isChecked?: boolean;
  fileCategory?: FileCategory;
  options?: RichOption[];
  maxLength?: number;
  inputMode?: string;
}

export async function findApplicationFrame(page: Page): Promise<Frame> {
  const frames = page.frames();
  let bestFrame = page.mainFrame();
  let bestScore = -1;

  for (const frame of frames) {
    try {
      const score = await frame.evaluate(() => {
        const inputs = document.querySelectorAll(
          'input:not([type="hidden"]):not([type="search"]), textarea, select, [role="combobox"]'
        ).length;
        const files = document.querySelectorAll('input[type="file"]').length;
        return inputs + files * 3;
      });
      if (score > bestScore) {
        bestScore = score;
        bestFrame = frame;
      }
    } catch {
      // Cross-origin frame evaluation might fail transiently while loading
    }
  }

  return bestFrame;
}

export async function clickApplyEntryIfNeeded(
  page: Page,
  context: BrowserContext,
  stepsLog: string[]
): Promise<{ clicked: boolean; navigatedUrl?: string }> {
  const frame = await findApplicationFrame(page);
  const existingCount = await frame
    .evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll<HTMLElement>(
          'form input:not([type="hidden"]):not([type="search"]), form textarea, form select, form input[type="file"]'
        )
      );
      return inputs.filter((el) => {
        if (el.getAttribute('type') === 'file') {
          const form = el.closest('form');
          if (!form) return false;
          const fs = window.getComputedStyle(form);
          return fs.display !== 'none' && fs.visibility !== 'hidden';
        }
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }).length;
    })
    .catch(() => 0);

  if (existingCount >= 2) {
    return { clicked: false };
  }

  const ctaSelectors = [
    'a:has-text("Apply for this job")',
    'button:has-text("Apply for this job")',
    'a:has-text("Apply Now")',
    'button:has-text("Apply Now")',
    'button:has-text("I\'m interested")',
    'a:has-text("I\'m interested")',
    'button:has-text("İlana Başvur")',
    'a:has-text("İlana Başvur")',
    'button:has-text("Başvur")',
    'a:has-text("Başvur")',
    'a[href*="/apply"]',
    'a[href*="/application"]',
    'button:has-text("Apply")',
  ];

  for (const sel of ctaSelectors) {
    try {
      const loc = page.locator(`${sel}:visible`).first();
      if ((await loc.count()) === 0) continue;
      const text = ((await loc.textContent()) || '').trim();
      if (/filter|how to apply|alert|save/i.test(text)) continue;

      const popupPromise = context.waitForEvent('page', { timeout: 3500 }).catch(() => null);
      await loc.click({ timeout: 3000 });
      const popup = await popupPromise;

      if (popup) {
        await popup.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
        const popupUrl = popup.url();
        await popup.close();
        stepsLog.push(`Clicked "${text}" -> opened URL: ${popupUrl}`);
        return { clicked: true, navigatedUrl: popupUrl };
      }

      await page.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(1200);
      stepsLog.push(`Clicked Apply CTA: "${text}"`);
      return { clicked: true };
    } catch {
      // Try next CTA selector
    }
  }

  return { clicked: false };
}

export async function extractRichFormFields(
  frame: Frame,
  scopeSelector?: string
): Promise<{
  pageTitle: string;
  pageTextSnippet: string;
  fields: RichFormField[];
}> {
  return frame.evaluate((scopeSel) => {
    const root: ParentNode = scopeSel
      ? document.querySelector(scopeSel) || document
      : document;

    const cleanText = (el: Element | null | undefined): string => {
      if (!el) return '';
      const clone = el.cloneNode(true) as Element;
      clone.querySelectorAll('.visually-hidden, .sr-only').forEach((n) => n.remove());
      const cleaned = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      if (cleaned) return cleaned;
      return (el.textContent || '').replace(/\s+/g, ' ').trim();
    };

    const isPlaceholderOption = (label: string, value: string): boolean => {
      const lbl = label.replace(/\s+/g, ' ').trim().toLowerCase();
      const val = value.trim().toLowerCase();
      if (!lbl && !val) return true;
      if (
        /^(select(\s+an?\s+option)?|choose.*|please\s+select.*|seçiniz|seleccionar.*|elige.*|wählen.*|auswählen.*|choisir.*|sélectionner.*|kies.*|--.*)$/i.test(
          lbl
        )
      ) {
        return true;
      }
      return val === '' && /^(--|select|choose|seç|selec|elige|wähl|chois|kies)/i.test(lbl);
    };

    const isElementVisible = (el: HTMLElement): boolean => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };

    const getLabelForControl = (el: HTMLElement): string => {
      const id = el.getAttribute('id');
      if (id) {
        const lbl =
          root.querySelector(`label[for="${CSS.escape(id)}"]`) ||
          document.querySelector(`label[for="${CSS.escape(id)}"]`);
        const txt = cleanText(lbl);
        if (txt) return txt;
      }
      const parentLabel = el.closest('label');
      const parentTxt = cleanText(parentLabel);
      if (parentTxt) {
        return parentTxt;
      }
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        const txt = labelledBy
          .split(/\s+/)
          .map((ref) => cleanText(document.getElementById(ref)))
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (txt) return txt;
      }
      const ariaLabel = el.getAttribute('aria-label');
      if (ariaLabel?.trim()) return ariaLabel.trim();

      const fieldset = el.closest('fieldset');
      const legendTxt = cleanText(fieldset?.querySelector('legend'));
      if (legendTxt) return legendTxt;

      const container = el.closest(
        '.field, .form-group, .application-question, .fb-dash-form-element, .jobs-easy-apply-form-element, [data-qa], [class*="question"], [class*="field"], li, tr, div'
      );
      if (container) {
        const innerLabel = container.querySelector('label, legend, h3, h4, span, p');
        const innerTxt = cleanText(innerLabel);
        if (innerTxt) {
          return innerTxt.slice(0, 180);
        }
      }
      return '';
    };

    const makeSelector = (el: HTMLElement, counter: number): string => {
      const id = el.getAttribute('id');
      if (id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1) {
        return `#${CSS.escape(id)}`;
      }
      el.setAttribute('data-bot-field', String(counter));
      return `[data-bot-field="${counter}"]`;
    };

    const fields: RichFormField[] = [];
    let counter = 0;

    // 1. Group native radio inputs by name or fieldset
    const radioGroups = new Map<string, HTMLInputElement[]>();
    const allInputs = Array.from(
      root.querySelectorAll<HTMLElement>('input, textarea, select')
    );

    for (const el of allInputs) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || (tag === 'textarea' ? 'textarea' : tag)).toLowerCase();
      if (type === 'radio') {
        const radio = el as HTMLInputElement;
        const labelEl = radio.id
          ? ((root.querySelector(`label[for="${CSS.escape(radio.id)}"]`) ||
              document.querySelector(`label[for="${CSS.escape(radio.id)}"]`)) as HTMLElement | null)
          : (radio.closest('label') as HTMLElement | null);
        if (!isElementVisible(radio) && (!labelEl || !isElementVisible(labelEl))) {
          continue;
        }
        const groupKey = radio.name || `anon_radio_${counter + 1}`;
        const list = radioGroups.get(groupKey) || [];
        list.push(radio);
        radioGroups.set(groupKey, list);
      }
    }

    for (const [groupKey, radios] of radioGroups.entries()) {
      counter++;
      const first = radios[0];
      const optionLabelEls = new Set<Element>();
      const optionTextSet = new Set<string>();

      const options: RichOption[] = radios.map((r, idx) => {
        const optAttr = `r_${counter}_${idx}`;
        r.setAttribute('data-bot-field', optAttr);
        const lbl = r.id
          ? (document.querySelector(`label[for="${CSS.escape(r.id)}"]`) as HTMLElement | null)
          : (r.closest('label') as HTMLElement | null);
        let labelSelector: string | undefined;
        if (lbl) {
          lbl.setAttribute('data-bot-label', optAttr);
          labelSelector = `[data-bot-label="${optAttr}"]`;
          optionLabelEls.add(lbl);
        }
        const optText = cleanText(lbl) || r.value || `Option ${idx + 1}`;
        if (optText) optionTextSet.add(optText.toLowerCase());
        if (r.value) optionTextSet.add(r.value.trim().toLowerCase());
        return {
          label: optText,
          value: r.value || optText,
          selector: `[data-bot-field="${optAttr}"]`,
          labelSelector,
        };
      });

      const isOptionDomNode = (el: Element): boolean => {
        for (const ol of optionLabelEls) {
          if (el === ol || el.contains(ol) || ol.contains(el)) return true;
        }
        return Boolean(el.querySelector('input[type="radio"]'));
      };

      const findQuestionTextInRoot = (scopeEl: Element | null | undefined): string => {
        if (!scopeEl) return '';
        const prioritySelectors = [
          '[data-test-form-builder-radio-button-form-component__title]',
          'legend',
          'h2',
          'h3',
          'h4',
          '[class*="question"]',
          '[class*="title"]',
          '[class*="label"]',
          'label',
          'p',
          'span',
        ];
        for (const sel of prioritySelectors) {
          const candidates = Array.from(scopeEl.querySelectorAll(sel));
          for (const cand of candidates) {
            if (isOptionDomNode(cand)) continue;
            const txt = cleanText(cand);
            if (!txt || txt.length < 2) continue;
            if (optionTextSet.has(txt.toLowerCase())) continue;
            return txt;
          }
        }
        return '';
      };

      let matchedContainer: Element =
        first.closest(
          'fieldset, [role="radiogroup"], .fb-dash-form-element, .jobs-easy-apply-form-element, .application-question, .field, .form-group'
        ) || first;
      let rawQuestionLabel = findQuestionTextInRoot(matchedContainer);

      if (!rawQuestionLabel) {
        let cur: Element | null = first.parentElement;
        for (let depth = 0; depth < 6 && cur; depth++) {
          const tagName = cur.tagName.toLowerCase();
          if (tagName === 'form' || tagName === 'body' || tagName === 'html') break;
          if (cur.querySelectorAll('input[type="radio"]').length > radios.length) break;
          matchedContainer = cur;

          const foundInside = findQuestionTextInRoot(cur);
          if (foundInside) {
            rawQuestionLabel = foundInside;
            break;
          }

          const prev = cur.previousElementSibling;
          if (
            prev &&
            !prev.querySelector('input, select, textarea') &&
            !isOptionDomNode(prev)
          ) {
            const prevTxt = cleanText(prev);
            if (prevTxt && prevTxt.length >= 4 && prevTxt.length < 260 && !optionTextSet.has(prevTxt.toLowerCase())) {
              rawQuestionLabel = prevTxt;
              break;
            }
          }
          cur = cur.parentElement;
        }
      }

      if (!rawQuestionLabel) {
        const fallbackLabel = getLabelForControl(first);
        if (fallbackLabel && !optionTextSet.has(fallbackLabel.toLowerCase())) {
          rawQuestionLabel = fallbackLabel;
        } else {
          rawQuestionLabel = groupKey;
        }
      }
      const questionLabel = rawQuestionLabel.slice(0, 220);

      const fieldsetOrGroup = first.closest('fieldset, [role="radiogroup"]');
      const isRequired =
        radios.some((r) => r.required || r.getAttribute('aria-required') === 'true') ||
        Boolean(
          fieldsetOrGroup &&
            (fieldsetOrGroup.hasAttribute('required') ||
              fieldsetOrGroup.getAttribute('aria-required') === 'true')
        ) ||
        Boolean(
          matchedContainer.querySelector(
            '.fb-dash-form-element__label-title--is-required, [data-test-form-builder-radio-button-form-component__title--is-required]'
          )
        ) ||
        /\*\s*$/.test(questionLabel);

      const checkedRadio = radios.find((r) => r.checked);
      fields.push({
        key: groupKey,
        tag: 'input',
        type: 'radio_group',
        name: groupKey,
        id: first.id || '',
        label: questionLabel,
        placeholder: '',
        required: isRequired,
        selector: options[0]?.selector || '',
        currentValue: checkedRadio ? checkedRadio.value || 'checked' : '',
        options,
      });
    }

    // 1b. ARIA [role="radiogroup"] without native <input type="radio">
    const ariaRadioGroups = Array.from(root.querySelectorAll<HTMLElement>('[role="radiogroup"]'));
    for (const grp of ariaRadioGroups) {
      if (!isElementVisible(grp)) continue;
      if (grp.querySelector('input[type="radio"]')) continue;
      const roleRadios = Array.from(grp.querySelectorAll<HTMLElement>('[role="radio"]')).filter((r) =>
        isElementVisible(r)
      );
      if (roleRadios.length === 0) continue;

      counter++;
      const labelledBy = grp.getAttribute('aria-labelledby');
      const labelledByText = labelledBy
        ? labelledBy
            .split(/\s+/)
            .map((ref) => cleanText(document.getElementById(ref)))
            .filter(Boolean)
            .join(' ')
            .trim()
        : '';
      const questionLabel = (
        labelledByText ||
        grp.getAttribute('aria-label') ||
        cleanText(grp.querySelector('legend, label, p, h3, h4, span')) ||
        `Question ${counter}`
      ).slice(0, 220);

      const options: RichOption[] = roleRadios.map((r, idx) => {
        const optAttr = `ar_${counter}_${idx}`;
        r.setAttribute('data-bot-field', optAttr);
        const optText =
          cleanText(r) || r.getAttribute('aria-label') || r.getAttribute('data-value') || `Option ${idx + 1}`;
        return {
          label: optText,
          value: optText,
          selector: `[data-bot-field="${optAttr}"]`,
        };
      });

      const checkedRole = roleRadios.find((r) => r.getAttribute('aria-checked') === 'true');
      const isRequired =
        grp.hasAttribute('required') ||
        grp.getAttribute('aria-required') === 'true' ||
        roleRadios.some((r) => r.getAttribute('aria-required') === 'true') ||
        /\*\s*$/.test(questionLabel);

      fields.push({
        key: grp.id || `aria_radio_${counter}`,
        tag: grp.tagName.toLowerCase(),
        type: 'radio_group',
        name: grp.getAttribute('name') || grp.id || '',
        id: grp.id || '',
        label: questionLabel,
        placeholder: '',
        required: isRequired,
        selector: options[0]?.selector || '',
        currentValue: checkedRole ? cleanText(checkedRole) || 'checked' : '',
        options,
      });
    }

    // 2. Non-radio input, textarea, select
    for (const el of allInputs) {
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || (tag === 'textarea' ? 'textarea' : tag)).toLowerCase();
      if (['hidden', 'submit', 'button', 'reset', 'image', 'radio', 'search'].includes(type)) {
        continue;
      }

      if (type === 'checkbox') {
        const cb = el as HTMLInputElement;
        const lbl = cb.id
          ? ((root.querySelector(`label[for="${CSS.escape(cb.id)}"]`) ||
              document.querySelector(`label[for="${CSS.escape(cb.id)}"]`)) as HTMLElement | null)
          : (cb.closest('label') as HTMLElement | null);
        if (!isElementVisible(cb) && (!lbl || !isElementVisible(lbl))) continue;
      } else if (type !== 'file' && !isElementVisible(el)) {
        continue;
      }

      counter++;
      const name = el.getAttribute('name') || '';
      const id = el.getAttribute('id') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const label = getLabelForControl(el);
      const container = el.closest(
        '.fb-dash-form-element, .jobs-easy-apply-form-element, .field, .form-group, fieldset, div'
      );
      const formComponentContainer = el.closest(
        '.fb-dash-form-element, .jobs-easy-apply-form-element, fieldset'
      );
      const required =
        el.hasAttribute('required') ||
        el.getAttribute('aria-required') === 'true' ||
        Boolean(formComponentContainer?.querySelector('.fb-dash-form-element__label-title--is-required')) ||
        /\*\s*$/.test(label);
      const selector = makeSelector(el, counter);

      let maxLength: number | undefined;
      const rawMaxLen = Number.parseInt(el.getAttribute('maxlength') || '', 10);
      if (Number.isFinite(rawMaxLen) && rawMaxLen > 0 && rawMaxLen < 100000) {
        maxLength = rawMaxLen;
      } else if (container && (tag === 'input' || tag === 'textarea')) {
        const counterEls = Array.from(container.querySelectorAll('span, small, div, p'));
        for (const cEl of counterEls) {
          const txt = (cEl.textContent || '').trim();
          const m = txt.match(/^\d+\s*\/\s*(\d+)$/);
          if (m) {
            const parsedMax = Number.parseInt(m[1], 10);
            if (Number.isFinite(parsedMax) && parsedMax > 0 && parsedMax < 100000) {
              maxLength = parsedMax;
              break;
            }
          }
        }
      }

      const rawInputMode = (el.getAttribute('inputmode') || '').toLowerCase();
      const numericHint =
        type === 'number' ||
        rawInputMode === 'numeric' ||
        rawInputMode === 'decimal' ||
        /numeric|integer/i.test(`${id} ${name}`);
      const inputMode = numericHint ? 'numeric' : rawInputMode || undefined;

      let options: RichOption[] | undefined;
      let currentValue = '';
      let isChecked: boolean | undefined;
      let fileCategory: FileCategory | undefined;

      if (tag === 'select') {
        const selEl = el as HTMLSelectElement;
        const rawOptions = Array.from(selEl.options);
        options = rawOptions
          .filter((o) => !isPlaceholderOption((o.textContent || '').trim(), o.value))
          .map((o) => ({
            label: (o.textContent || o.value || '').trim(),
            value: o.value,
          }))
          .filter((o) => o.label || o.value);
        const selectedOpt = selEl.selectedIndex >= 0 ? rawOptions[selEl.selectedIndex] : undefined;
        const selLabel = (selectedOpt?.textContent || '').trim();
        const selVal = selEl.value || '';
        currentValue = isPlaceholderOption(selLabel, selVal) ? '' : selVal;
      } else if (type === 'checkbox') {
        isChecked = (el as HTMLInputElement).checked;
        currentValue = isChecked ? 'true' : 'false';
      } else if (type === 'file') {
        const hint = `${label} ${name} ${id}`.toLowerCase();
        if (/cover|motivation|ön\s*yazı|niyet|motivasyon/.test(hint)) {
          fileCategory = 'cover_letter';
        } else if (
          /(additional|other|extra|supporting|portfolio|transcript|certificate|diploma|attachment|ek\s*(belge|dosya))/i.test(
            hint
          ) &&
          !/\b(cv|resume|özgeçmiş|curriculum\s*vitae)\b/i.test(hint)
        ) {
          fileCategory = 'other';
        } else {
          fileCategory = 'resume';
        }
      } else {
        currentValue = (el as HTMLInputElement | HTMLTextAreaElement).value || '';
      }

      fields.push({
        key: name || id || `field_${counter}`,
        tag,
        type,
        name,
        id,
        label,
        placeholder,
        required,
        selector,
        currentValue,
        isChecked,
        fileCategory,
        options,
        ...(maxLength !== undefined ? { maxLength } : {}),
        ...(inputMode !== undefined ? { inputMode } : {}),
      });
    }

    // 3. Custom ARIA comboboxes / React-Select not already backed by a captured text input
    const comboboxes = Array.from(
      root.querySelectorAll<HTMLElement>('[role="combobox"], button[aria-haspopup="listbox"]')
    );
    for (const cb of comboboxes) {
      if (!isElementVisible(cb)) continue;
      if (cb.hasAttribute('data-bot-field')) continue;
      const tag = cb.tagName.toLowerCase();
      if (tag === 'select') continue;

      counter++;
      const selector = makeSelector(cb, counter);
      const label = getLabelForControl(cb);
      const id = cb.getAttribute('id') || '';
      const name = cb.getAttribute('name') || '';
      const rawCbVal = cleanText(cb) || (cb as HTMLInputElement).value || '';
      const currentVal = isPlaceholderOption(rawCbVal, rawCbVal) ? '' : rawCbVal.trim();

      fields.push({
        key: name || id || `combobox_${counter}`,
        tag,
        type: 'combobox',
        name,
        id,
        label,
        placeholder: cb.getAttribute('placeholder') || '',
        required: cb.getAttribute('aria-required') === 'true' || /\*\s*$/.test(label),
        selector,
        currentValue: currentVal,
      });
    }

    // 4. Ashby / custom Yes-No button groups
    const buttonGroups = Array.from(
      root.querySelectorAll<HTMLElement>('[role="group"], .ashby-application-form-question-yesno')
    );
    for (const grp of buttonGroups) {
      if (!isElementVisible(grp)) continue;
      if (grp.querySelector('input, select, textarea, [role="radio"]')) continue;
      const btns = Array.from(grp.querySelectorAll<HTMLButtonElement>('button')).filter((b) =>
        isElementVisible(b)
      );
      if (btns.length < 2 || btns.length > 5) continue;

      counter++;
      const grpAttr = `bg_${counter}`;
      grp.setAttribute('data-bot-group', grpAttr);
      const options: RichOption[] = btns.map((b, idx) => {
        const btnAttr = `${grpAttr}_${idx}`;
        b.setAttribute('data-bot-field', btnAttr);
        const txt = cleanText(b);
        return { label: txt, value: txt, selector: `[data-bot-field="${btnAttr}"]` };
      });
      const questionContainer = grp.closest('.ashby-application-form-field-entry, div') || grp;
      const label =
        cleanText(questionContainer.querySelector('label, p, span')) ||
        grp.getAttribute('aria-label') ||
        `Choice ${counter}`;

      fields.push({
        key: `choice_${counter}`,
        tag: 'div',
        type: 'button_group',
        name: '',
        id: grp.id || '',
        label,
        placeholder: '',
        required: grp.getAttribute('aria-required') === 'true' || /\*\s*$/.test(label),
        selector: `[data-bot-group="${grpAttr}"]`,
        currentValue: '',
        options,
      });
    }

    return {
      pageTitle: document.title || '',
      pageTextSnippet: (document.body?.innerText || '').slice(0, 2400),
      fields,
    };
  }, scopeSelector || null);
}

function normalizeOptionToken(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0131/g, 'i')
    .trim()
    .toLowerCase();
}

const AFFIRMATIVE_TOKENS = new Set(['yes', 'si', 'evet', 'ja', 'oui', 'da', 'true']);
const NEGATIVE_TOKENS = new Set(['no', 'hayir', 'nein', 'non', 'nee', 'nie', 'false']);

export function pickBestOption(
  options: RichOption[] | undefined,
  desired: string
): RichOption | null {
  if (!options || options.length === 0) return null;
  const target = normalizeOptionToken(desired);
  if (!target) return null;

  const exactOrSubstring =
    options.find((o) => normalizeOptionToken(o.label) === target) ||
    options.find((o) => normalizeOptionToken(o.value) === target) ||
    options.find((o) => normalizeOptionToken(o.label).includes(target)) ||
    options.find((o) => {
      const lbl = normalizeOptionToken(o.label);
      return lbl.length > 1 && target.includes(lbl);
    });
  if (exactOrSubstring) return exactOrSubstring;

  if (AFFIRMATIVE_TOKENS.has(target)) {
    return (
      options.find(
        (o) =>
          AFFIRMATIVE_TOKENS.has(normalizeOptionToken(o.label)) ||
          AFFIRMATIVE_TOKENS.has(normalizeOptionToken(o.value))
      ) || null
    );
  }

  if (NEGATIVE_TOKENS.has(target)) {
    return (
      options.find(
        (o) =>
          NEGATIVE_TOKENS.has(normalizeOptionToken(o.label)) ||
          NEGATIVE_TOKENS.has(normalizeOptionToken(o.value))
      ) || null
    );
  }

  return null;
}

export function isFieldAlreadyFilled(field: RichFormField): boolean {
  if (field.type === 'file') return false;
  if (field.type === 'checkbox') return Boolean(field.isChecked);
  return field.currentValue.trim() !== '';
}

export function deterministicFieldMatch(
  field: RichFormField,
  profile: UserProfile,
  jobContext?: { coverLetter?: string }
): string | null {
  if (
    field.type === 'file' ||
    field.type === 'radio_group' ||
    field.type === 'button_group'
  ) {
    return null;
  }

  const combined = `${field.label} ${field.name} ${field.id} ${field.placeholder}`.toLowerCase();
  const fullName = profile.fullName.trim();
  const nameParts = fullName ? fullName.split(/\s+/) : [];
  const firstName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : fullName;
  const lastName = nameParts.length > 1 ? nameParts[nameParts.length - 1] : '';

  const validateForField = (candidate: string | null): string | null => {
    if (!candidate) return null;
    if (field.type === 'select') {
      const matched = pickBestOption(field.options, candidate);
      return matched ? matched.label : null;
    }
    return candidate;
  };

  const labelText = field.label.trim();
  const isScreeningPrompt =
    /\?/.test(labelText) ||
    labelText.length > 60 ||
    /^\s*(how|what|which|when|why|where|who|can|do|did|are|have|will|would|could|tell|describe|explain|kaç|ne kadar|hangi|neden|niçin|cuánt|cuál|puedes|tienes|necesitas|wie\s+viele|hoeveel|können)\b/i.test(
      labelText
    ) ||
    /\b(remain|remaining|left|courses|credits|subjects|asignaturas|years\s*of|experience\s*(with|in)|visa|permit|sponsor|authorized|eligible|relocat|commut|convenio|agreement|hear\s+about|found\s+us)\b/i.test(
      labelText
    );

  if (field.type === 'checkbox') {
    if (
      /gdpr|privacy|consent|policy|kvkk|aydınlatma|terms|agree|acknowledge|data\s*protection|onay/i.test(
        combined
      )
    ) {
      return 'true';
    }
    return null;
  }

  if (field.type === 'email' || (!isScreeningPrompt && /\be-?mail|e-?posta\b/i.test(combined))) {
    return validateForField(profile.email || null);
  }

  if (
    !isScreeningPrompt &&
    /\b(first[\s_-]*name|given[\s_-]*name|forename)\b|\badınız\b|\bismi\b/i.test(combined) &&
    !/last|surname|soyad|company/i.test(combined)
  ) {
    return validateForField(firstName || null);
  }

  if (!isScreeningPrompt && /\b(last[\s_-]*name|family[\s_-]*name|surname)\b|\bsoyad/i.test(combined)) {
    return validateForField(lastName || null);
  }

  if (
    !isScreeningPrompt &&
    (/\b(full[\s_-]*name|your[\s_-]*name|candidate[\s_-]*name|ad[\s_-]*soyad)\b/i.test(combined) ||
      (/^name$/i.test(field.name.trim()) && !/company|school|org/i.test(combined)) ||
      (/^name\b/i.test(field.label.trim()) && !/company|university|school/i.test(combined)))
  ) {
    return validateForField(fullName || null);
  }

  if (field.type === 'tel' || (!isScreeningPrompt && /\b(phone|mobile|telephone|telefon|cep)\b/i.test(combined))) {
    return validateForField(profile.phone || null);
  }

  if (!isScreeningPrompt && /linkedin/i.test(combined)) {
    return validateForField(profile.linkedinUrl || null);
  }

  if (!isScreeningPrompt && /github/i.test(combined)) {
    return validateForField(profile.githubUrl || null);
  }

  if (!isScreeningPrompt && /\b(portfolio|website|personal\s*site|web\s*sitesi|blog)\b/i.test(combined)) {
    return validateForField(profile.portfolioUrl || profile.githubUrl || null);
  }

  if (!isScreeningPrompt && /\b(university|school|college|institution|üniversite|okul)\b/i.test(combined)) {
    return validateForField(profile.university || null);
  }

  if (!isScreeningPrompt && /\b(gpa|grade\s*point|not\s*ortalamas)/i.test(combined)) {
    return validateForField(profile.gpa || null);
  }

  if (!isScreeningPrompt && /\b(graduation|grad\s*year|mezuniyet)/i.test(combined)) {
    return validateForField(profile.expectedGraduation || null);
  }

  if (!isScreeningPrompt && /\b(nationality|citizenship|uyruk)\b/i.test(combined)) {
    return validateForField(profile.nationality || null);
  }

  if (
    !isScreeningPrompt &&
    /\b(city|şehir|town|location|konum|current\s*location)\b/i.test(combined) &&
    !/relocat/i.test(combined)
  ) {
    const loc = [profile.city, profile.country].filter(Boolean).join(', ');
    return validateForField(loc || null);
  }

  if (!isScreeningPrompt && /\b(country|ülke)\b/i.test(combined)) {
    return validateForField(profile.country || null);
  }

  if (
    field.tag === 'textarea' &&
    /\b(cover\s*letter|motivation|additional\s*info|anything\s*else|ön\s*yazı|niyet\s*mektubu)\b/i.test(
      combined
    )
  ) {
    return jobContext?.coverLetter || null;
  }

  return null;
}

const MEMORY_CATEGORY_PRIORITY: Record<string, number> = {
  qa_answer: 1,
  education: 2,
  skill: 3,
  achievement: 4,
  personal: 5,
  experience: 6,
  project: 7,
  preference: 8,
};

function sanitizeAiFieldValue(field: RichFormField, rawValue: string): string {
  let val = rawValue.trim();
  if (!val) return '';

  const isNumericField = field.type === 'number' || field.inputMode === 'numeric';
  if (isNumericField && !/^-?\d+(?:[.,]\d+)?$/.test(val)) {
    const numMatch = val.match(/-?\d+(?:[.,]\d+)?/);
    if (numMatch) {
      val = numMatch[0].replace(',', '.');
    }
  }

  if (field.maxLength && field.maxLength > 0 && val.length > field.maxLength) {
    val = val.slice(0, field.maxLength).trim();
  }

  return val;
}

export async function planRemainingFieldsWithAi(options: {
  pageTitle: string;
  pageTextSnippet: string;
  fields: RichFormField[];
  instructions?: string;
  coverLetter?: string;
  isInternational?: boolean;
  skipAlreadyFilled?: boolean;
  jobContext?: {
    title?: string;
    company?: string;
    location?: string;
  };
}): Promise<{
  values: Record<string, string>;
  unansweredRequired: MissingQuestion[];
}> {
  const profile = getProfile();
  const values: Record<string, string> = {};
  const remainingFields: RichFormField[] = [];

  for (const field of options.fields) {
    if (field.type === 'file') continue;
    if (options.skipAlreadyFilled && isFieldAlreadyFilled(field)) continue;

    const deterministic = deterministicFieldMatch(field, profile, {
      coverLetter: options.coverLetter,
    });
    if (deterministic) {
      values[field.key] = sanitizeAiFieldValue(field, deterministic);
    } else {
      remainingFields.push(field);
    }
  }

  if (remainingFields.length === 0) {
    return { values, unansweredRequired: [] };
  }

  if (!isAiConfigured()) {
    const unansweredRequired = remainingFields
      .filter((f) => f.required)
      .map((f) => ({
        label: f.label || f.key,
        reason: 'Mistral API key is not configured to answer custom questions.',
      }));
    return { values, unansweredRequired };
  }

  const allMemories = listMemories();
  const sortedMemories = [...allMemories].sort(
    (a, b) =>
      (MEMORY_CATEGORY_PRIORITY[a.category] ?? 99) -
      (MEMORY_CATEGORY_PRIORITY[b.category] ?? 99)
  );

  let combinedMemories = sortedMemories;
  if (sortedMemories.length > 60) {
    const coreMemories = sortedMemories.filter((m) =>
      ['qa_answer', 'education', 'skill', 'achievement', 'personal'].includes(m.category)
    );
    const remainingCap = Math.max(12, 60 - coreMemories.length);
    const semanticMemories = await searchRelevantMemories(
      `${options.pageTitle} ${options.pageTextSnippet} ${remainingFields.map((f) => f.label).join(' ')}`,
      remainingCap,
      sortedMemories.filter((m) => !coreMemories.some((c) => c.id === m.id))
    );
    combinedMemories = [...coreMemories, ...semanticMemories].slice(0, 60);
  }

  const voiceSamples = listVoiceSamples();
  const language = detectEmployerLanguage(
    `${options.pageTitle} ${options.pageTextSnippet}`,
    options.isInternational
  );

  const systemInstruction = buildEmployerOutputSystemPrompt({
    profile,
    memories: combinedMemories,
    voiceSamples,
    targetLanguage: language,
  });

  const aliasToField = new Map<string, RichFormField>();
  const rawKeyToField = new Map<string, RichFormField>();
  const fieldSummary = remainingFields.map((f, idx) => {
    const alias = `q${idx + 1}`;
    aliasToField.set(alias, f);
    rawKeyToField.set(f.key, f);
    return {
      key: alias,
      type: f.type,
      label: f.label,
      placeholder: f.placeholder,
      required: f.required,
      ...(f.maxLength ? { maxLength: f.maxLength } : {}),
      ...(f.inputMode ? { inputMode: f.inputMode } : {}),
      options: f.options?.map((o) => o.label),
    };
  });

  const jobHeader = options.jobContext
    ? `Target Job: ${[options.jobContext.title, options.jobContext.company, options.jobContext.location].filter(Boolean).join(' @ ')}\n`
    : '';

  const planned = await generateJson<{
    values?: Record<string, string>;
    unansweredRequired?: Array<{ key?: string; label?: string; reason?: string }>;
  }>({
    tier: 'smart',
    systemInstruction,
    prompt: `Answer ALL remaining application & screening questions accurately on behalf of the candidate using their Verified Profile and ALL Verified Memories above. Your goal is to COMPLETE the application cleanly without pausing unnecessarily.

CRITICAL RULES:
1. USE ALL CANDIDATE FACTS & LOGICAL INFERENCE: Derive truthful, consistent answers from the candidate's profile & memories (education, study level, expected graduation, GPA, skills, projects, languages, work modes, target countries, Erasmus+ traineeship eligibility, EU work authorization, available start date, internship duration).
   - Work authorization / Visa sponsorship / Erasmus+ / University Internship Agreement ("convenio de colaboración", Learning Agreement, Praktikum agreement): Use \`euWorkAuthorization\`, \`erasmusEligible\`, \`erasmusGrantInfo\`, \`nationality\`, and university status to answer accurately (for Erasmus+ EU internships in Spain/Germany/NL/etc., Turkish students with \`erasmusEligible: true\` can sign university collaboration/Learning Agreements via YTU Erasmus+ office while non-EU citizens applying outside Erasmus+ may need an internship visa/permit — check exact question wording).
   - Academic progress questions (e.g., remaining subjects/courses/credits/ECTS/graduation timeline): Reason directly from \`studyLevel\`, \`expectedGraduation\`, and education memories, giving a concise truthful estimate (respecting \`maxLength\` / \`inputMode\`).
   - Years of experience in a tool/skill: Compute integer years from project/education/experience history, or return "0" if not in profile. NEVER leave a required numeric question unanswered.
   - Commute / Hybrid / On-site / Relocation / Availability / Notice Period: Infer from \`workModes\`, \`targetCountries\`, \`targetLocations\`, \`availableStartDate\`, \`internshipDuration\`, \`noticePeriod\`.
   - Language proficiency: Answer truthfully from \`languages\` in profile.
2. OPTIONS MATCHING: For "select", "radio_group", "combobox", or "button_group" fields with "options", return the EXACT matching option label from "options" (including localized labels like "Sí", "No", "Evet", "Ja").
3. CHECKBOXES: Return "true" or "false".
4. FORM LANGUAGE & CONSTRAINTS: Write open-ended answers in the exact language of the question (e.g., Spanish if the question is in Spanish, German if German, Turkish if Turkish, English if English). Strictly obey \`maxLength\` character limits and return ONLY digits for \`inputMode: "numeric"\` / \`type: "number"\` fields.
5. WHEN TO PAUSE (\`unansweredRequired\`): ONLY include a field in \`unansweredRequired\` (with "" in \`values\`) if it is \`required: true\` AND asks for uninferrable private identity credentials (e.g., passport/national ID number, tax/SSN number, bank/IBAN, official exam certificate serial number, or third-party referee phone/email) that are absent from profile/memories. NEVER put inferrable screening questions, Yes/No questions, numeric experience questions, or motivation questions into \`unansweredRequired\`. Do NOT fabricate fake companies, degrees, or credentials.
${options.instructions ? `User instructions: ${options.instructions}` : ''}

${jobHeader}Page Title: ${options.pageTitle}
Page Context Snippet:
${options.pageTextSnippet.slice(0, 1500)}

Remaining Form Fields:
${JSON.stringify(fieldSummary, null, 2)}

Return JSON keyed by each field's short "key" ("q1", "q2", ...):
{
  "values": {"q1": "<value>", "q2": "<value>"},
  "unansweredRequired": [{"key": "q3", "label": "<question label>", "reason": "<missing private credential>"}]
}`,
    temperature: 0.15,
  });

  const resolvedFieldKeys = new Set<string>(Object.keys(values));

  for (const [k, rawV] of Object.entries(planned.values || {})) {
    if (rawV === undefined || rawV === null || String(rawV).trim() === '') continue;
    const field = aliasToField.get(k) || rawKeyToField.get(k);
    if (field) {
      const cleaned = sanitizeAiFieldValue(field, String(rawV));
      if (cleaned) {
        values[field.key] = cleaned;
        resolvedFieldKeys.add(field.key);
      }
    } else {
      values[k] = String(rawV).trim();
    }
  }

  const unansweredRequired: MissingQuestion[] = [];
  for (const item of planned.unansweredRequired || []) {
    if (!item || (!item.label && !item.key)) continue;
    const matchedField =
      (item.key ? aliasToField.get(item.key) || rawKeyToField.get(item.key) : undefined) ||
      remainingFields.find(
        (f) => f.label && item.label && f.label.trim() === item.label.trim()
      );

    if (matchedField) {
      if (resolvedFieldKeys.has(matchedField.key)) continue;
      if (!matchedField.required) continue;
    }

    unansweredRequired.push({
      label: String(item.label || matchedField?.label || item.key || 'Required question'),
      reason: String(item.reason || 'Not found in profile or memories.'),
    });
  }

  return { values, unansweredRequired };
}

async function fillReactSafeText(locator: Locator, value: string): Promise<void> {
  await locator.click({ timeout: 2000 }).catch(() => {});
  await locator.fill(value, { timeout: 3000 });
  await locator
    .evaluate((el, val) => {
      const input = el as HTMLInputElement | HTMLTextAreaElement;
      const proto =
        input.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter && input.value !== val) {
        setter.call(input, val);
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('blur', { bubbles: true }));
    }, value)
    .catch(() => {});
}

export async function waitForUploadsAndReady(
  frame: Frame,
  timeoutMs = 15000
): Promise<{ settled: boolean; waitedMs: number; reason?: string }> {
  const start = Date.now();
  await frame.waitForTimeout(600).catch(() => {});

  const deadline = start + timeoutMs;
  while (Date.now() <= deadline) {
    const state = await frame
      .evaluate(() => {
        const isVisible = (el: Element): boolean => {
          const h = el as HTMLElement;
          const style = window.getComputedStyle(h);
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
            return false;
          }
          const rect = h.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const uploadRx =
          /^(uploading|yükleniyor|subiendo|wird hochgeladen|téléchargement|uploaden)\b|\buploading\.{2,3}/i;
        let uploadingIndicator = '';
        const textNodes = Array.from(document.querySelectorAll('span, div, p, small, strong, label'));
        for (const el of textNodes) {
          if (!isVisible(el)) continue;
          const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length > 0 && txt.length < 80 && uploadRx.test(txt)) {
            uploadingIndicator = txt;
            break;
          }
        }

        const progressEls = Array.from(
          document.querySelectorAll(
            'form [role="progressbar"], form progress, [role="dialog"] [role="progressbar"], [role="dialog"] progress, form .uploading, [class*="upload"][class*="progress"], form [aria-busy="true"]'
          )
        );
        const hasVisibleProgress = progressEls.some((el) => isVisible(el));

        const submitEls = Array.from(
          document.querySelectorAll<HTMLButtonElement | HTMLInputElement>(
            'button[type="submit"], input[type="submit"], button'
          )
        ).filter((el) => {
          if (!isVisible(el)) return false;
          if (el.matches('button[type="submit"], input[type="submit"]')) return true;
          const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
          return /\b(submit(\s+application)?|apply\s+now|başvuruyu\s*gönder|send\s+application)\b/i.test(t);
        });
        const submitDisabled =
          submitEls.length > 0 &&
          submitEls.every((b) => b.disabled || b.getAttribute('aria-disabled') === 'true');

        return {
          busy: Boolean(uploadingIndicator) || hasVisibleProgress,
          uploadingIndicator,
          submitDisabled,
        };
      })
      .catch(() => ({ busy: false, uploadingIndicator: '', submitDisabled: false }));

    if (!state.busy && !state.submitDisabled) {
      return { settled: true, waitedMs: Date.now() - start };
    }
    if (!state.busy && state.submitDisabled && Date.now() - start > 2500) {
      // No active upload indicator; submit disabled for non-upload validation reasons
      return {
        settled: true,
        waitedMs: Date.now() - start,
        reason: 'Submit button is disabled',
      };
    }

    if (Date.now() + 400 > deadline) break;
    await frame.waitForTimeout(400).catch(() => {});
  }

  return {
    settled: false,
    waitedMs: Date.now() - start,
    reason: 'File upload still in progress after timeout',
  };
}

export async function applyFieldValues(
  frame: Frame,
  fields: RichFormField[],
  values: Record<string, string>,
  options: {
    resumePdfPath?: string;
    coverLetterPdfPath?: string;
    overwriteExisting?: boolean;
  }
): Promise<Record<string, string>> {
  const filled: Record<string, string> = {};
  const overwriteExisting = options.overwriteExisting !== false;
  const hasDedicatedResumeInput = fields.some(
    (f) => f.type === 'file' && f.fileCategory === 'resume'
  );
  let uploadedFilesCount = 0;

  for (const field of fields) {
    if (field.type === 'file') {
      let fileToUpload = '';
      if (field.fileCategory === 'cover_letter') {
        if (options.coverLetterPdfPath && fs.existsSync(options.coverLetterPdfPath)) {
          fileToUpload = options.coverLetterPdfPath;
        }
      } else if (field.fileCategory === 'other') {
        if (!field.required && hasDedicatedResumeInput) {
          continue;
        }
        if (options.coverLetterPdfPath && fs.existsSync(options.coverLetterPdfPath)) {
          fileToUpload = options.coverLetterPdfPath;
        } else if (!hasDedicatedResumeInput && options.resumePdfPath && fs.existsSync(options.resumePdfPath)) {
          fileToUpload = options.resumePdfPath;
        }
      } else {
        if (options.resumePdfPath && fs.existsSync(options.resumePdfPath)) {
          fileToUpload = options.resumePdfPath;
        }
      }

      if (fileToUpload) {
        try {
          await frame.locator(field.selector).first().setInputFiles(fileToUpload);
          uploadedFilesCount++;
          filled[field.label || field.key] = `[Uploaded PDF: ${fileToUpload.split(/[\\/]/).pop()}]`;
        } catch {
          // Ignore unattached file input
        }
      }
      continue;
    }

    const rawDesired = values[field.key];
    if (rawDesired === undefined || rawDesired === null || rawDesired === '') continue;

    if (!overwriteExisting && isFieldAlreadyFilled(field)) {
      continue;
    }

    const desired =
      field.maxLength && field.maxLength > 0 && rawDesired.length > field.maxLength
        ? rawDesired.slice(0, field.maxLength).trim()
        : rawDesired;

    try {
      if (field.type === 'select') {
        const loc = frame.locator(field.selector).first();
        const match = pickBestOption(field.options, desired);
        if (match) {
          await loc.selectOption({ value: match.value }).catch(() => loc.selectOption({ label: match.label }));
        } else {
          await loc.selectOption({ label: desired }).catch(() => loc.selectOption(desired));
        }
        filled[field.label || field.key] = match ? match.label : desired;
      } else if (field.type === 'radio_group') {
        const match = pickBestOption(field.options, desired);
        if (match) {
          let didCheck = false;
          if (match.selector) {
            const targetLoc = frame.locator(match.selector).first();
            didCheck = await targetLoc
              .check({ force: true, timeout: 3000 })
              .then(async () => targetLoc.isChecked({ timeout: 1500 }).catch(() => true))
              .catch(() => false);
          }
          if (!didCheck && match.labelSelector) {
            await frame
              .locator(match.labelSelector)
              .first()
              .click({ force: true, timeout: 3000 })
              .then(() => {
                didCheck = true;
              })
              .catch(() => {});
          }
          if (!didCheck && match.selector) {
            await frame.locator(match.selector).first().click({ force: true, timeout: 3000 });
            didCheck = true;
          }
          if (didCheck) {
            filled[field.label || field.key] = match.label;
          }
        }
      } else if (field.type === 'checkbox') {
        const wantChecked = /^(true|1|yes|evet|si|sí|ja|oui)$/i.test(desired.trim());
        const loc = frame.locator(field.selector).first();
        if (wantChecked) {
          await loc.check({ force: true });
          filled[field.label || field.key] = 'checked';
        }
      } else if (field.type === 'button_group') {
        const match = pickBestOption(field.options, desired);
        if (match?.selector) {
          await frame.locator(match.selector).first().click({ timeout: 2000 });
          filled[field.label || field.key] = match.label;
        }
      } else if (field.type === 'combobox') {
        const loc = frame.locator(field.selector).first();
        await loc.click({ timeout: 2000 });
        await frame.waitForTimeout(250);
        const tag = field.tag.toLowerCase();
        if (tag === 'input') {
          await loc.fill(desired).catch(() => {});
          await frame.waitForTimeout(300);
        }
        const optLocator = frame
          .locator('[role="option"], [class*="select__option"], [role="listbox"] li')
          .filter({ hasText: desired })
          .first();
        if ((await optLocator.count()) > 0) {
          await optLocator.click({ timeout: 2000 });
          filled[field.label || field.key] = desired;
        }
      } else {
        const loc = frame.locator(field.selector).first();
        await fillReactSafeText(loc, desired);
        filled[field.label || field.key] = desired;
      }
    } catch {
      // Skip single non-interactable element cleanly
    }
  }

  if (uploadedFilesCount > 0) {
    await waitForUploadsAndReady(frame, 15000);
  }

  return filled;
}

export async function detectValidationErrors(frame: Frame): Promise<string[]> {
  return frame
    .evaluate(() => {
      const errs = new Set<string>();
      const selectors = [
        '[aria-invalid="true"]',
        '[role="alert"]',
        '.field-error',
        '.error-message',
        '.invalid-feedback',
        '.artdeco-inline-feedback--error',
      ];
      for (const sel of selectors) {
        for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;

          if (el.getAttribute('aria-invalid') === 'true') {
            const container = el.closest('.field, .form-group, div');
            const lbl = container?.querySelector('label')?.textContent?.trim() || el.getAttribute('name') || '';
            const errTxt = container?.querySelector('.error, .error-message, [role="alert"]')?.textContent?.trim() || 'Validation required';
            errs.add(`${lbl}: ${errTxt}`.trim());
          } else {
            const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (txt && txt.length > 2 && txt.length < 220) errs.add(txt);
          }
        }
      }
      return Array.from(errs).slice(0, 8);
    })
    .catch(() => []);
}

export async function detectSubmissionSuccess(
  page: Page,
  preSubmitUrl: string
): Promise<{ submitted: boolean; evidence: string }> {
  const confirmationPhrases = [
    'thank you for applying',
    'thanks for applying',
    'thank you for your application',
    'thanks for your application',
    'application has been submitted',
    'your application has been received',
    'application submitted',
    'application received',
    'application complete',
    'we have received your application',
    "we've received your application",
    'we have got your application',
    'successfully submitted',
    'your application was sent',
    'application sent',
    'başvurunuz alındı',
    'başvurunuz başarıyla',
    'başvurunuz gönderildi',
    'başvuru tamamlandı',
    'solicitud enviada',
    'hemos recibido tu solicitud',
    'bewerbung erhalten',
    'vielen dank für deine bewerbung',
    'candidature envoyée',
    'sollicitatie ontvangen',
    'bedankt voor je sollicitatie',
  ];

  const preLower = preSubmitUrl.toLowerCase();

  for (const frame of page.frames()) {
    const info = await frame
      .evaluate(() => ({
        url: location.href.toLowerCase(),
        text: (document.body?.innerText || '').toLowerCase().slice(0, 4000),
      }))
      .catch(() => ({ url: '', text: '' }));

    const matchedPhrase = confirmationPhrases.find((p) => info.text.includes(p));
    if (matchedPhrase) {
      return { submitted: true, evidence: `Confirmed on page ("${matchedPhrase}")` };
    }

    if (
      info.url &&
      info.url !== preLower &&
      /\/applications\/\d+|thank|confirm|submitted|success|complete|received|applied/i.test(info.url)
    ) {
      return { submitted: true, evidence: `Redirected to confirmation URL (${info.url})` };
    }
  }

  return { submitted: false, evidence: '' };
}

export async function waitForSubmissionConfirmation(
  page: Page,
  preSubmitUrl: string,
  timeoutMs = 9000
): Promise<{ submitted: boolean; evidence: string }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    const confirm = await detectSubmissionSuccess(page, preSubmitUrl);
    if (confirm.submitted) return confirm;

    const frame = await findApplicationFrame(page).catch(() => page.mainFrame());
    const errors = await detectValidationErrors(frame);
    if (errors.length > 0) {
      return { submitted: false, evidence: '' };
    }

    if (Date.now() + 500 > deadline) break;
    await page.waitForTimeout(500).catch(() => {});
  }
  return detectSubmissionSuccess(page, preSubmitUrl);
}
