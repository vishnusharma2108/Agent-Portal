class BillingPage {
  constructor(page) { this.page = page; }

  async retrieveLoad(loadNumber, expectedLoadId, {
    hasBrowserPopup = () => false,
    onRetrievePopupLine = () => {},
    onLoadMissingInEbh = () => {},
  } = {}) {
    // LoadOrder() exists before the RadWindow library is ready on this legacy page.
    await this.page.waitForFunction(
      () => typeof window.LoadOrder === 'function' && typeof window.radopen === 'function',
      { timeout: 30_000 },
    );
    const modal = this.page.locator('iframe[name*=ClosableWindow]');
    const retrieveFrame = this.page.frameLocator('iframe[name*=ClosableWindow]');
    const orderNumber = retrieveFrame.locator('#ordernum');
    const retrieveLinks = this.page.locator('a[href*=LoadOrder]');
    await retrieveLinks.first().waitFor({ state: 'visible', timeout: 15_000 });
    await retrieveLinks.first().click();
    await orderNumber.waitFor({ state: 'visible', timeout: 20_000 });
    await orderNumber.fill(String(loadNumber));
    const pagesBeforeGo = new Set(this.page.context().pages());
    await retrieveFrame.locator('a[onclick^="Ok"]').click();
    await modal.waitFor({ state: 'hidden', timeout: 30_000 });
    const responsePopupFirstLine = await this.waitForRetrieveResponse(
      expectedLoadId, pagesBeforeGo, hasBrowserPopup, onRetrievePopupLine, onLoadMissingInEbh,
    );
    const lockedReadOnly = await this.continueOrderLockedPrompt();

    const bodyText = await this.page.locator('body').innerText();
    const statusMessages = bodyText.split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /\b(error|warning|locked|not found|deleted in EBH|successfully created|on hold)\b/i.test(line));
    const normalizedText = bodyText.replace(/\s+/g, '').toUpperCase();
    return {
      statusMessages: [...new Set(statusMessages)],
      recordNumberVerified: normalizedText.includes(`ORDER#${expectedLoadId}`.replace(/\s+/g, '').toUpperCase()),
      lockedReadOnly,
      responsePopupFirstLine,
      url: this.page.url(),
    };
  }

  async waitForRetrieveResponse(expectedLoadId, pagesBeforeGo, hasBrowserPopup, onRetrievePopupLine, onLoadMissingInEbh) {
    const deadline = Date.now() + 20_000;
    const confirmedPages = new Set();
    let popupFirstLine = '';
    const popupSelector = '[role="alertdialog"], [role="dialog"], [aria-modal="true"], .rwDialogPopup, .rwDialogText, .rwWindowContent, .RadWindow, .ui-dialog, .modal.show, .modal.in';
    while (Date.now() < deadline) {
      const newPage = this.page.context().pages().find((candidate) => !pagesBeforeGo.has(candidate));
      if (newPage && !confirmedPages.has(newPage)) {
        await newPage.locator('body').waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
        const frameTexts = await Promise.all(newPage.frames().map(readFrameText));
        const pageText = await readFrameText(newPage.mainFrame());
        const popupText = [pageText, ...frameTexts].filter(Boolean).join('\n');
        if (/Do you wish to retrieve the load from EBH\?/i.test(popupText)) {
          popupFirstLine = missingLoadLine(popupText, expectedLoadId);
          if (popupFirstLine) onRetrievePopupLine(popupFirstLine);
          confirmedPages.add(newPage);
          onLoadMissingInEbh();
          if (!await clickPopupChoice(newPage, 'No')) {
            throw new Error('Retrieve popup appeared but its No button was not found.');
          }
          return popupFirstLine;
        } else if (/load not on file.*deleted in EBH/i.test(popupText)) {
          popupFirstLine = firstPopupMessageLine(popupText);
          if (popupFirstLine) onRetrievePopupLine(popupFirstLine);
          onLoadMissingInEbh();
          await clickPopupChoice(newPage, 'OK');
          return popupFirstLine;
        } else if (popupText.trim()) {
          popupFirstLine = firstPopupMessageLine(popupText);
          if (popupFirstLine) onRetrievePopupLine(popupFirstLine);
          return popupFirstLine;
        }
      }
      const popup = this.page.locator(popupSelector).filter({ visible: true }).first();
      if (await popup.count().catch(() => 0)) {
        const text = await popup.innerText().catch(() => '');
        if (/Do you wish to retrieve the load from EBH\?/i.test(text)) {
          popupFirstLine ||= missingLoadLine(text, expectedLoadId);
          if (popupFirstLine) onRetrievePopupLine(popupFirstLine);
          onLoadMissingInEbh();
          if (!await clickPopupChoice(this.page, 'No')) {
            throw new Error('Retrieve popup appeared but its No button was not found.');
          }
          return popupFirstLine;
        } else if (/load not on file.*deleted in EBH/i.test(text)) {
          popupFirstLine = firstPopupMessageLine(text);
          if (popupFirstLine) onRetrievePopupLine(popupFirstLine);
          onLoadMissingInEbh();
          await clickPopupChoice(this.page, 'OK');
          return popupFirstLine;
        } else {
          const line = firstPopupMessageLine(text);
          if (line) return line;
        }
      }
      const bodyText = await this.page.locator('body').innerText().catch(() => '');
      const normalized = bodyText.replace(/\s+/g, '').toUpperCase();
      if (normalized.includes(`ORDER#${expectedLoadId}`.replace(/\s+/g, '').toUpperCase()) ||
          /\b(error|warning|locked|not found|deleted in EBH|successfully created|on hold)\b/i.test(bodyText) ||
          hasBrowserPopup()) {
        return popupFirstLine;
      }
      await this.page.waitForTimeout(150);
    }
    return popupFirstLine;
  }

  async continueOrderLockedPrompt() {
    const lockNotice = this.page.getByText('Order Locked', { exact: true });
    if (!await lockNotice.isVisible().catch(() => false)) return false;
    const continueButton = this.page.getByRole('button', { name: /^continue$/i })
      .or(this.page.getByText(/^CONTINUE$/i));
    await continueButton.first().click({ timeout: 10_000 });
    return true;
  }

  async inspectOrder() {
    const state = await this.page.locator('body').evaluate((body) => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
      };
      const controls = [...body.querySelectorAll('input, select, textarea')]
        .filter((element) => visible(element) && !['hidden', 'button', 'submit', 'reset', 'image'].includes((element.type || '').toLowerCase()));
      const contextText = (element) => {
        let current = element;
        let nearestTractorText = '';
        for (let depth = 0; current && depth < 7; depth += 1, current = current.parentElement) {
          const metadata = [...current.querySelectorAll('[aria-label], [title], img[alt]')]
            .map((item) => item.getAttribute('aria-label') || item.getAttribute('title') || item.getAttribute('alt') || '').join(' ');
          const text = `${current.innerText || ''} ${metadata}`.replace(/\s+/g, ' ').trim();
          const tractorLabels = text.match(/\btractor\s*\d+\b/gi) || [];
          if (tractorLabels.length && text.length <= 240) {
            if (!nearestTractorText) nearestTractorText = text;
            if (/\bpaid\b|\bon\s+hold\b/i.test(text) && new Set(tractorLabels.map((label) => label.replace(/\s+/g, '').toLowerCase())).size === 1) return text;
          }
        }
        if (nearestTractorText) return nearestTractorText;
        return [element.getAttribute('aria-label'), element.id, element.name, ...[...element.labels || []].map((label) => label.innerText)]
          .filter(Boolean).join(' ');
      };
      const fields = controls.map((element, index) => {
        const nearbyText = contextText(element);
        const identity = `${element.id || ''} ${element.name || ''} ${nearbyText}`;
        const comboTractorMatch = `${element.id || ''} ${element.name || ''}`.match(/tractor([1-9])[^\s]*comboboxtextbox/i);
        const selectTractorMatch = element.tagName === 'SELECT' && identity.match(/tractor\s*([1-9])/i);
        const tractorMatch = comboTractorMatch || selectTractorMatch;
        const isTractorDropdown = Boolean(tractorMatch);
        const tractorNumber = tractorMatch ? Number(tractorMatch[1] || tractorMatch[2]) : null;
        const identityText = identity.toLowerCase();
        const isTractorHeading = (element.value || '').trim().toUpperCase() === 'NAME';
        const calculatedOrNonEditable = isTractorHeading || /(?:total|tractordisplay\d|txtdetentiontime|daysout|tracetriggered|lasttrace|descriptionedit|ispartialdesignator)/i.test(identityText) ||
          (element.type || '').toLowerCase() === 'radio' || (element.type || '').toLowerCase() === 'checkbox';
        const style = window.getComputedStyle(element);
        const disabledByState = element.matches(':disabled') || element.readOnly ||
          element.closest('fieldset[disabled], [aria-disabled="true"]') !== null ||
          element.getAttribute('aria-disabled') === 'true' || style.pointerEvents === 'none' ||
          /(?:^|\s)(?:disabled|aspNetDisabled)(?:\s|$)/i.test(String(element.className || ''));
        return {
          index,
          tag: element.tagName.toLowerCase(),
          type: element.type || '',
          id: element.id || '',
          name: element.name || '',
          nearbyText: nearbyText.slice(0, 180),
          enabled: !disabledByState,
          value: element.value || '',
          isTractorDropdown,
          tractorNumber,
          paidNearby: false,
          tractorStatus: /\bon\s+hold\b/i.test(`${element.value || ''} ${nearbyText}`) ? 'ON HOLD' : '',
          relevantForClassification: isTractorDropdown || !calculatedOrNonEditable,
        };
      });
      const paidLabels = [...body.querySelectorAll('*')]
        .filter((element) => element.children.length === 0 && element.textContent.trim() === 'Paid' && visible(element));
      const tractorControls = fields.filter((field) => field.isTractorDropdown).map((field) => {
        const element = controls[field.index];
        const rect = element.getBoundingClientRect();
        return { field, x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      });
      const paidTractorNumbers = new Set();
      for (const label of paidLabels) {
        const rect = label.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const nearest = tractorControls.map((tractor) => ({
          ...tractor,
          distance: Math.hypot(tractor.x - x, tractor.y - y),
        })).sort((a, b) => a.distance - b.distance)[0];
        if (nearest && nearest.distance < 220) {
          nearest.field.paidNearby = true;
          paidTractorNumbers.add(nearest.field.tractorNumber);
        }
      }
      const bodyText = body.innerText || '';
      const orderNumber = bodyText.match(/Order\s*#\s*([A-Z]{3}\d+)/i)?.[1] || '';
      return {
        fields,
        orderNumber,
        bodyText,
        tractorPaidContexts: fields.filter((field) => field.isTractorDropdown && field.paidNearby).map((field) => field.nearbyText),
        paidTractorNumbers: [...paidTractorNumbers],
        fieldEvidence: fields.map(({ tag, type, id, name, nearbyText, enabled, value, isTractorDropdown, tractorNumber, paidNearby, tractorStatus, relevantForClassification }) => ({ tag, type, id, name, nearbyText, enabled, hasValue: Boolean(value.trim()), isTractorDropdown, tractorNumber, paidNearby, tractorStatus, relevantForClassification })),
      };
    });
    const statusMessages = state.bodyText.split(/\r?\n/).map((line) => line.trim())
      .filter((line) => /\b(error|warning|locked|not found|deleted in EBH|successfully created|on hold)\b/i.test(line));
    const expectedNumber = state.orderNumber.replace(/\s+/g, '').toUpperCase();
    const tractorDropdowns = state.fields.filter((field) => field.isTractorDropdown);
    return {
      orderFound: Boolean(expectedNumber),
      explicitDeletedMessage: statusMessages.some((line) => /deleted in EBH/i.test(line)),
      fields: state.fields.filter((field) => field.relevantForClassification),
      allFields: state.fields,
      tractorDropdowns,
      paidBesideTractor: tractorDropdowns.some((field) => field.paidNearby),
      paidTractorNumbers: state.paidTractorNumbers,
      allTractorsOnHold: tractorDropdowns.length > 0 && tractorDropdowns.every((field) => field.tractorStatus === 'ON HOLD'),
      hasPopulatedField: state.fields.some((field) => field.value.trim().length > 0),
      statusMessages: [...new Set(statusMessages)],
      fieldEvidence: state.fieldEvidence,
      tractorPaidContexts: state.tractorPaidContexts,
      bodyText: state.bodyText,
    };
  }

  async clickBookLoadAndWait({ getBrowserDialogMessages = () => [] } = {}) {
    let button;
    const controlLabels = [];
    for (const frame of this.page.frames()) {
      const controls = frame.locator('input, button, a, img, [role="button"], [onclick]');
      const count = await controls.count();
      for (let index = 0; index < count; index += 1) {
        const candidate = controls.nth(index);
        if (!await candidate.isVisible().catch(() => false) || !await candidate.isEnabled().catch(() => false)) continue;
        const label = await candidate.evaluate((element) => [
          element.value, element.innerText, element.textContent,
          element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('alt'),
          element.id, element.name, element.getAttribute('href'), element.getAttribute('onclick'), element.getAttribute('src'),
        ].filter(Boolean).join(' ')).catch(() => '');
        const normalizedLabel = String(label).replace(/\s+/g, ' ').trim();
        if (normalizedLabel) controlLabels.push(normalizedLabel.slice(0, 90));
        if (!/book\s*load/i.test(normalizedLabel)) continue;
        button = candidate;
        break;
      }
      if (button) break;
      const textButton = frame.getByText(/^Book\s*Load$/i).first();
      if (await textButton.isVisible().catch(() => false)) {
        button = textButton;
        break;
      }
    }
    if (!button) throw new Error(`Enabled Book Load button was not found. Visible controls: ${controlLabels.slice(-80).join(' | ')}`);

    const pagesBefore = new Set(this.page.context().pages());
    await button.click();
    const deadline = Date.now() + 45_000;
    while (Date.now() < deadline) {
      const browserDialogMessages = getBrowserDialogMessages();
      if (browserDialogMessages.length) {
        const message = browserDialogMessages.join(' | ');
        const success = browserDialogMessages.every((item) => /successfully created|bill created/i.test(item));
        return { success, popupPage: null, message };
      }
      const pages = this.page.context().pages();
      const newPages = pages.filter((page) => !pagesBefore.has(page));
      for (const page of newPages) {
        const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (!text) continue;
        if (/Book Load Information|Bill Created|\b\d+ successfully created\./i.test(text)) {
          return { success: true, popupPage: page, message: text };
        }
        return { success: false, popupPage: page, message: text };
      }
      const inlinePopup = this.page.locator('[role="alertdialog"], [role="dialog"], [aria-modal="true"], .rwDialogPopup, .rwDialogText, .rwWindowContent, .RadWindow, .ui-dialog, .modal.show, .modal.in').filter({ visible: true }).first();
      if (await inlinePopup.count().catch(() => 0)) {
        const text = (await inlinePopup.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const success = /Book Load Information|Bill Created|\b\d+ successfully created\./i.test(text);
        return { success, popupPage: this.page, message: text || 'A popup appeared after Book Load.' };
      }
      await this.page.waitForTimeout(200);
    }
    return { success: false, popupPage: null, message: 'No confirmation popup appeared after Book Load.' };
  }

  async findBookLoadInfoPopup() {
    for (const page of this.page.context().pages()) {
      const text = await page.locator('body').innerText().catch(() => '');
      if (/Bill Created|\b\d+\s+successfully created\./i.test(text) ||
          (page !== this.page && /Book Load Information/i.test(text))) return page;
    }
    return null;
  }

  async closeBookLoadInfoPopup(popupPage) {
    if (!popupPage || popupPage.isClosed()) return false;
    const closeLink = popupPage.getByText(/^Close Window$/i).first();
    if (await closeLink.isVisible().catch(() => false)) {
      await clickAndWaitForPopupClose(popupPage, closeLink);
      if (popupPage.isClosed()) return true;
    }
    const closeButton = popupPage.getByRole('button', { name: /^close(?: window)?$/i }).first();
    if (await closeButton.isVisible().catch(() => false)) {
      await clickAndWaitForPopupClose(popupPage, closeButton);
      if (popupPage.isClosed()) return true;
    }
    if (await clickPopupChoice(popupPage, 'OK')) {
      if (popupPage !== this.page) {
        await popupPage.close().catch(() => {});
        return popupPage.isClosed();
      }
      return true;
    }
    for (const frame of popupPage.frames()) {
      const controls = frame.locator('a, button, input, img, [role="button"], [onclick], [title], [alt]');
      const count = await controls.count().catch(() => 0);
      for (let index = 0; index < count; index += 1) {
        const control = controls.nth(index);
        if (!await control.isVisible().catch(() => false)) continue;
        const label = await control.evaluate((element) => [
          element.value, element.innerText, element.textContent,
          element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('alt'),
          element.getAttribute('href'), element.getAttribute('onclick'), element.getAttribute('src'),
        ].filter(Boolean).join(' ')).catch(() => '');
        if (!/close\s*window/i.test(label)) continue;
        await clickAndWaitForPopupClose(popupPage, control);
        if (popupPage.isClosed()) return true;
      }
    }
    if (popupPage !== this.page) {
      await popupPage.close().catch(() => {});
      return popupPage.isClosed();
    }
    return false;
  }
}

