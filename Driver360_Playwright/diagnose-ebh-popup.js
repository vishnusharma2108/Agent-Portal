require('dotenv').config();
const { chromium } = require('@playwright/test');
const { LoginPage } = require('./src/pages/login.page');
const { AgentPortalPage } = require('./src/pages/agent-portal.page');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();
  const dialogs = [];
  page.on('dialog', async (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss();
  });
  context.on('page', (opened) => opened.on('dialog', async (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    await dialog.dismiss();
  }));

  const login = new LoginPage(page);
  await login.open();
  const loginResult = await login.login('MAW');
  if (!loginResult.success) throw new Error(loginResult.error);
  const portal = new AgentPortalPage(page);
  await portal.selectAgentName();
  const billing = await portal.openBilling();
  const frame = billing.frameLocator('iframe[name*=ClosableWindow]');
  const popupPromise = context.waitForEvent('page', { timeout: 10_000 }).catch(() => null);
  await billing.locator('a[href*=LoadOrder]').first().click();
  await frame.locator('#ordernum').waitFor({ state: 'visible', timeout: 10_000 });
  await frame.locator('#ordernum').fill('112501');
  const pagesBeforeGo = new Set(context.pages());
  await frame.locator('a[onclick^="Ok"]').click();
  await Promise.race([popupPromise, billing.waitForTimeout(3_000)]);
  const pages = await Promise.all(context.pages().map(async (candidate) => ({
    url: candidate.url(),
    title: await candidate.title().catch(() => ''),
    frames: await Promise.all(candidate.frames().map(async (candidateFrame) => ({
      url: candidateFrame.url(),
      text: (await candidateFrame.locator('body').innerText().catch(() => '')).slice(0, 500),
      controls: await candidateFrame.locator('input, button, a, img, [role="button"], [onclick], [title], [alt]')
        .evaluateAll((elements) => elements.filter((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }).map((element) => element.outerHTML.slice(0, 400))),
    }))),
  })));
  console.log(JSON.stringify({ pagesBeforeGo: [...pagesBeforeGo].map((candidate) => candidate.url()), dialogs, pages }, null, 2));
  await browser.close();
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
