const { test, expect } = require('@playwright/test');
const path = require('path');
const fs = require('fs');
const { readLoads } = require('../src/utils/excel-reader');
const { LoginPage } = require('../src/pages/login.page');
const { AgentPortalPage } = require('../src/pages/agent-portal.page');
const { BillingPage } = require('../src/pages/billing.page');
const { classify } = require('../src/rules/load-rules');
const { writeReport } = require('../src/utils/excel-reporter');

test('verify loads from the input workbook', async ({ page }) => {
  const inputPath = path.resolve(process.env.LOADS_FILE || './data/loads.xlsx');
  const evidenceDir = path.resolve('./reports/evidence');
  const loads = readLoads(inputPath);
  test.setTimeout(Math.max(180_000, loads.length * 60_000 + 30_000));
  const results = [];
  const runtimePopupMessages = [];
  const attachDialogCapture = (currentPage) => {
    currentPage.on('dialog', async (dialog) => {
      // Dismissing a JavaScript confirm selects No, so missing EBH loads are not imported.
      await dialog.dismiss();
      runtimePopupMessages.push(`${dialog.type()}: ${dialog.message()}`);
    });
  };
  for (const currentPage of page.context().pages()) attachDialogCapture(currentPage);
  page.context().on('page', attachDialogCapture);
  const loadsByAgent = groupLoadsByAgent(loads);
  for (const load of loads.filter((item) => item.inputStatus === 'INVALID')) {
    results.push(makeRow(load, {
      loginStatus: 'Not Attempted',
      processingStatus: 'Failed',
      errorMessage: `Invalid order number: ${load.inputError}`,
    }));
  }

  for (const [agentCode, agentLoads] of loadsByAgent) {
    let billingPage;
    let loginStatus = 'Failed';
    const loginDialogStart = runtimePopupMessages.length;
    try {
      console.log(`Agent ${agentCode}: starting login for ${agentLoads.length} load(s).`);
      const login = new LoginPage(page);
      await login.open();
      const loginResult = await login.login(agentCode);
      if (!loginResult.success) throw new Error(loginResult.error);
      loginStatus = 'Successful';
      console.log(`Agent ${agentCode}: login successful.`);
      const agentPortal = new AgentPortalPage(page);
      await agentPortal.selectAgentName();
      billingPage = await agentPortal.openBilling();
    } catch (error) {
      const failure = error instanceof Error ? error.message : String(error);
      const loginDialogs = runtimePopupMessages.slice(loginDialogStart).join(' | ');
      const message = [failure, loginDialogs].filter(Boolean).join(' Portal message: ');
      for (const load of agentLoads) {
        results.push(makeRow(load, {
          loginStatus,
          processingStatus: 'Failed',
          errorMessage: `Portal setup failed for ${agentCode}: ${message}`,
        }));
      }
      console.log(`Agent ${agentCode}: setup failed; skipping its remaining loads and moving to the next agent.`);
      continue;
    }

    let sessionRecoveryFailed = false;
    for (const load of agentLoads) {
      if (sessionRecoveryFailed) {
        results.push(makeRow(load, {
          loginStatus: 'Failed',
          processingStatus: 'Failed',
          errorMessage: 'Session recovery failed for this agent; load was not processed.',
        }));
        continue;
      }
      console.log(`Agent ${agentCode}, load ${load.loadId}: starting retrieval.`);
      let loadType = 'Not checked';
      let bookLoadStatus = 'Not Processed';
      let errorMessage = '';
      let processingStatus = 'Failed';
      let currentBillingPage = billingPage;
      let billing = new BillingPage(currentBillingPage);
      let popupMessageStart = runtimePopupMessages.length;
      let pagesBeforeRetrieval = new Set(currentBillingPage.context().pages());

      try {
        if (await new LoginPage(currentBillingPage).isLoginPage()) {
          console.log(`Agent ${agentCode}: session expired; logging in again before ${load.loadId}.`);
          const recovery = await new LoginPage(currentBillingPage).login(agentCode);
          if (!recovery.success) {
            sessionRecoveryFailed = true;
            loginStatus = 'Failed';
            throw new Error(`Session recovery failed: ${recovery.error}`);
          }
          await new AgentPortalPage(currentBillingPage).selectAgentName();
          const expiredPage = currentBillingPage;
          currentBillingPage = await new AgentPortalPage(currentBillingPage).openBilling();
          if (expiredPage !== currentBillingPage && expiredPage !== page) await expiredPage.close().catch(() => {});
          billing = new BillingPage(currentBillingPage);
          billingPage = currentBillingPage;
          popupMessageStart = runtimePopupMessages.length;
          pagesBeforeRetrieval = new Set(currentBillingPage.context().pages());
        }

        let retrievePopupFirstLine = '';
        let loadMissingInEbh = false;
        const observation = await billing.retrieveLoad(load.loadNumber, load.loadId, {
          hasBrowserPopup: () => runtimePopupMessages.slice(popupMessageStart)
            .some((message) => !/^dialog: Do you wish to retrieve the load from EBH\?/i.test(message)),
          onRetrievePopupLine: (line) => { retrievePopupFirstLine ||= line; },
          onLoadMissingInEbh: () => { loadMissingInEbh = true; },
        });
        const retrieveDialogs = runtimePopupMessages.slice(popupMessageStart)
          .filter((message) => !/^dialog: Do you wish to retrieve the load from EBH\?/i.test(message));
        const explicitlyDeleted = observation.statusMessages.some((line) => /deleted in EBH/i.test(line));
        const retrieveErrors = observation.statusMessages.filter((line) =>
          /\b(error|warning|incorrect|invalid|not found|failed)\b/i.test(line));
        const responseMessage = retrievePopupFirstLine || observation.responsePopupFirstLine ||
          retrieveDialogs.join(' | ') || retrieveErrors.join(' | ');
        const notOnFile = loadMissingInEbh || /load not on file/i.test(responseMessage);
        if (notOnFile) {
          errorMessage = `Need to mark delete in EBH. ${responseMessage || 'Load not on file in EBH.'}`;
          processingStatus = 'Failed';
          await closeNewPages(currentBillingPage.context(), pagesBeforeRetrieval, currentBillingPage);
        } else if (!observation.recordNumberVerified && !explicitlyDeleted) {
          errorMessage = responseMessage || `Billing did not display the expected order number ${load.loadId}.`;
          await closeNewPages(currentBillingPage.context(), pagesBeforeRetrieval, currentBillingPage);
        } else {
          const ui = await billing.inspectOrder();
          const classification = classify({
            ...ui,
            orderFound: observation.recordNumberVerified,
            explicitDeletedMessage: explicitlyDeleted,
            paidTractorNumbers: ui.paidTractorNumbers,
          });
          loadType = classification.detectedType;

          if (process.env.SKIP_BOOK_LOAD === 'true') {
            const evidencePath = await saveEvidence(currentBillingPage, evidenceDir, load.loadId);
            errorMessage = `Read-only verification; Book Load skipped. Condition: ${classification.detectedType}. ${classification.evidence.join('; ')} Evidence: ${evidencePath}`;
            processingStatus = 'Completed';
          } else {
            bookLoadStatus = 'Failed';
            const bookLoadDialogStart = runtimePopupMessages.length;
            const bookLoadOutcome = await billing.clickBookLoadAndWait({
              getBrowserDialogMessages: () => runtimePopupMessages.slice(bookLoadDialogStart)
                .map((message) => message.replace(/^[^:]+:\s*/, '')),
            });
            const bookLoadDialogs = runtimePopupMessages.slice(bookLoadDialogStart);
            const popupPage = bookLoadOutcome.popupPage || await billing.findBookLoadInfoPopup();
            const popupMessage = bookLoadOutcome.message || (popupPage
              ? (await popupPage.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim()
              : '');
            const dialogMessage = bookLoadDialogs.join(' | ');
            const successfulBookPopup = bookLoadOutcome.success ||
              (bookLoadDialogs.length > 0 && bookLoadDialogs.every((message) => /successfully created|bill created/i.test(message)));

            if (popupPage) await saveEvidence(popupPage, evidenceDir, `${load.loadId}_book-load`).catch(() => '');
            if (successfulBookPopup) {
              bookLoadStatus = 'Successful';
              processingStatus = 'Completed';
              errorMessage = retrieveErrors.join(' | ');
              if (popupPage) await billing.closeBookLoadInfoPopup(popupPage).catch(() => false);
            } else {
              errorMessage = [retrieveErrors.join(' | '), popupMessage || dialogMessage || bookLoadOutcome.message || 'Book Load did not return a success confirmation.']
                .filter(Boolean).join(' | ');
              if (popupPage) await billing.closeBookLoadInfoPopup(popupPage).catch(() => false);
              processingStatus = 'Failed';
            }
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errorMessage = [errorMessage, message].filter(Boolean).join(' ');
        if (/book load/i.test(message) && bookLoadStatus === 'Not Processed') bookLoadStatus = 'Failed';
        processingStatus = 'Failed';
        const popupPage = await billing.findBookLoadInfoPopup().catch(() => null);
        if (popupPage) {
          const fullPopup = (await popupPage.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
          if (fullPopup) errorMessage = [errorMessage, fullPopup].filter(Boolean).join(' | ');
          await billing.closeBookLoadInfoPopup(popupPage).catch(() => false);
        }
        const newPages = currentBillingPage.context().pages()
          .filter((candidate) => !pagesBeforeRetrieval.has(candidate) && candidate !== currentBillingPage);
        for (const errorPage of newPages) {
          const popupText = (await errorPage.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
          if (popupText) errorMessage = [errorMessage, popupText].filter(Boolean).join(' | ');
          await saveEvidence(errorPage, evidenceDir, `${load.loadId}_error`).catch(() => '');
          await errorPage.close().catch(() => {});
        }
      }

      results.push(makeRow(load, {
        loginStatus,
        loadType,
        bookLoadStatus,
        processingStatus,
        errorMessage,
      }));
      console.log(`Agent ${agentCode}, load ${load.loadId}: ${processingStatus}; ${loadType}; Book Load ${bookLoadStatus}.`);

    }
    if (billingPage && billingPage !== page) await billingPage.close().catch(() => {});
  }

  const orderedResults = results.sort((left, right) => left.inputRow - right.inputRow);
  printMarkdownTable(orderedResults);
  const configuredReportPath = process.env.REPORT_FILE?.trim();
  const defaultReportName = `load-verification-${new Date().toISOString().replace(/[:.]/g, '-')}.xlsx`;
  const reportPath = path.resolve(configuredReportPath || path.join('reports', defaultReportName));
  if (reportPath.toLowerCase() === inputPath.toLowerCase()) {
    throw new Error('REPORT_FILE must be different from LOADS_FILE; the input workbook is never overwritten.');
  }
  writeReport(reportPath, orderedResults);
  console.log(`Excel report saved to ${path.relative(process.cwd(), reportPath)}`);
  expect(orderedResults.filter((row) => row['Processing Status'] === 'Failed'),
    'One or more loads failed; see the Excel report for details.').toHaveLength(0);
});

function makeRow(load, values = {}) {
  const validIdParts = String(load.loadId || '').match(/^([A-Za-z]{3})([0-9]+)$/);
  const agentCode = load.agentCode || validIdParts?.[1].toUpperCase() || '';
  const loadNumber = load.loadNumber || validIdParts?.[2] || '';
  const errorMessage = values.errorMessage || values.comment || '';
  const loadType = values.loadType || values.orderType || 'Not checked';
  return {
    'Order Number': load.loadId || '',
    'Order Type': loadType,
    'Agent Trans': 'Not checked',
    'Tractor Trans': 'Not checked',
    'SR Comment': errorMessage || 'No error reported.',
    'Agent Code': agentCode,
    'Load ID': load.loadId || '',
    'Load Number': loadNumber,
    'Login Status': values.loginStatus || 'Not Attempted',
    'Load Type': loadType,
    'Book Load Status': values.bookLoadStatus || 'Not Processed',
    'Error Message': errorMessage,
    'Processing Status': values.processingStatus || 'Failed',
    inputRow: load.rowNumber || Number.MAX_SAFE_INTEGER,
  };
}

function groupLoadsByAgent(loads) {
  const groups = new Map();
  for (const load of loads) {
    if (load.inputStatus === 'INVALID') continue;
    if (!groups.has(load.agentCode)) groups.set(load.agentCode, []);
    groups.get(load.agentCode).push(load);
  }
  return groups;
}

async function closeNewPages(context, pagesBefore, keepPage) {
  const newPages = context.pages().filter((candidate) => !pagesBefore.has(candidate) && candidate !== keepPage);
  for (const popupPage of newPages) await popupPage.close().catch(() => {});
}

function printMarkdownTable(rows) {
  const columns = ['Order Number', 'Order Type', 'Agent Trans', 'Tractor Trans', 'SR Comment'];
  const escape = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  const lines = [
    `| ${columns.join(' | ')} |`,
    `| ${columns.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${columns.map((column) => escape(row[column])).join(' | ')} |`),
  ];
  console.log(`\n${lines.join('\n')}\n`);
}

async function saveEvidence(page, directory, loadId) {
  fs.mkdirSync(directory, { recursive: true });
  const safeId = loadId.replace(/[^A-Za-z0-9_-]/g, '_');
  const filePath = path.join(directory, `${safeId}.png`);
  await page.screenshot({ path: filePath, fullPage: true });
  return path.relative(process.cwd(), filePath);
}