async function clickPopupChoice(page, choice) {
  const wanted = choice.toLowerCase();
  for (const frame of page.frames()) {
    const exactInput = frame.locator(`input[type="button"][value="${choice}"], input[type="submit"][value="${choice}"]`).first();
    await exactInput.waitFor({ state: 'visible', timeout: 1_500 }).catch(() => {});
    if (await exactInput.isVisible().catch(() => false) && await exactInput.isEnabled().catch(() => false)) {
      await exactInput.click({ timeout: 5_000 });
      return true;
    }
    const roleButton = frame.getByRole('button', { name: new RegExp(`^${choice}$`, 'i') }).first();
    await roleButton.waitFor({ state: 'visible', timeout: 1_500 }).catch(() => {});
    if (await roleButton.isVisible().catch(() => false) && await roleButton.isEnabled().catch(() => false)) {
      await roleButton.click({ timeout: 5_000 });
      return true;
    }
    const exactText = frame.getByText(new RegExp(`^${choice}$`, 'i')).first();
    await exactText.waitFor({ state: 'visible', timeout: 1_500 }).catch(() => {});
    if (await exactText.isVisible().catch(() => false)) {
      await exactText.click({ timeout: 5_000 });
      return true;
    }

    const controls = frame.locator('input, button, a, img, [role="button"], [onclick], [title], [alt]');
    const count = await controls.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const control = controls.nth(index);
      if (!await control.isVisible().catch(() => false)) continue;
      const label = await control.evaluate((element) => [
        element.value, element.innerText, element.textContent,
        element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('alt'),
        element.getAttribute('href'), element.getAttribute('onclick'), element.getAttribute('src'),
      ].filter(Boolean).join(' ')).catch(() => '');
      if (!new RegExp(`(?:^|\\b)${wanted}(?:\\b|$)`, 'i').test(String(label).trim())) continue;
      await control.click({ timeout: 10_000 });
      return true;
    }
  }
  return false;
}

async function readFrameText(frame) {
  return frame.locator('body').evaluate((body) => `${body.innerText || ''}\n${body.textContent || ''}\n${body.innerHTML || ''}`).catch(() => '');
}

function firstPopupMessageLine(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim())
    .filter((line) => line && !/^(alert|close window|yes|no)$/i.test(line));
  return lines.find((line) => /load not on file/i.test(line)) || lines[0] || '';
}

function missingLoadLine(text, expectedLoadId) {
  const visibleLine = text.split(/\r?\n/).map((line) => line.trim()).find((line) => /load not on file/i.test(line));
  if (visibleLine) return visibleLine;
  const match = String(expectedLoadId || '').match(/^([A-Z]{3})(\d+)$/i);
  return match ? `9102 - Load not on file:${match[1].toUpperCase()} ${match[2]}` : firstPopupMessageLine(text);
}

async function clickAndWaitForPopupClose(page, locator) {
  const closed = page.waitForEvent('close', { timeout: 8_000 }).catch(() => null);
  try { await locator.click({ timeout: 5_000 }); }
  catch (error) { if (!page.isClosed()) throw error; }
  await closed;
}

module.exports = { BillingPage };
